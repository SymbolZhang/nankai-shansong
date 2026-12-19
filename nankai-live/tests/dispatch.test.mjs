// node --test tests/dispatch.test.mjs   (Node 22.13+)
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync as read } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import {createEngine} from "../public/live/engine.js";
import {handleAPI} from "../lib/dispatch/api.mjs";
import {hash,dayStart,id} from "../lib/dispatch/common.mjs";
import {accept} from "../lib/dispatch/orders.mjs";

const graph=JSON.parse(read("cpp/graph.json"));
const app=JSON.parse(read("public/live/campus.json"));
const run=createEngine(new WebAssembly.Module(read("cpp/engine.wasm")),graph);
const migration=["0000_oval_lockjaw","0001_rider_recovery"].map(name=>read("drizzle/"+name+".sql","utf8")).join("\n");
const manager=id()+id().slice(0,16);
const managerHash=await hash(manager);
const alice=id(), bob=id();

function simulation() {
  const raw=new DatabaseSync(":memory:");
  raw.exec(migration);
  function stmt(sql, params=[]) {
    const s=raw.prepare(sql);
    return {
      bind:(...v)=>stmt(sql,v),
      first:()=>s.get(...params),
      all:()=>({results:s.all(...params)}),
      run:()=>{
        const {changes,lastInsertRowid}=s.run(...params);
        return {meta:{changes,last_row_id:lastInsertRowid}};
      },
      exec:()=>s.columns().length ? {results:s.all(...params)} : stmt(sql,params).run()
    };
  }
  const DB={prepare:stmt,batch(list) {
    raw.exec("BEGIN");
    try { const out=list.map(op=>op.exec());raw.exec("COMMIT");return out; }
    catch(e){raw.exec("ROLLBACK");throw e;}
  }};
  const env={DB,NK_MANAGER_HASH:managerHash};
  let now=Date.parse("2026-12-19T04:04:00Z");
  const change=x=>now+=x;
  async function call(path,key="",input={},expected=200,admin="") {
    const req=new Request("https://example.test/api/"+path, {method:"POST",headers:{
      "Content-Type":"application/json","X-Rider-Key":key,"X-Project-Key":admin
    },body:JSON.stringify(input)});
    const response=await handleAPI(req,env,run,graph,()=>now);
    const out=await response.json();
    if(expected) assert.equal(response.status,expected,JSON.stringify({path,error:out.error}));
    return {...out,status:response.status};
  }
  const register=(name,key,start=9,shareLog=false)=>call("register",key,{name,photo:0,start,shareLog,consent:true});
  return {raw,call,register,change,db:DB};
}

test("服务端和浏览器共用同一地图与 C++ 模块，所有取送组合均连通",()=>{
  assert.deepEqual(graph.nodes,app.nodes);
  assert.deepEqual(graph.edges,app.edges);
  assert.deepEqual(graph.pois,app.pois.map(({name,node,kind})=>({name,node,kind})));
  assert.deepEqual(read("cpp/engine.wasm"),read("public/live/engine.wasm"));
  for(const [from,p] of graph.pois.entries()) if(["校门","商家"].includes(p.kind))
    for(const [to,d] of graph.pois.entries()) if(!["校门","商家"].includes(d.kind)) {
      const route=run({op:"route",from,to});
      assert.equal(route.stops[1].poi,to);
      assert.ok(Number.isFinite(route.distance));
      assert.deepEqual(route.route.at(-1),graph.nodes[d.node]);
    }
  assert.equal(dayStart(Date.parse("2026-12-19T16:01:00Z")),Date.parse("2026-12-19T16:00:00Z"));
});

test("管理员限时名册与统计分离，重复导出、撤销和过期不影响原码",async()=>{
  const {call,register,change,raw}=simulation();
  await register("测试甲",alice);await register("测试乙",bob);
  const params={kind:"recovery",confirm:true};
  const issue=()=>call("exportRows","",params,200,manager);
  await call("exportRows",alice,params,403);
  await call("exportRows","",{kind:"recovery"},400,manager);
  const first=await issue();
  assert.equal(first.rows.length,2);
  assert.notEqual(first.rows[0].recovery,first.rows[1].recovery);
  assert.equal(first.rows[0].until-first.now,1800000);
  const row=first.rows[0];
  const normal=await call("exportRows","",{kind:"riders"},200,manager);
  assert.ok(!JSON.stringify(normal).includes("recovery"));
  const saved=JSON.stringify(raw.prepare("select * from riders").all());
  assert.ok(!saved.includes(row.recovery.replaceAll("-","").slice(2).toLowerCase()));
  const second=await issue();
  await call("recover",id(),{name:row.name,recovery:row.recovery},400);
  await call("revokeRecoveries",bob,{confirm:true},403);
  await call("revokeRecoveries","",{confirm:true},200,manager);
  await call("recover",id(),{name:row.name,recovery:second.rows[0].recovery},400);
  const third=await issue();
  change(1800000);
  await call("recover",id(),{name:row.name,recovery:third.rows[0].recovery},400);
  assert.equal((await call("sync",alice)).me.id,row.id);
});

test("一次性找回码只能被一台设备使用，旧码失效，账号订单与送达成绩保留",async()=>{
  const {call,register,change}=simulation();
  const {me}=await register("小开",alice);
  await register("小南",bob);
  const order=(await call("sync",alice)).offers[0];
  await call("accept",alice,{id:order.id});
  const result=await call("exportRows","",{kind:"recovery",confirm:true},200,manager);
  const {name,recovery}=result.rows.find(row=>row.id===me.id);
  assert.match(recovery,/^NK-([A-F0-9]{4}-){7}[A-F0-9]{4}$/);
  await call("recover",id(),{name:"小南",recovery},400);
  await call("recover",bob,{name,recovery},400);
  const devices=[id(),id()];
  const results=await Promise.all(devices.map(k=>call("recover",k,{name,recovery},0)));
  assert.deepEqual(results.map(r=>r.status).sort(),[200,400]);
  const valid=devices[results.findIndex(r=>r.status===200)];
  await call("history",alice,{},401);
  await call("recover",id(),{name,recovery},400);
  const state=await call("sync",valid);
  assert.equal(state.me.id,me.id);assert.equal(state.active[0].id,order.id);
  change(600000);
  const logged=await call("history",valid);
  assert.equal(logged.rows[0].id,order.id);assert.equal(logged.person.done,1);
  assert.equal((await call("sync",bob)).me.name,"小南");
});

test("超过单页数量也能为每名骑手单独生成不重复的找回码",async()=>{
  const {call,register}=simulation();
  await Promise.all(Array.from({length:39},(_,i)=>register("班级测试"+i,id())));
  const input={kind:"recovery",confirm:true};
  const first=await call("exportRows","",input,200,manager);
  assert.ok(first.more);
  const next=await call("exportRows","",{...input,cutoff:first.cutoff,cursor:first.rows.at(-1).seq},200,manager);
  assert.ok(!next.more);
  const all=first.rows.concat(next.rows);
  assert.equal(new Set(all.map(o=>o.recovery)).size,39);
  assert.equal(new Set(all.map(o=>o.id)).size,39);
});

test("空站无机器人、昵称唯一、凭证恢复、无越权披露或虚构订单",async()=>{
  const {call,register}=simulation();
  const guest=await call("sync");
  assert.equal(guest.online,0);assert.equal(guest.peers.length,0);
  assert.equal(guest.offers.length,8);
  await call("register",alice,{name:"阿光",photo:0,start:9},400);
  await call("register",alice,{name:"<标签>",photo:0,start:9,consent:true},400);
  const {me}=await register("阿光",alice);
  assert.equal((await register("阿光",alice)).me.id,me.id);
  await call("register",bob,{name:"阿光",photo:1,start:9,consent:true},409);
  await register("阿树",bob);
  await call("sync",id(),{},401);
  const session=await call("sync",alice);
  assert.equal(session.me.id,me.id);
  assert.equal(session.online,2);assert.equal(session.peers[0].name,"阿树");
  assert.ok(!JSON.stringify(session).includes("key_hash"));
  assert.deepEqual((await call("sync",bob)).offers,guest.offers);
  await call("accept","",{id:guest.offers[0].id},401);
  await call("makeOrder",bob,{from:6,to:6,ref:id()},400);
  await call("makeOrder",bob,{from:1000000,to:6,ref:id()},400);
  await call("exportRows",alice,{kind:"orders"},403);
  await call("leaderboard",alice,{},403,id());
});

test("同单竞争只有一位赢家，客户端无权修改金额或加速时间",async()=>{
  const {call,register,change}=simulation();
  await register("甲",alice);await register("乙",bob);
  const o=(await call("sync",alice)).offers[0];
  const results=await Promise.all([alice,bob].map(k=>call("accept",k,{id:o.id,cents:9999,now:0},0)));
  assert.deepEqual(results.map(x=>x.status).sort(),[200,409]);
  const winner=results[0].status===200?alice:bob;
  const loser=winner===alice?bob:alice;
  const win=await call("sync",winner);
  assert.equal(win.active[0].cents,o.cents);assert.equal((await call("sync",loser)).active.length,0);
  assert.ok((await call("accept",winner,{id:o.id})).repeat);
  change(400000);
  const history=await call("history",winner);
  assert.equal(history.rows.length,1);assert.equal(history.person.done,1);
  assert.deepEqual((await call("history",loser,{rider:win.me.id})).rows,[]);
  assert.equal((await call("history",loser,{rider:win.me.id},200,manager)).rows.length,1);
  const top=await call("leaderboard",winner,{period:"today"});
  assert.equal(top.rows[0].id,win.me.id);assert.equal(top.delivered,1);
  await call("edit",winner,{name:"改名",photo:"keep",shareLog:true});
  assert.equal((await call("history","",{rider:win.me.id})).rows.length,1);
  assert.equal((await call("exportRows","",{kind:"orders"},200,manager)).rows.length,1);
  assert.equal((await call("exportRows","",{kind:"riders"},200,manager)).rows.length,2);
  change(86400000);
  assert.equal((await call("leaderboard",winner,{period:"today"})).delivered,0);
  assert.equal((await call("leaderboard",winner)).delivered,1);
});

test("同账号并发防丢单，最多三单，合单路程连续，关闭页面后仍送达",async()=>{
  const {call,register,change,db,raw}=simulation();
  await register("小南",alice);
  const {offers,now}=await call("sync",alice);
  const rider=raw.prepare("SELECT * FROM riders").get();
  const take=i=>accept({db,me:rider,now,run,input:{id:offers[i].id}});
  await take(0);await assert.rejects(take(1),e=>e.status===409);
  for (const o of offers.slice(1,3)) {
    change(529);
    const before=await call("sync",alice);
    await call("accept",alice,{id:o.id});
    const after=await call("sync",alice);
    const [first,second]=[before,after].map(s=>run({op:"where",rider:s.me.motion,now:s.now}).route[0]);
    assert.ok(Math.hypot(first[0]-second[0],first[1]-second[1])<0.001);
  }
  await call("accept",alice,{id:offers[3].id},409);
  const trip=await call("sync",alice);
  assert.equal(trip.active.length,3);
  for(const o of trip.active) assert.ok(o.accepted<=o.pickup && o.pickup<=o.finish);
  change(900000);
  const done=await call("sync",alice);
  assert.equal(done.stats.done,3);assert.equal(done.active.length,0);
  assert.equal(done.stats.cents,offers.slice(0,3).reduce((a,b)=>a+b.cents,0));
  assert.equal((await call("history",alice,{limit:2})).more,true);
  assert.equal((await call("history",alice,{offset:2})).rows.length,1);
  assert.equal(run({op:"where",now:done.now,rider:done.me.motion}).distance,0);
  await call("accept",alice,{id:offers[3].id},409);
});

test("模拟发单幂等、休息、账号注销和发布者隐私",async()=>{
  const {call,register,change}=simulation();
  const {me}=await register("小开",alice);await register("小周",bob);
  const req={from:26,to:6,ref:id()};
  const made=await call("makeOrder",alice,req);
  assert.equal((await call("makeOrder",alice,req)).id,made.id);
  await call("makeOrder",alice,{...req,ref:id()},429);
  await call("changeShift",bob,{accepting:false});
  await call("accept",bob,{id:made.id},409);
  await call("changeShift",bob,{accepting:true});
  await call("accept",bob,{id:made.id});
  await call("removeAccount",bob,{confirmId:me.id},400);
  await call("removeAccount",alice,{confirmId:me.id});
  await call("sync",alice,{},401);
  change(180000);
  assert.equal((await call("sync",bob)).stats.done,1);
  assert.equal((await call("leaderboard",bob)).total,1);
});

test("全班并发打开大厅、竞争同一张订单、榜单分页与并发补单",async()=>{
  const {call,register,change}=simulation();
  const keys=Array.from({length:36},()=>id());
  const riders=await Promise.all(keys.map((key,i)=>register("同学"+i,key,i)));
  const snapshots=await Promise.all(keys.map(key=>call("sync",key)));
  const offers=snapshots[0].offers;
  for(const site of snapshots){
    assert.deepEqual(site.offers,offers);
    assert.equal(site.peers.length,35);
    assert.equal(site.online,36);
  }
  assert.equal(offers.length,8);
  const n=offers[0].id;
  const claim=await Promise.all(keys.map(key=>call("accept",key,{id:n},0)));
  assert.equal(claim.filter(r=>r.status===200).length,1);
  assert.equal(claim.filter(r=>r.status===409).length,35);
  const winner=riders[claim.findIndex(r=>r.status===200)].me.id;
  change(500000);
  const first=await call("leaderboard",keys.at(-1),{limit:30});
  const next=await call("leaderboard",keys.at(-1),{limit:30,offset:30});
  assert.equal(first.rows[0].id,winner);
  assert.equal(first.mine.id,riders.at(-1).me.id);
  assert.equal(first.total,36);assert.equal(first.delivered,1);
  assert.equal(new Set([...first.rows,...next.rows].map(r=>r.id)).size,36);
  const refill=await Promise.all(keys.slice(0,9).map(key=>call("sync",key)));
  assert.equal(refill[0].offers.length,8);
  for (const site of refill)assert.deepEqual(site.offers,refill[0].offers);
});

test("手机端轨迹插值与 C++ 裁剪后的实际路网位置一致",async()=>{
  const {position}=await import("../public/live/client.js");
  const {call,register,change}=simulation();
  await register("查轨迹",alice);
  for(let i=0;i<3;i++){
    const live=await call("sync",alice);
    await call("accept",alice,{id:live.offers[0].id});
    change(783);
  }
  const {me,now}=await call("sync",alice);
  for (let delta=0;delta<360000;delta+=1135) {
    const native=run({op:"where",now:now+delta,rider:me.motion});
    const web=position(me.motion,graph.nodes,now+delta,true);
    assert.ok(Math.hypot(web.route[0][0]-native.route[0][0], web.route[0][1]-native.route[0][1])<.001);
    assert.ok(Math.abs(web.distance-native.distance)<.001);
  }
});
