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
Object.assign(process.env,{APP_URL:origin,NODE_ENV:'test',DATABASE_URL:'postgresql://feylore_test_runner:feylore_test_password@127.0.0.1:55691/feylore_browser_test',SESSION_SECRET:randomUUID(),STORAGE_ROOT:await mkdtemp(path.join(os.tmpdir(),'feed-check-'))});
const pool=createPool(process.env.DATABASE_URL);
await migrate(createDb(pool),{migrationsFolder:'./drizzle'});
await pool.end();
const {app,ctx}=await buildApp();
const db=ctx.db;
let browser,vite,page;
try {
const userId=randomUUID(),seriesId=randomUUID(),id=userId.slice(0,6),feedId=randomUUID(),email=id+'@test.local',password=randomUUID();
await db.insert(schema.users).values({id:userId,email,displayName:id,username:'test'+id,passwordHash:await hash(password)});
await db.insert(schema.userPreferences).values({userId});
const role=await db.query.roles.findFirst({where:eq(schema.roles.name,ROLE_NAMES.ADMIN)});
await db.insert(schema.userRoles).values({userId,roleId:role.id});
await db.insert(schema.comicSeries).values({id:seriesId,title:'Sample series',slug:'strip-'+id,sortTitle:'Sample series'});
await db.insert(schema.comics).values({id,title:'Pilot',sortTitle:'Pilot',seriesId,slug:'pilot-'+id});
await db.insert(schema.libraryMemberships).values({userId,targetType:'comic',targetId:id});
await db.insert(schema.podcastFeeds).values({id:feedId,comicSeriesId:seriesId,publicationKind:'chapter',feedTitle:'Creator feed',feedUrl:'https://example.com/'+id});
await db.insert(schema.publicationReleases).values({id:randomUUID(),feedId,title:'Sample chapter',releaseKey:'first',destination:'https://example.com/first'});
const show=await ctx.podcastDomain.createLocalShow(userId,{title:'Podcast '+id});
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
const {comicProvider}=await import('../src/server/modules/comics/providers.ts');
const manga=randomUUID(),title='Harbor '+id;
const provider=comicProvider('mangadex');
const fixture={provider:'mangadex',id:manga,title,series:title,url:'https://mangadex.org/title/'+manga,identifiers:{mangadex:manga},language:'ja',description:'A voyage',aliases:[],tags:[],genres:['Adventure'],arcs:[],relations:[],credits:[]};
await ctx.metadataRegistry.infrastructure.lookup(provider,{userId,hints:{query:title},mediaModule:'comics'},{},async()=>({payload:{items:[fixture]}}));
await ctx.metadataRegistry.infrastructure.lookup(provider,{userId,hints:{chapters:manga},mediaModule:'comics'},{},async()=>({payload:{chapters:[{releaseKey:feedId,destination:'https://mangadex.org/chapter/'+feedId,title:'First crossing',issueNumber:'2.5',language:'en',translationGroup:'Team',publishedAt:null}]}}));
for(const width of [1366,390]){
await page.setViewportSize({width,height:860});
await page.goto(origin+'/comics/discover');
await page.getByRole('searchbox',{name:'Search comics'}).fill(title);
await page.getByRole('button',{name:'Search source'}).click();
await page.getByRole('heading',{name:title}).waitFor();
await page.getByRole('button',{name:width===1366?/add to acquisition wishlist/i:/remove from acquisition wishlist/i}).first().click();
await page.getByText("Saved.",{exact:true}).waitFor();
if(width===390){
await page.getByRole('button',{name:'Follow MangaDex releases'}).click();
await page.getByRole('button',{name:'Unfollow feed'}).click();
await page.getByRole('button',{name:'Follow feed',exact:true}).click();
await page.getByRole('button',{name:'Unfollow feed'}).waitFor();
}
await page.getByRole('button',{name:'View chapter releases'}).click();
await page.getByRole('link',{name:'First crossing'}).waitFor();
if(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1))throw Error('overflow '+width);
await page.getByRole('listitem').filter({hasText:'First crossing'}).getByRole('button').click();
await page.getByRole('link',{name:'Open in library'}).first().waitFor();
await page.getByRole('link',{name:'Open in library'}).first().click();
await page.getByRole('heading',{name:title+' - First crossing'}).waitFor();
console.log('Authenticated discovery, wish, chapter, acquisition and detail passed',width);
}
} catch(e){console.log(await page?.locator('body').innerText().then(t=>t.slice(-700)));throw e}
finally{await browser?.close();await vite?.close();await app.close()}
