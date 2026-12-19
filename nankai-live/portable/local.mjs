// 本地开发独立入口。不会读取线上配置或向公网提供服务。
import {createHash, randomBytes} from "node:crypto";
import {mkdirSync, readFileSync, writeFileSync} from "node:fs";
import {resolve} from "node:path";
import {fileURLToPath} from "node:url";

process.chdir(fileURLToPath(new URL("../",import.meta.url)));
process.umask(0o077);
const port=Number(process.env.PORT||8783);
if (!Number.isInteger(port)||port<1||port>65535) throw Error("PORT 应介于 1 和 65535 之间");
const home=resolve(".local");
mkdirSync(home,{recursive:true,mode:0o700});
const file=resolve(home,"manager.txt");
try {
  writeFileSync(file,randomBytes(24).toString("hex")+"\n",{flag:"wx",mode:0o600});
} catch (e) {
  if(e.code!=="EEXIST")throw e;
}
const key=readFileSync(file,"utf8").trim();
if(!/^[a-f0-9]{48}$/.test(key))throw Error("本机管理码格式错误，请检查 .local/manager.txt");
for(const name of Object.keys(process.env))if(name.startsWith("NK_SEED_"))delete process.env[name];
Object.assign(process.env,{
  NK_HOST:"127.0.0.1",PORT:String(port),NK_EMPTY_STATION:"1",
  NK_STORAGE:resolve(home,"data"),
  NK_MANAGER_HASH:createHash("sha256").update(key).digest("hex")
});
await import("./server.mjs");
console.log("本地骑手站 http://127.0.0.1:"+port+"/");
console.log("本机管理码保存在 nankai-live/.local/manager.txt，请勿提交或分享。");
