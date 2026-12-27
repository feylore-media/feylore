import {comicProvider} from '../src/server/modules/comics/providers.ts';
for(const key of ["mangadex","anilist"]){
try{
 const p=comicProvider(key);
 const r=await p.fetch({hints:{query:"Yotsuba"}});
 console.log(key,r.payload.items.length);
 if(key==='mangadex'&&r.payload.items[0]){
 await new Promise(r=>setTimeout(r,1250));
 console.log('chapters',(await p.fetch({hints:{chapters:r.payload.items[0].id}})).payload.chapters.length)
 }
}catch(e){console.log(key,e.code,e.message.slice(0,80));process.exitCode=1}
}
