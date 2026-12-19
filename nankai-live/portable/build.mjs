// 精确列出所有可发布文件。构建目录不包含学号、用户数据、开发工具或源码映射。
import {buildSync,transformSync} from "esbuild";
import {fileURLToPath} from "node:url";
import {join,dirname} from "node:path";
import {readFileSync,writeFileSync,readdirSync,mkdirSync} from "node:fs";
import {createHash} from "node:crypto";
const root=fileURLToPath(new URL("../", import.meta.url));
const target=join(root,".studio-dist");
const files=new Set();
function write(name,bytes){
  const output=join(target,name);
  mkdirSync(dirname(output),{recursive:true});
  writeFileSync(output,bytes);
  files.add(name);
}
function copy(name,from=name){write(name,readFileSync(join(root,from)));}
const {outputFiles:[server]}=buildSync({absWorkingDir:root,entryPoints:["portable/server.mjs"],bundle:true,
  platform:"node",format:"esm",target:"node24",write:false,minify:true,charset:"utf8",legalComments:"none"});
write("station.mjs",server.contents);
copy("Dockerfile","portable/Dockerfile");
write("README.md",`---
sdk: docker
app_port: 7860
---
# 南开闪送 · 八里台骑手站

南开大学八里台校区数据结构课程项目。模拟订单和路线，不提供真实交易或配送。请使用昵称参加，妥善保管个人骑手码。

地图数据 © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright)，使用 ODbL 协议。
`);
for (const name of ["lib/index.html","public/favicon.svg","drizzle/0000_oval_lockjaw.sql","drizzle/0001_rider_recovery.sql"])
  copy(name);
for (const name of ["campus.json","engine.wasm","heroes.webp","app-icon.png","app.webmanifest","invite.png","invite-card.png"])
  copy("public/live/"+name);
for(const name of ["app.js","client.js","engine.js","icons.js","map.js","terrain.js","style.css","online.css"]){
  const loader=name.endsWith(".css")?"css":"js";
  const src="public/live/"+name;
  const {code}=transformSync(readFileSync(join(root,src),"utf8"),{loader,target:"es2020",
    charset:"utf8",minifyWhitespace:true,minifySyntax:true,minifyIdentifiers:true,legalComments:"none"});
  write(src,code);
}
const manifest={};
for(const d of readdirSync(target,{recursive:true,withFileTypes:true})){
  if(d.isDirectory())continue;
  const file=join(d.parentPath,d.name);
  const name=file.slice(target.length+1).replaceAll("\\","/");
  if(!d.isFile()||!files.has(name))throw Error("检测到未批准的发布文件 "+name);
  const bytes=readFileSync(file);
  if(bytes.includes(Buffer.from("sourceMappingURL=")))throw Error("发布目录含源码映射 "+name);
  manifest[name]=createHash("sha256").update(bytes).digest("hex");
}
if(Object.keys(manifest).length!==files.size)throw Error("运行文件不齐");
mkdirSync(join(root,".build"),{recursive:true});
writeFileSync(join(root,".build/studio-files.json"),JSON.stringify(manifest,null,2));
console.log("公开构建完成，已校验 "+files.size+" 个运行文件");
