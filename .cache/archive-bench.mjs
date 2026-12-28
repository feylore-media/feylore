import sharp from "sharp";
import {randomBytes} from "node:crypto";
import JSZip from "jszip";
import {createWriteStream} from "node:fs";
import fs from "node:fs/promises";
import {pipeline} from "node:stream/promises";
import os from "node:os";
import path from "node:path";
import {archiveContents,buildCbz} from "../src/server/modules/comics/archive-output.ts";
const folder=await fs.mkdtemp(path.join(os.tmpdir(),"archive-bench-"));
try{
const source=path.join(folder,"source.cbz"),out=path.join(folder,"out.cbz");
const zip=new JSZip();
for(let i=0;i<160;i++){
 const data=await sharp(randomBytes(900*1300*3),{raw:{width:900,height:1300,channels:3}}).resize(1440,2080).jpeg({quality:80}).toBuffer();
 zip.file("Chapter "+Math.floor(i/20)+"/"+i+".jpg",data);
}
await pipeline(zip.generateNodeStream({streamFiles:true}),createWriteStream(source));
zip.files={};
global.gc();
const config={INGEST_TEMP_MAX_BYTES:536870912,INGEST_ARCHIVE_MAX_BYTES:536870912,INGEST_ARCHIVE_MAX_EXPANDED_BYTES:536870912,INGEST_ARCHIVE_MAX_ENTRIES:10000,INGEST_ARCHIVE_MAX_DEPTH:10};
const base=process.memoryUsage().rss;
let peak=base;
const t=setInterval(()=>peak=Math.max(peak,process.memoryUsage().rss),20);
try{
 const start=performance.now();
 const {entries}=await archiveContents(source,"cbz",config);
 const result=await buildCbz(source,entries,out,config,new AbortController().signal,{xml:"<ComicInfo><Title>Benchmark</Title></ComicInfo>",name:"ComicInfo.xml"});
 console.log(result.images.length,"pages",Math.round(performance.now()-start),"ms","RSS delta",peak-base,"source",(await fs.stat(source)).size,"out",(await fs.stat(out)).size)
}finally{clearInterval(t)}
}finally{await fs.rm(folder,{recursive:true,force:true})}
