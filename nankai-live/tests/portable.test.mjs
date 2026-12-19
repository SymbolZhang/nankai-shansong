import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync,mkdtempSync,unlinkSync,rmdirSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {gzipSync} from "node:zlib";
import {createHash} from "node:crypto";
import {createEngine} from "../public/live/engine.js";
import {handleAPI} from "../lib/dispatch/api.mjs";
import {id} from "../lib/dispatch/common.mjs";
import {openStore} from "../portable/store.mjs";
import {hydrate} from "../portable/seed.mjs";

const graph=JSON.parse(readFileSync("public/live/campus.json"));
const run=createEngine(new WebAssembly.Module(readFileSync("public/live/engine.wasm")),graph);

async function post(store,method,key,body={},status=200) {
  const request=new Request("https://station.example/api/"+method,{method:"POST",
    headers:{"Content-Type":"application/json","X-Rider-Key":key},body:JSON.stringify(body)});
  const response=await handleAPI(request,store,run,graph);
  assert.equal(response.status,status);
  return await response.json();
}
function secrets(data){
  const bytes=Buffer.from(JSON.stringify(data)),str=gzipSync(bytes).toString("base64");
  return {NK_SEED_0:str.slice(0,120),NK_SEED_1:str.slice(120),
    NK_SEED_SHA256:createHash("sha256").update(bytes).digest("hex")};
}
async function example(){
  const source=openStore(":memory:","drizzle");
  try{
    const key=id();
    const {me}=await post(source,"register",key,{name:"西门测试",photo:0,start:5,consent:true});
    const {offers}=await post(source,"sync",key);
    await post(source,"accept",key,{id:offers[0].id});
    const {conn}=source;
    const riders=conn.prepare("SELECT * FROM riders").all();
    const orders=conn.prepare("SELECT * FROM orders").all();
    const portrait=id();
    riders[0].photo=portrait;
    const images={[portrait]:Buffer.from([255,216,255,217]).toString("base64")};
    return {key,me,snapshot:{format:1,riders,orders,images},photo:portrait};
  } finally{source.conn.close();}
}

test("带既有订单和头像的原数据库导入后，重启无需迁移配置，旧骑手码仍有效",async()=>{
  const temp=mkdtempSync(join(tmpdir(),"nk-portable-test-"));
  const {key,me,snapshot,photo}=await example();
  let station=openStore(temp,"drizzle");
  try{
    hydrate(station,secrets(snapshot),run);
    const before=await post(station,"sync",key);
    assert.equal(before.me.id,me.id);
    assert.equal(before.me.joined,me.joined);
    assert.equal(before.active.length+before.stats.done,1);
    assert.deepEqual(Array.from(station.BUCKET.get("portraits/"+photo).body),[255,216,255,217]);
    const key2=id();
    const extra=await post(station,"register",key2,{name:"重启前注册",photo:1,start:2,consent:true});
    station.conn.close();
    station=openStore(temp,"drizzle");
    hydrate(station,{},run);
    hydrate(station,secrets(snapshot),run);
    const me2=(await post(station,"sync",key2)).me;
    assert.equal(me2.joined,extra.me.joined);
    assert.equal((await post(station,"leaderboard","")).total,2);
    assert.equal(station.conn.prepare("SELECT COUNT(*) AS n FROM orders WHERE rider IS NOT NULL").get().n,1);
    assert.equal(station.conn.prepare("PRAGMA quick_check").get().quick_check,"ok");
  } finally{
    station.conn.close();
    unlinkSync(join(temp,"rider-station.sqlite"));
    rmdirSync(temp);
  }
});
test("没有正式卷或校验失败时不启动空站，外键冲突回滚整批数据",async()=>{
  const station=openStore(":memory:","drizzle");
  try{
    const {snapshot}=await example();
    assert.throws(()=>hydrate(station,{},run),/暂停启动/);
    assert.throws(()=>hydrate(station,{...secrets(snapshot),NK_SEED_SHA256:"wrong"},run),/校验/);
    const bad=structuredClone(snapshot);
    bad.orders.find(o=>o.rider).rider=id();
    assert.throws(()=>hydrate(station,secrets(bad),run));
    assert.equal(station.conn.prepare("SELECT count(*) AS n FROM riders").get().n,0);
    assert.equal(station.conn.prepare("SELECT count(*) AS n FROM orders").get().n,0);
    assert.equal(station.conn.prepare("SELECT count(*) AS n FROM uploads").get().n,0);
    assert.equal(station.conn.prepare("SELECT value FROM meta WHERE name='initialized'").get(),undefined);
    hydrate(station,secrets(snapshot),run);
    assert.equal(station.conn.prepare("SELECT count(*) AS n FROM riders").get().n,1);
  } finally {station.conn.close();}
});
