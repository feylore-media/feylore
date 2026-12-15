import assert from 'node:assert/strict';import {chromium} from 'playwright';import {writeFile} from 'node:fs/promises';
const base=process.env.FEYLORE_UI10_BROWSER_URL??'http://localhost:3000',email=process.env.FEYLORE_UI10_EMAIL,password=process.env.FEYLORE_UI10_PASSWORD;
assert.ok(email&&password);const browser=await chromium.launch({executablePath:process.env.EDGE_PATH??'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true});
const page=await browser.newPage({viewport:{width:1440,height:900}});page.setDefaultTimeout(12000);const report={checks:[],errors:[]};page.on('pageerror',e=>report.errors.push(e.message));
await page.addInitScript(()=>{window.__acceptanceAudio=[];const NativeAudio=window.Audio;window.Audio=new Proxy(NativeAudio,{construct(target,args){const audio=Reflect.construct(target,args);window.__acceptanceAudio.push(audio);return audio;}});});
const get=async route=>{const r=await page.request.get(`${base}/api/v1${route}`);assert.equal(r.status(),200,route);return(await r.json()).data;};
try{
await page.goto(`${base}/login`);await page.locator('#email').fill(email);await page.locator('#password').fill(password);await page.locator('button[type=submit]').click();await page.waitForURL(`${base}/`);
const audio=await get('/audiobooks?limit=50');assert.ok(audio.length>=11);report.audioCount=audio.length;
const work=audio.find(item=>item.title.startsWith('Frankenstein'));const detail=await get(`/audiobooks/${work.slug}`);const rep=detail.representations.find(rep=>rep.files.some(file=>file.role==='content'));
const manifest=await get(`/representations/${rep.id}/playback`);report.audioManifest=manifest;
await page.goto(`${base}/audiobooks/${work.slug}`);await page.getByRole('button',{name:/^(Play|Continue Listening|Resume)$/}).first().click();await page.waitForTimeout(1200);await page.getByRole('button',{name:'Expand',exact:true}).click();
const chapters=page.getByRole('combobox',{name:'Chapters',exact:true});assert.equal(await chapters.locator('option').count(),2);
await chapters.selectOption('1');await page.waitForTimeout(500);report.secondChapterTime=await page.evaluate(()=>window.__acceptanceAudio.find(audio=>audio.src).currentTime);assert.ok(report.secondChapterTime>5);report.checks.push('Imported two-chapter M4B; chapter selector seeks to second chapter');
await page.getByRole('button',{name:'Previous chapter',exact:true}).click();await page.waitForTimeout(500);assert.equal(await chapters.inputValue(),'0');
await page.getByRole('button',{name:'Next chapter',exact:true}).click();await page.waitForTimeout(500);assert.equal(await chapters.inputValue(),'1');report.checks.push('Previous/next chapter controls maintain active chapter');
await page.evaluate(()=>{const audio=window.__acceptanceAudio.find(a=>a.src);audio.currentTime=audio.duration-.25;});await page.waitForTimeout(2500);
report.completed=await get(`/audiobooks/${work.slug}`);assert.ok(report.completed.userState.progress.positionSeconds>=report.completed.userState.progress.durationSeconds-1);report.checks.push('Natural end after seeking near end persists completed position');
await page.getByRole('button',{name:'Collapse',exact:true}).click();await page.goto(`${base}/audiobooks/library`);await page.screenshot({path:'tests/visual-baseline/ui10-books-audiobooks/final-audiobooks-desktop.png'});
const books=await get('/books?limit=50');const overlay=books.find(book=>book.title==='Frankenstein — synchronized excerpt');assert.ok(overlay);
await page.goto(`${base}/read/book/${overlay.slug}`);await page.getByRole('button',{name:'Play read-along',exact:true}).click();await page.waitForTimeout(2500);report.overlayText=await page.locator('body').innerText();report.overlayAudio=await page.evaluate(()=>window.__acceptanceAudio.map(audio=>({src:audio.src.startsWith('blob:')?'blob':audio.src,paused:audio.paused,time:audio.currentTime,error:audio.error?.message})));
assert.ok(report.overlayAudio.some(audio=>audio.src==='blob'&&!audio.paused&&audio.time>0));report.checks.push('Actual synchronized EPUB audio plays through authenticated resources');
await page.screenshot({path:'tests/visual-baseline/ui10-books-audiobooks/final-overlay-playing.png'});
}catch(e){report.failure=e.stack;process.exitCode=1;}finally{await writeFile('tests/visual-baseline/ui10-books-audiobooks/final-functional-report.json',JSON.stringify(report,null,2));await browser.close();console.log(JSON.stringify({checks:report.checks,failure:report.failure,errors:report.errors,overlayText:report.overlayText,overlayAudio:report.overlayAudio}));}
