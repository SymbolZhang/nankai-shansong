import http from "node:http";
import {Readable} from "node:stream";
import {join,extname} from "node:path";
import {readFileSync, readdirSync, existsSync} from "node:fs";
import {createHash} from "node:crypto";
import {handleAPI} from "../lib/dispatch/api.mjs";
import {verifyManager} from "../lib/dispatch/common.mjs";
import {createEngine} from "../public/live/engine.js";
import {openStore} from "./store.mjs";
import {hydrate} from "./seed.mjs";

process.umask(0o077);
const dir=process.env.NK_STORAGE || "/mnt/workspace/nankai";
if(!process.env.NK_STORAGE&&!existsSync("/mnt/workspace"))throw Error("需要持久化存储卷");
if(!/^[0-9a-f]{64}$/.test(process.env.NK_MANAGER_HASH||""))throw Error("需要管理校验值");
const publicRoot=join(process.cwd(),"public");
const graph=JSON.parse(readFileSync(join(publicRoot,"live/campus.json"),"utf8"));
const run=createEngine(new WebAssembly.Module(readFileSync(join(publicRoot,"live/engine.wasm"))),graph);
const store=openStore(dir,join(process.cwd(),"drizzle"));
hydrate(store,process.env,run);
const env={DB:store.DB,BUCKET:store.BUCKET,NK_MANAGER_HASH:process.env.NK_MANAGER_HASH};
const contentTypes={".html":"text/html; charset=utf-8",".js":"text/javascript; charset=utf-8",".css":"text/css; charset=utf-8",
 ".wasm":"application/wasm",".json":"application/json",".webmanifest":"application/manifest+json",
 ".png":"image/png",".webp":"image/webp",".svg":"image/svg+xml"};
const assets=new Map();
function asset(path,file){
  const type=contentTypes[extname(file)];
  if(!type)return;
  const data=readFileSync(file);
  assets.set(path,{data,type,etag:'"'+createHash("sha256").update(data).digest("hex").slice(0,32)+'"'});
}
asset("/","lib/index.html");
assets.set("/index.html",assets.get("/"));
asset("/favicon.svg","public/favicon.svg");
for (const f of readdirSync(join(publicRoot,"live")))asset("/live/"+f,join(publicRoot,"live",f));

const server=http.createServer({requestTimeout:30000,headersTimeout:12000},async(req,res)=>{
  res.setHeader("X-Content-Type-Options","nosniff");
  res.setHeader("Referrer-Policy","no-referrer");
  res.setHeader("Permissions-Policy","geolocation=(),camera=(),microphone=()");
  res.setHeader("Cache-Control","no-store");
  try {
    const path=new URL(req.url,"http://station.local").pathname;
    if(path==="/healthz"){res.setHeader("Content-Type","application/json");res.end('{"ready":true}');return;}
    if(path.startsWith("/api/")){
      const headers=new Headers();
      for(const key of ["content-type","content-length","sec-fetch-site","x-rider-key","x-project-key"]){
        if(typeof req.headers[key]==="string")headers.set(key,req.headers[key]);
      }
      const request=new Request("http://station.local"+path,{
        method:req.method,headers,...(["GET","HEAD"].includes(req.method)?{}:{body:Readable.toWeb(req),duplex:"half"})
      });
      if(path==="/api/migration-status"){
        if(req.method!=="POST"||!(await verifyManager(request,env).catch(()=>false))){res.writeHead(403).end();return;}
        res.setHeader("Content-Type","application/json");
        res.end(JSON.stringify({
          imported:JSON.parse(store.conn.prepare("SELECT value FROM meta WHERE name='imported'").get()?.value||"null"),
          intact:store.conn.prepare("PRAGMA quick_check").get().quick_check==="ok",
          persistent:!process.env.NK_STORAGE,version:3
        }));
        return;
      }
      const response=await handleAPI(request,env,run,graph);
      res.writeHead(response.status,Object.fromEntries(response.headers));
      res.end(Buffer.from(await response.arrayBuffer()));return;
    }
    const item=assets.get(path);
    if(!item||!["GET","HEAD"].includes(req.method)){res.writeHead(404).end();return;}
    res.setHeader("Content-Type",item.type);
    res.setHeader("Cache-Control","public, max-age=0, must-revalidate");
    res.setHeader("ETag",item.etag);
    if(req.headers["if-none-match"]===item.etag){res.writeHead(304).end();return;}
    if(item.type.startsWith("text/html"))res.setHeader("Content-Security-Policy",
      "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; object-src 'none'; base-uri 'none'; form-action 'self'");
    res.setHeader("Content-Length",item.data.byteLength);
    res.end(req.method==="HEAD"?undefined:item.data);
  } catch {
    if(!res.headersSent)res.writeHead(503,{"Content-Type":"application/json; charset=utf-8"});
    res.end('{"error":"暂时无法完成操作，请重试"}');
  }
});
server.listen(Number(process.env.PORT||7860),process.env.NK_HOST||"0.0.0.0",()=>console.log("Station ready"));
for(const signal of ["SIGTERM","SIGINT"])process.on(signal,()=>server.close(()=>{store.conn.close();process.exit(0);}));
