import {chromium} from 'playwright';
import {createServer} from 'vite';
import {hash} from '@node-rs/argon2';
import {randomUUID} from 'node:crypto';
import {mkdtemp} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {migrate} from 'drizzle-orm/node-postgres/migrator';
import {createPool,createDb} from '../src/server/db/client.ts';
import * as schema from '../src/server/db/schema.ts';
import {buildApp} from '../src/server/http/app.ts';
import {ROLE_NAMES} from '../src/shared/permissions.ts';
import {eq} from 'drizzle-orm';
const origin='http://127.0.0.1:55283';
Object.assign(process.env,{APP_URL:origin,NODE_ENV:'test',DATABASE_URL:'postgresql://feylore:acceptance-local@127.0.0.1:55439/feylore_test_acceptance',SESSION_SECRET:randomUUID(),STORAGE_ROOT:await mkdtemp(path.join(os.tmpdir(),'feed-check-'))});
const pool=createPool(process.env.DATABASE_URL);
await migrate(createDb(pool),{migrationsFolder:'./drizzle'});
await pool.end();
const {app,ctx}=await buildApp();
const db=ctx.db; await (await import('../src/server/db/system-seed.ts')).initializeSystemRecords(db);
let browser,vite,page;
try {
const userId=randomUUID(),seriesId=randomUUID(),id=userId.slice(0,6),feedId=randomUUID(),email=id+'@test.local',password=randomUUID();
await db.insert(schema.users).values({id:userId,email,displayName:id,username:'test'+id,passwordHash:await hash(password)});
await db.insert(schema.userPreferences).values({userId});
const role=await db.query.roles.findFirst({where:eq(schema.roles.name,ROLE_NAMES.ADMIN)});
await db.insert(schema.userRoles).values({userId,roleId:role.id});
const target=await app.listen({host:'127.0.0.1',port:0});
vite=await createServer({logLevel:'silent',server:{host:'127.0.0.1',port:55283,strictPort:true,proxy:{'/api':{target}}}});
await vite.listen();
browser=await chromium.launch({channel:'msedge',headless:true,chromiumSandbox:true});
page=await browser.newPage();
page.setDefaultTimeout(20000);
page.on('pageerror',e=>console.log(e.message.slice(0,200)));
page.on('response',r=>{if(r.status()>=400)console.log(r.status(),new URL(r.url()).pathname)});
const login=await page.request.post(origin+'/api/v1/auth/login',{data:{email,password}});
if(!login.ok())throw Error('login '+login.status());
const fs=await import("node:fs/promises");
const {createHash}=await import("node:crypto");
const {default:JSZip}=await import("jszip");
const {registerComicFile}=await import("../src/server/modules/comics/registration.ts");
const {runComicArchiveJob}=await import("../src/server/modules/comics/archive-operations.ts");
await ctx.jobs.start();
await ctx.jobs.execution.register("media.convert",(payload,signal)=>runComicArchiveJob(ctx,payload,signal).catch(e=>{console.log(e.message);throw e}));
const folder=process.env.STORAGE_ROOT;
const storage={id:randomUUID(),name:id,kind:"managed",rootPath:folder};
await db.insert(schema.storageLocations).values(storage);
ctx.files.getStorageService().register(storage);
const fixture=".cache/archive-op-fixtures/";
for(const format of ["cbz","cbr","cb7"]){
 const zip=new JSZip();
 for(const f of ["Art/1.png","Art/02 #.png","Art/10 wide.png","ComicInfo.xml"])zip.file(f,await fs.readFile(fixture+f));
 const original=format==="cbz"?await zip.generateAsync({type:"nodebuffer"}):await fs.readFile(fixture+"sample."+format);
 const relativePath="test."+format;
 await fs.writeFile(path.join(folder,relativePath),original);
 const {workId,representationId}=await registerComicFile(db,ctx.files,{format,userId,file:{storageLocationId:storage.id,relativePath,size:original.length,checksum:createHash("sha256").update(original).digest("hex")},metadata:{title:"Reader "+format+" "+id,authors:[],comicInfoJson:{title:"Embedded"}},pageCount:3,duplicateHandling:"skip"});
 await db.insert(schema.userPlannedItems).values({id:randomUUID(),userId,subjectType:'comic',subjectId:workId,intent:'acquisition_wishlist'});
 for(const width of [1366,820,390]) {
  await page.setViewportSize({width,height:920});
  await page.goto(origin+'/comics/library?view=pull-list');
  await page.getByRole('heading',{name:'Pull list',exact:true}).waitFor();
  await page.getByRole('heading',{name:'Reader '+format+' '+id,exact:true}).waitFor();
  if(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth)) throw Error('Pull list overflow '+width);
 }
 console.log('Authenticated pull list',format,'1366/820/390');
 await page.goto(origin+"/comics/"+workId);
 const label="Manage "+format.toUpperCase()+" archive";
 await page.getByText(label).click();
 await page.getByText("Compare ComicInfo XML").click();
 await page.getByText("Proposed export from the catalog").waitFor();
 for(const width of [1366,820,390]){
 await page.setViewportSize({width,height:920});
 console.log(format,width,await page.evaluate(()=>document.documentElement.scrollWidth));
 }
 await page.getByLabel("Clockwise rotation").selectOption("90");
 await page.getByRole("button",{name:"Save page corrections"}).click();
 await page.getByText("Page corrections saved.").waitFor();
 const run=async text=>{
 const response=page.waitForResponse(r=>r.url().endsWith("/archive")&&r.request().method()==="POST");
 await page.getByRole("button",{name:text}).click();
 const r=await response;
 if(!r.ok())throw Error(await r.text());
 const jobId=(await r.json()).data.jobId;
 for(let i=0;i<80;i++){
 const row=await db.query.jobRuns.findFirst({where:eq(schema.jobRuns.id,jobId)});
 if(row.status==="failed")throw Error(row.error);
 if(row.status==="completed"){console.log(text,row.status);return}
 await page.waitForTimeout(500)
 }
 throw Error("worker timeout");
 };
 await run(format==="cbz"?"Write ComicInfo and retain backup":"Create CBZ alternative");
 if(format==="cbz")await run("Restore previous archive");
 await page.goto(origin+"/read/comic/"+workId+"?representation="+representationId);
 await page.waitForFunction(()=>Array.from(document.images).some(i=>i.src.includes("/pages/")&&i.naturalWidth>0));
 console.log("reader",format,await page.evaluate(()=>Array.from(document.images).filter(i=>i.src.includes("/pages/")).map(i=>[i.naturalWidth,i.naturalHeight])));
}
}finally{await browser?.close();await vite?.close();await ctx.jobs.stop();await app.close();await (await import("node:fs/promises")).rm(process.env.STORAGE_ROOT,{recursive:true,force:true})}
