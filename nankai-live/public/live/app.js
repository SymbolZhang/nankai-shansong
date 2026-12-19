import { createEngine } from "./engine.js";
import { api, session, setKey, watchAccount, keygen, normal, displayKey, copyText, fmtTime, stamp, dateOf, mins, money, dist, position, saveReport } from "./client.js";

const $=id=>document.getElementById(id);
const esc=s=>String(s).replace(/[&<>"']/g,ch=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[ch]));
let campus, pois, run, map;
const label=id=>esc(pois[id].name);
const merchant=p=>p.kind==="商家"||p.kind==="校门";
function html(el,content){if(el._value!==content){el.innerHTML=content;el._value=content;}}
const btn=(act,text,cls="soft",extra="")=>'<button type="button" class="'+cls+'" data-action="'+act+'" '+extra+'>'+text+'</button>';
let alertTimer=0;
function toast(text){
  $("toast").textContent=text;$("toast").classList.add("show");clearTimeout(alertTimer);
  alertTimer=setTimeout(()=>$("toast").classList.remove("show"),2550);
}

const modal=$("modal"), siteURL=location.origin+"/";
if(window.self!==window.top)document.documentElement.classList.add("embedded");
const state={me:null, offers:[], active:[], stats:null, peers:[], online:0};
let tab="board", mode="智能推荐", chosen, currentPlan, activeView=null;
let epoch=Date.now(), anchor=performance.now(), lastUpdate=0, lastFrame=0, lastRender=0, generation=0;
const clock=()=>epoch+(performance.now()-anchor);
const skipped=new Set();
const reduced=matchMedia("(prefers-reduced-motion: reduce)");
let recent=[], hasMore=false, syncing=false, connected=false, processing=false;
let rankPeriod="all", rankOffset=0, scene="", formSerial=0, pendingRegistration="", preferredStart=9;
const motion=()=>state.me?.motion||{at:pois[preferredStart].node};
const withManager=(path,input={})=>api(path,input,session.key,session.manager);
function notifyError(message){
  if(modal.open&&$("formError"))$("formError").textContent=message;
  else toast(message);
}
async function guarded(task,trigger){
  if(processing)return;
  processing=true;
  if(trigger){trigger.disabled=true;trigger.setAttribute("aria-busy","true");}
  if($("formError"))$("formError").textContent="";
  try{await task();}catch(e){notifyError(e.message);}
  finally{processing=false;if(trigger){trigger.disabled=false;trigger.removeAttribute("aria-busy");}}
}
function show(title,body,submit,type=""){
  closePanels();
  formSerial++;
  scene=type;modal.className=type;
  modal.innerHTML='<div class="row top"><h2 id="modalTitle">'+esc(title)+'</h2>'+btn("close",icon("close",18),"close",'aria-label="关闭"')+'</div><form id="dialogForm">'+body+'<p id="formError" class="error" role="alert"></p></form>';
  $("dialogForm").onsubmit=e=>{e.preventDefault();if(submit)guarded(submit,e.submitter);};
  if(!modal.open)modal.showModal();
  modal.scrollTop=0;
}
function profile(){
  const me=state.me;
  html($("profile"),me?avatar(me.photo)+"<b>"+esc(me.name)+"</b>":icon("user",18)+"<b>注册骑手</b>");
  $("profile").setAttribute("aria-label",me?"骑手中心 "+me.name:"注册骑手");
  html($("online"),'<span></span>'+state.online+' 人在线');
}
function people(now){
  const point=(m,r)=>{
    const [x,y]=position(m,campus.nodes,now);
    return {x,y,guest:!r,pic:r?.photo,name:r?.name,id:r?.id};
  };
  return [point(motion(),state.me),...state.peers.map(r=>point(r,r))];
}
function resetLocal(){
  generation++;setKey("");session.manager="";map.trail=[];
  skipped.clear();recent=[];hasMore=false;chosen=null;state.me=null;state.stats=null;state.active=[];
  tab="board";modal.close();map.pin=null;activeView=null;preferredStart=9;
}
async function sync(force=false,refocus=false){
  if(syncing&&!force)return;
  const request=++generation;
  syncing=true;
  const t=performance.now();
  try {
    const data=await api("sync");
    if(request!==generation)return;
    const oldUser=state.me,old=state.stats;
    const prevPending=state.active.filter(o=>o.pickup>epoch).length;
    Object.assign(state,data);
    anchor=performance.now();epoch=data.now+Math.min(1800,(anchor-t)/2);
    const first=!lastUpdate;
    lastUpdate=anchor;connected=true;$("network").hidden=true;
    if(first && state.active.length)tab="trip";
    profile();
    if(oldUser && oldUser.id===state.me?.id && old && state.stats.done>old.done){
      toast("已送达　+"+money(state.stats.cents-old.cents));
      if(!state.active.length && tab==="trip" && !activeView){tab="history";chosen=null;refocus=true;}
      if(tab==="history")await loadHistory(false,false);
    } else if(oldUser && prevPending>state.active.filter(o=>o.pickup>clock()).length && state.active.length && !force){
      toast("已取餐，前往下一站");
    }
    if(!state.active.length)map.trail=[];
    if(request===generation)redraw(refocus||first);
    return true;
  }catch(e){
    if(request!==generation)return;
    if(e.status===401 && session.key){
      resetLocal();toast("骑手码已失效，请重新登录");return await sync(true,true);
    }
    connected=false;
    $("network").hidden=false;$("network").textContent="连接中断，正在重试";
    if(!lastUpdate)throw e;
    if(force)throw e;
  }finally{if(request===generation)syncing=false;}
}
async function loadHistory(append=false,repaint=true){
  if(!state.me){recent=[];hasMore=false;return;}
  const identity=state.me.id;
  const result=await api("history",{offset:append?recent.length:0,limit:20});
  if(state.me?.id!==identity)return;
  recent=append?recent.concat(result.rows):result.rows;hasMore=result.more;
  if(repaint&&tab==="history")redraw();
}
function sortOffers(now){
  const valid=state.offers.filter(o=>o.expires>now);
  for(const id of skipped)if(!valid.some(o=>o.id===id))skipped.delete(id);
  const offers=valid.filter(o=>!skipped.has(o.id));
  const scored=run({op:"rank",now,rider:motion(),offers}).offers||[];
  let orders=scored.map((s,i)=>({...offers.find(o=>o.id===s.id),...s,best:i===0}));
  if(mode==="配送费最高")orders.sort((a,b)=>b.cents-a.cents);
  if(mode==="距离最短")orders.sort((a,b)=>a.extra-b.extra);
  if(mode==="最早送达")orders.sort((a,b)=>a.deadline-b.deadline);
  return orders;
}
function drawToolbar(){
  const opts=["智能推荐","配送费最高","距离最短","最早送达"];
  let body;
  if(tab==="board")body='<div class="sort">'+mode+icon("down",15)+'<select id="sort" aria-label="订单排序">'+opts.map(x=>'<option '+(mode===x?"selected":"")+'>'+x+'</option>').join("")+'</select></div>'+btn("simulate",icon("plus",17)+"模拟下单","yellow");
  if(tab==="trip")body='<b>当前配送 '+state.active.length+' / 3</b>'+btn("board",icon("plus",16)+"顺路接单","yellow");
  if(tab==="history")body='<b>已送 '+(state.stats?.done||0)+' 单</b><b>模拟收入 '+money(state.stats?.cents||0)+'</b>';
  html($("toolbar"),body);
  if($("sort"))$("sort").onchange=e=>{mode=e.target.value;chosen=null;redraw(true);};
}

function orderCard(o,focus){
  const now=clock(),board=tab==="board",done=tab==="history",finished=o.finish<=now;
  const title=done?(o.finish>o.deadline?"超时送达":"准时送达"):board?
      (o.best?"顺路推荐":o.custom?"自选单":o.expires-now<=24000?"即将过期":o.extra<600?"短途单":"校园单"):
      (finished?"结算中":o.pickup>now?"待取餐":"送餐中");
  const status=done?(o.finish>o.deadline?"red":"green"):board?"":"blue";
  const due=done?dateOf(o.finish).slice(5)+" "+fmtTime(o.finish):fmtTime(o.deadline)+" 前送达";
  const add=board&&state.me&&!state.active.length?dist(o.extra-o.distance):"";
  const tag=board&&o.best?icon("bolt",18):"";
  let buttons="";
  if(focus&&board){
    const full=state.active.length>=3;
    const caption=full?"已满 3 单":!state.me?"注册抢单":!state.me.accepting?"开始接单":"立即抢单";
    buttons='<div class="actions">'+btn("grab","<span>"+caption+"</span>","yellow grab",'data-id="'+o.id+'" '+(full?"disabled":""))+btn("skip","跳过","soft",'data-id="'+o.id+'"')+'</div>';
    if(state.active.length&&!full)buttons='<p class="extra">合单多骑 '+dist(o.extra)+'，约 '+mins(o.eta)+' 送达</p>'+buttons;
  }
  if(!board&&!done)buttons='<div class="extra">'+(o.finish>o.deadline?'<b class="red">可能超时</b>　':"")+'预计 '+stamp(o.finish).slice(11)+' 送达 · 5 倍速</div>';
  if(done&&focus)buttons=btn("receipt",icon("history",16)+"订单明细","receiptLink",'data-order-id="'+o.id+'"');
  return '<div class="row"><span class="tag '+status+'">'+tag+title+'</span><span class="due">'+due+'</span><strong class="fee"><span>¥</span>'+(o.cents/100).toFixed(2)+'</strong></div>'+
    '<div class="stop"><b>取</b><span class="place">'+label(o.src)+'</span><small>'+add+'</small></div>'+
    '<div class="stop"><b class="drop">送</b><span class="place">'+label(o.dst)+'</span><small>'+dist(o.distance)+'</small></div>'+buttons;
}
function cards(rows){
  const list=$("list");
  if(!rows.length){
    if(tab==="board"){
      html(list,'<div class="empty">'+icon("parcel",43)+'<b>新订单正在路上</b>'+(skipped.size?btn("unskip","查看跳过的订单","smallbtn yellow"):"")+'</div>');
      return;
    }
    html(list,'<div class="empty">'+icon(tab==="history"?"history":"parcel",43)+'<b>'+(tab==="history"?"还没有已完成的订单":"当前没有配送任务")+'</b>'+btn("board","去抢单大厅","smallbtn yellow")+'</div>');
    return;
  }
  if(list._value){list.innerHTML="";list._value="";}
  list.querySelector(".moreRows")?.remove();
  const items=new Map([...list.children].map(el=>[+el.dataset.order,el]));
  rows.forEach((o,i)=>{
    let item=items.get(o.id);
    items.delete(o.id);
    if(!item){
      item=document.createElement("article");item.dataset.order=o.id;item.tabIndex=0;
      item.onkeydown=e=>{if(e.target===item&&(e.key==="Enter"||e.key===" ")){e.preventDefault();item.click();}};
    }
    const focus=chosen===o.id;
    item.className="ticket"+(focus?" chosen":"");
    html(item,orderCard(o,focus));
    if(list.children[i]!==item)list.insertBefore(item,list.children[i]||null);
  });
  for(const el of items.values())el.remove();
  if(tab==="history"&&hasMore)list.insertAdjacentHTML("beforeend",btn("older","加载更早的订单","moreRows soft smallbtn"));
}


function redraw(refocus=false){
  const now=clock(), board=tab==="board",trip=tab==="trip";
  $("running").textContent=state.active.length||"";
  document.querySelectorAll("nav button").forEach(b=>{b.classList.toggle("active",b.dataset.tab===tab);b.setAttribute("aria-pressed",b.dataset.tab===tab);});
  drawToolbar();
  const rows=board?sortOffers(now):trip?[...state.active]:[...recent];
  let order=rows.find(o=>o.id===chosen);
  if(!order){order=rows[0];chosen=order?.id;}
  if(board&&order)rows.unshift(...rows.splice(rows.indexOf(order),1));
  cards(rows);
  if(refocus)$("list").scrollTop=0;
  let title="路线预览",plan=null;
  if(board&&order&&state.active.length<3){
    plan=state.me?run({op:"plan",id:chosen,now,rider:motion(),offers:[order]}):run({op:"route",from:order.src,to:order.dst});
  }
  else if(!board&&!trip&&order){plan=run({op:"route",from:order.src,to:order.dst});title="取送路线";}
  else if(state.active.length){plan=run({op:"where",now,rider:motion()});title="配送中";}
  if(activeView?.point!=null)title=pois[activeView.point].name;
  else if(activeView?.route){plan=activeView.route;title="站点路线";}
  if(activeView?.follow){
    const other=state.peers.find(r=>r.id===activeView.follow);
    if(other){
      plan=position(other,campus.nodes,now,true);
      title=other.name;
    }else{activeView=null;toast("这位骑手已离线");}
  }
  if(plan?.error)plan=null;
  const key=activeView?.follow ? "follow/"+activeView.follow+"/"+state.peers.find(r=>r.id===activeView.follow)?.t :
    [tab,chosen,activeView?.point,activeView?.route?.distance,plan?.stops.map(s=>s.poi).join(",")].join("/");
  currentPlan=plan;
  map.update(plan,people(now),key,refocus);
  if(activeView?.point!=null&&map.pin!==activeView.point){
    const p=pois[activeView.point];map.pin=activeView.point;map.center(p.x,p.y,1.75);
  }
  updateSummary(title,plan);
  lastRender=performance.now();
}
function updateSummary(title,plan){
  const point=activeView?.point!=null;
  $("summary").hidden=!plan&&!point;
  $("summary").classList.toggle("peerView",!!plan?.follow);
  if(plan?.follow){
    html($("summary"),icon("cycle",22)+'<bdi>'+esc(title)+'</bdi><span>'+(plan.distance?"剩余 "+dist(plan.distance):"空闲")+'</span>'+icon("close",17));
    $("summary").title="结束查看，返回我的路线";
    return;
  }
  $("summary").removeAttribute("title");
  if(point)html($("summary"),icon("pin",19)+esc(title)+'<span>模拟下单</span>');
  else if(plan)html($("summary"),icon("cycle",23)+title+'<span>'+dist(plan.distance)+'</span><span>约 '+mins(plan.eta)+'</span>');
}
function closePanels(){
  $("layers").hidden=true;$("results").hidden=true;
}
function backToRoute(refocus=true){
  if(activeView?.follow)drawer("");
  activeView=null;map.pin=null;closePanels();$("search").value="";redraw(refocus);
}

function switchTab(next){
  tab=next;chosen=null;
  document.body.classList.remove("collapse");backToRoute();
  if(tab==="history")loadHistory().catch(e=>notifyError(e.message));
}
function focusPoint(id){
  closePanels();$("search").value="";$("search").blur();
  if(id==null){if(activeView)backToRoute();return;}
  activeView={point:id};redraw();
}

function focusRider(i){
  closePanels();
  if(!i){if(state.active.length)switchTab("trip");else account();return;}
  const rider=map.people[i];
  if(rider?.id)guarded(()=>person(rider.id,"map"));
}
function searchList(){
  $("layers").hidden=true;
  const q=$("search").value.trim();
  const ids=q?run({op:"search",q}).ids:pois.map((p,i)=>i);
  $("results").innerHTML=ids.length?ids.map(id=>btn("point",'<span>'+label(id)+'</span><small>'+pois[id].kind+'</small>',"",'data-id="'+id+'"')).join(""):'<p class="muted">没有匹配的校园站点</p>';
  $("results").hidden=false;$("results").scrollTop=0;
}
function layers(){
  $("results").hidden=true;
  const list=["全部",...new Set(pois.map(p=>p.kind))];
  $("layers").innerHTML='<div class="filters">'+list.map(t=>btn("filter",t+" "+(t==="全部"?pois.length:pois.filter(p=>p.kind===t).length),map.filter===t?"on":"",'data-kind="'+t+'"')).join("")+'</div>'+
    btn("peers","其他骑手"+(map.showPeers?icon("check",18):""),"")+btn("campus","全校地图"+icon("fit",18),"")+btn("planner","站点路线"+icon("route",18),"");
  $("layers").hidden=false;
}

function previewAvatar(callback){
  const input=$("file");
  input.onchange=async()=>{
    let url;
    try{
      const file=input.files[0];if(!file)return;
      if(file.size>10*1024*1024 || !/^image\/(png|jpeg|webp)$/.test(file.type))throw Error();
      url=URL.createObjectURL(file);
      const image=new Image();image.src=url;await image.decode();
      const canvas=document.createElement("canvas");canvas.width=canvas.height=192;
      const s=Math.min(image.width,image.height);
      const c=canvas.getContext("2d");
      c.fillStyle="#fff";c.fillRect(0,0,192,192);
      c.drawImage(image,(image.width-s)/2,(image.height-s)/2,s,s,0,0,192,192);
      const output=canvas.toDataURL("image/jpeg",.88);
      if(modal.open&&input===$("file"))callback(output);
    }catch{notifyError("请选择 10 MB 以内的 PNG、JPEG 或 WebP 头像");}
    finally{if(url)URL.revokeObjectURL(url);}
  };
}
function edit(){
  const me=state.me;
  let face=Number(me?.photo||0)||0,custom=me?.photo?.length===32?me.photo:null;
  const selector='<label>出发站<select id="start">'+pois.map((p,i)=>'<option value="'+i+'" '+(i===preferredStart?"selected":"")+'>'+esc(p.name)+'</option>').join("")+'</select></label>';
  const consent='<label class="checkLine"><input type="checkbox" id="consent" required><span>同意保存骑手和订单记录。昵称、头像、注册时间、模拟路线与成绩公开，管理员可导出记录。请用化名，不采集 GPS，无真实交易。</span></label>';
  show(me?"编辑资料":"注册骑手",
    '<div id="faces" class="faces"></div><label>骑手昵称<input id="nickname" type="text" maxlength="12" required autocomplete="off" placeholder="给自己起个名字" value="'+esc(me?.name||"")+'"></label>'+
    (!me?selector:"")+'<label class="checkLine shareLog"><input type="checkbox" id="publicLog" '+(me?.shareLog?"checked":"")+'><span>在骑手榜公开我的已完成订单</span></label>'+
    (me?"":consent)+'<button class="primary" type="submit">'+(me?"保存资料":"加入八里台骑手站")+'</button>'+
    (me?btn("deleteCheck","注销骑手","link dangerLink"):btn("login","已有骑手码，直接登录","link centerLink")),async()=>{
      const input={name:$("nickname").value.trim(),photo:custom?(me?"keep":0):face,shareLog:$("publicLog").checked};
      if(!input.name)throw Error("请填写昵称");
      if(me)await api("edit",input);
      else {
        if(!$("consent").checked)throw Error("请先阅读并同意数据说明");
        preferredStart=+$("start").value;
        if(!pendingRegistration)pendingRegistration=keygen();
        await api("register",{...input,start:preferredStart,consent:true},pendingRegistration);
        setKey(pendingRegistration);pendingRegistration="";
      }
      let uploadError="";
      if(custom?.startsWith("data:")){
        try{
          const data=Uint8Array.from(atob(custom.split(",")[1]),ch=>ch.charCodeAt(0));
          await api("picture",new Blob([data],{type:"image/jpeg"}));
        }catch{uploadError="自定义头像未上传，请稍后在编辑资料中重试";}
      }
      if(!me){showKey(true,uploadError);chosen=null;}
      else {modal.close();toast(uploadError||"资料已更新");}
      await sync(true,true);
    },"registration");
  function drawFaces(){
    $("faces").innerHTML=[0,1,2,3,4].map(n=>'<button type="button" data-face="'+n+'" aria-pressed="'+(!custom&&face===n)+'" aria-label="头像 '+(n+1)+'" class="'+(!custom&&face===n?"on":"")+'">'+avatar(n)+'</button>').join("")+
      '<label class="camera '+(custom?"on":"")+'" title="上传头像" tabindex="0" role="button" aria-label="上传头像">'+(custom?avatar(custom):icon("camera",21))+'<input type="file" id="file" accept="image/png,image/jpeg,image/webp"></label>';
    $("faces").querySelectorAll("[data-face]").forEach(b=>b.onclick=()=>{face=+b.dataset.face;custom=null;drawFaces();});
    $("faces").querySelector("label").onkeydown=e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();$("file").click();}};
    previewAvatar(url=>{custom=url;drawFaces();});
  }
  drawFaces();
}
function showKey(welcome=false,warning="",recovered=false){
  show(recovered?"找回成功 · 新骑手码":welcome?"注册成功":"我的骑手码",
    '<div class="keyCard">'+icon("key",26)+'<code id="secret">'+displayKey(session.key)+'</code></div><p class="muted">换设备时凭此码登录。请单独保存，别把它发给同学。</p>'+
    (warning?'<p class="error">'+esc(warning)+'</p>':"")+
    btn("copyCode",icon("copy",18)+"复制骑手码","secondaryFull soft")+
    btn("close",welcome?"去抢单大厅":"完成","primary"),null,"backup");
}
function login(){
  show("骑手码登录",'<label>骑手码<input id="access" type="password" placeholder="粘贴你保存的骑手码" required autocomplete="off" autocapitalize="off" spellcheck="false"></label><button class="primary" type="submit">登录</button><div class="row bottom">'+btn("recover","忘记骑手码","link")+btn("edit","注册骑手","link")+'</div>',async()=>{
    const key=normal($("access").value);
    if(key.startsWith("nk")){recoveryForm(key);return;}
    if(!/^[0-9a-f]{32}$/.test(key))throw Error("骑手码应为 32 位，粘贴时可以保留短横线");
    await api("sync",{},key);
    setKey(key);modal.close();chosen=null;recent=[];skipped.clear();
    await sync(true,true);switchTab(state.active.length?"trip":"board");toast("欢迎回来，"+state.me.name);
  });
}
function recoveryForm(prefill=""){
  show("找回骑手账号",'<p class="muted">请联系项目管理员领取本人的一次性找回码，30 分钟内有效。原设备还在线时，可在骑手中心查看原码。</p>'+
    '<label>注册昵称<input id="recoverName" maxlength="24" required autocomplete="off" placeholder="输入你的骑手昵称"></label>'+
    '<label>一次性找回码<input id="recoverToken" type="password" required autocomplete="off" spellcheck="false" placeholder="粘贴 NK 开头的找回码"></label>'+
    '<button class="primary" type="submit">找回账号并更换骑手码</button>'+btn("login","返回登录","link centerLink"),async()=>{
    const name=$("recoverName").value.trim(),recovery=normal($("recoverToken").value);
    if(!/^nk[0-9a-f]{32}$/.test(recovery))throw Error("请粘贴完整的 NK 找回码");
    const newKey=keygen();
    try{await api("recover",{name,recovery},newKey);}
    catch(e){
      // 网络恰在数据库更新后断开时，先验证新码，避免要求再次消费找回码。
      if(e.status && e.status<500)throw e;
      try{await api("sync",{},newKey);}catch{throw e;}
    }
    const remembered=setKey(newKey);
    chosen=null;recent=[];skipped.clear();
    showKey(false,remembered?"原骑手码和找回码均已失效。":"此浏览器无法保存登录，请立即复制新骑手码。",true);
    await sync(true,true);switchTab(state.active.length?"trip":"board");
  },"recovery");
  $("recoverToken").value=prefill;
}
function account(){
  if(!state.me){edit();return;}
  const me=state.me,s=state.stats;
  show("骑手中心",'<div class="identity">'+avatar(me.photo)+'<div><bdi>'+esc(me.name)+'</bdi><small>'+dateOf(me.joined)+' 加入</small></div>'+btn("edit","编辑资料","smallbtn soft")+'</div>'+
    '<div class="metrics"><div><strong>'+s.today+'</strong>今日送达</div><div><strong>'+s.done+'</strong>累计送达</div><div><strong>'+money(s.cents)+'</strong>模拟收入</div></div>'+
    '<div class="data-row">接单状态'+btn("shift",me.accepting?"暂停接单":"开启接单","smallbtn yellow")+'</div>'+
    btn("myHistory",icon("history",20)+"我的订单","menuButton")+btn("key",icon("key",20)+"查看骑手码","menuButton")+
    btn("invite",icon("share",20)+"邀请同学","menuButton")+
    '<div class="row bottom">'+btn("rank",icon("trophy",18)+"骑手榜","link")+btn("logout","退出登录","link")+'</div>');
}
function leave(erase){
  show(erase?"注销骑手":"退出登录",
    '<p>'+(erase?"注销会永久删除这个账号、头像和本人接单记录，无法恢复。":"退出只移除本机登录状态，进行中的订单会继续配送。请先保存骑手码。")+'</p>'+
    (erase?'<label>输入你的昵称确认<input id="confirmName" autocomplete="off" required></label>':btn("key","查看骑手码","link"))+
    '<button type="submit" class="primary '+(erase?"redButton":"")+'">'+(erase?"永久注销":"确认退出")+'</button>',async()=>{
      if(erase){
        if($("confirmName").value.trim()!==state.me.name)throw Error("昵称不匹配");
        await api("removeAccount",{confirmId:state.me.id});
      }
      resetLocal();profile();redraw(true);await sync(true,true);
      toast(erase?"骑手账号已注销":"已退出登录");
    });
}
function invite(){
  // 只有邀请卡和当前站点指向同一地址时才展示，以免自建实例的用户扫回原站。
  const hasCard=siteURL==="https://symbolzhang-nankai-shansong.ms.show/";
  const isLocal=["localhost","127.0.0.1","[::1]"].includes(location.hostname);
  const card=hasCard?'<img class="inviteCard" id="qr" src="/live/invite-card.png" alt="南开闪送邀请卡，长按保存或扫码注册">':"";
  const save=hasCard?'<a download="南开闪送-同学邀请卡.png" href="/live/invite-card.png">'+icon("download",16)+' 保存邀请卡</a>':"";
  const share=navigator.share&&!isLocal?btn("nativeShare",icon("share",17)+"分享给同学","link"):"";
  const note=isLocal?'<p class="muted">本机预览仅在这台电脑可用。用另一个浏览器打开下方地址，即可模拟第二位骑手。</p>':"";
  show("邀请同学",card+note+(save||share?'<div class="inviteTools">'+save+share+'</div>':"")+
    btn("copyInvite",icon("copy",18)+"复制链接","primary")+'<p class="shareURL">'+esc(siteURL)+'</p>',null,"invite");
}
async function copy(button,value){
  const ok=await copyText(value);button.textContent=ok?"已复制":"请长按上方内容复制";
}

function rankingControls(){
  return '<div class="rankToggle">'+["today","all"].map(p=>btn("rankPeriod",p==="today"?"今日":"总榜",rankPeriod===p?"on":"",'data-period="'+p+'" aria-pressed="'+(rankPeriod===p)+'"')).join("")+'</div>';
}
const idAttr=id=>'data-rider="'+id+'"';
const shortName=r=>'<bdi>'+esc(r.name)+'</bdi>';
const presence=r=>r.busy?"配送中":r.online?"在线":"离线";
function podium(rows){
  const top=rows.filter(r=>r.place<=3);
  if(!top.length)return "";
  return '<div class="podium n'+top.length+'">'+top.map(r=>btn("rider",
    '<div class="medallion">'+(r.place===1?icon("crown",30):"")+avatar(r.photo)+'<strong>'+r.place+'</strong></div>'+
    shortName(r)+'<span><b>'+r.done+'</b> 单</span>',"champ place"+r.place,idAttr(r.id))).join("")+'</div>';
}
function rankRow(r){
  const mine=r.id===state.me?.id;
  return btn("rider",'<span class="number">'+String(r.place).padStart(2,"0")+'</span><span class="presence '+(r.online?"here":"")+'">'+avatar(r.photo)+'</span>'+
    '<span class="who">'+shortName(r)+(mine?"<em>我</em>":"")+'<small>'+dateOf(r.joined)+' 加入</small></span>'+
    '<span class="score"><strong>'+r.done+'</strong> 单<small>'+money(r.cents)+'</small></span>',"rankRow"+(mine?" mine":""),idAttr(r.id));
}
async function rank(period=rankPeriod,offset=rankOffset,quiet=false){
  const serial=formSerial;
  const data=await withManager("leaderboard",{period,offset,limit:30});
  if(serial!==formSerial || (quiet && (!modal.open||scene!=="ranking"||rankPeriod!==period||rankOffset!==offset)))return;
  rankPeriod=period;rankOffset=offset;
  let list='<div class="rankPageHead">'+rankingControls()+'<span>'+data.total+' 名骑手　'+data.delivered+' 单送达</span></div>';
  if(data.rows.length){
    list+=podium(data.rows);
    if(data.mine && !data.rows.some(r=>r.id===data.mine.id))
      list+='<div class="yourRow">'+rankRow(data.mine)+'</div>';
    list+='<div class="roster">'+data.rows.map(rankRow).join("")+'</div>';
  } else {
    list+='<div class="emptyRank">'+icon("trophy",54)+'<b>第一位骑手，等你上榜</b>'+
      btn(state.me?"board":"edit",state.me?"去接单":"注册骑手","yellow smallbtn")+'</div>';
  }
  if(offset||offset+data.rows.length<data.total)list+='<div class="pagination">'+(offset?btn("rankBack","上一页","soft smallbtn"):"")+
    (offset+data.rows.length<data.total?btn("rankNext","下一页","soft smallbtn"):"")+'</div>';
  list+='<div class="rankButtons">'+btn("invite",icon("share",16)+"邀请同学","link")+btn("manage",icon("lock",15)+"数据管理","link")+'</div>';
  if(quiet){
    const target=$("rankBody");if(target && target.dataset.render!==list){
      const scroll=modal.scrollTop;target.innerHTML=list;target.dataset.render=list;modal.scrollTop=scroll;
    }
  }else{
    show("骑手榜",'<div id="rankBody">'+list+'</div>',null,"ranking");
    $("rankBody").dataset.render=list;
  }
}
function dataRow(title,value){
  return '<div class="data-row"><span>'+title+'</span><strong>'+value+'</strong></div>';
}
function receipt(o){
  const now=clock(),done=o.finish<=now;
  const status=done?(o.finish<=o.deadline?"准时送达":"超时送达"):o.pickup<=now?"配送中":"待取餐";
  return '<details class="receipt"><summary><span><b>'+label(o.src)+'</b><small>送至 '+label(o.dst)+'</small></span>'+
    '<span class="right"><b>'+money(o.cents)+'</b><small>'+status+'</small></span>'+icon("down",16)+'</summary>'+
    '<div class="receiptBody">'+dataRow("订单编号","#"+o.id+" · "+(o.custom?"自选单":"自动单"))+
    dataRow("取送距离",dist(o.distance))+dataRow("下单",stamp(o.created))+dataRow("抢单",stamp(o.accepted))+
    dataRow(o.pickup<=now?"取餐":"预计取餐",stamp(o.pickup))+dataRow(done?"送达":"预计送达",stamp(o.finish))+
    dataRow("承诺时间",stamp(o.deadline))+btn("receiptRoute",icon("route",16)+"查看取送路线","link",'data-src="'+o.src+'" data-dst="'+o.dst+'"')+
    '</div></details>';
}
let detailId,detailFrom,detailOffset;
async function person(id,source="rank",offset=0){
  const serial=formSerial;
  const data=await withManager("history",{rider:id,includeActive:true,offset,limit:12});
  if(serial!==formSerial)return;
  const r=data.person;detailId=id;detailFrom=source;detailOffset=offset;
  show(r.id===state.me?.id?"我的订单":"骑手档案",
    '<div class="identity">'+avatar(r.photo)+'<div>'+shortName(r)+'<small>'+stamp(r.joined)+' 注册</small></div><em class="'+(r.online?"onlineFlag":"")+'">'+presence(r)+'</em></div>'+
    '<div class="metrics"><div><strong>'+r.today+'</strong>今日送达</div><div><strong>'+r.done+'</strong>累计送达</div><div><strong>'+money(r.cents)+'</strong>模拟收入</div></div>'+
    '<div class="recordSummary"><span>准时率 <b>'+(r.done?Math.round(r.punctual/r.done*100)+"%":"—")+'</b></span><span>取送里程 <b>'+dist(r.distance)+'</b></span></div>'+
    (r.online&&r.id!==state.me?.id?btn("follow",icon("locate",17)+(r.busy?"查看配送轨迹":"在地图上查看"),"trackRider",idAttr(r.id)):"")+
    (r.lastSeen&&session.manager?'<p class="muted">最近上线　'+stamp(r.lastSeen)+'</p>':"")+
    '<h3 class="miniTitle">订单记录</h3>'+
    (data.allowed?(data.rows.length?data.rows.map(receipt).join(""):'<p class="muted">暂无订单</p>'):'<p class="muted private">'+icon("lock",17)+' 这位骑手未公开订单明细</p>')+
    '<div class="pagination">'+(offset?btn("historyBack","上一页","smallbtn soft"):"")+(data.more?btn("historyNext","下一页","smallbtn soft"):"")+'</div>'+
    (source==="rank"?btn("rankReturn","返回骑手榜","secondaryFull soft"):source==="account"?btn("profile","骑手中心","secondaryFull soft"):
      btn("rank","查看骑手榜","secondaryFull soft")),null,"detail");
}
function manage(){
  if(!session.manager){
    show("数据管理",'<label>项目管理码<input required type="password" id="manager" autocomplete="off" placeholder="输入管理码" autocapitalize="off"></label><button class="primary" type="submit">查看项目数据</button>'+btn("rankReturn","返回骑手榜","link centerLink"),async()=>{
      const value=normal($("manager").value);
      await api("leaderboard",{limit:1},session.key,value);
      session.manager=value;manage();
    });
    return;
  }
  show("项目数据",'<p class="muted">在骑手榜点开任意骑手，可查看注册时间和订单明细。</p>'+
    btn("rank",icon("trophy",19)+"查看全部骑手","menuButton")+
    btn("ridersCSV",icon("download",19)+"导出骑手名册 CSV","menuButton")+
    btn("recoveryCSV",icon("key",19)+"导出含找回码的骑手名册","menuButton")+
    btn("ordersCSV",icon("download",19)+"导出接单记录 CSV","menuButton")+
    '<p class="muted" id="downloadLog" role="status"></p>'+btn("revoke","撤销未使用的找回码","link centerLink")+btn("lock","退出管理","secondaryFull soft"),null,"manager");
}
function recoveryExport(revoke=false){
  const msg=revoke?"之前发出的未使用找回码将全部失效，已登录账号不受影响。":
    "每人一个找回码，30 分钟内仅可用一次。新名单会使上次的找回码失效。请核实身份后单独发送，切勿转发整张表。";
  show(revoke?"撤销找回码":"含找回码的骑手名册",'<p class="muted">'+msg+'</p>'+
    '<label>再次输入项目管理码<input type="password" id="checkManager" required autocomplete="off" placeholder="确认管理员身份"></label>'+
    '<button class="primary" type="submit">'+(revoke?"确认撤销":"生成并导出 CSV")+'</button>'+btn("manage","返回数据管理","link centerLink"),async()=>{
      const proof=normal($("checkManager").value);
      if(!proof||proof!==session.manager)throw Error("管理码不正确");
      const count=revoke?(await api("revokeRecoveries",{confirm:true},session.key,proof)).count:await saveReport("recovery",pois,proof);
      manage();
      $("downloadLog").textContent=revoke?"已撤销 "+count+" 个找回码":"已导出 "+count+" 条，找回码 30 分钟内有效，请勿转发整表。";
    });
}
async function download(kind){
  const count=await saveReport(kind,pois);
  if($("downloadLog"))$("downloadLog").textContent="已生成 "+count+" 条记录，时间为北京时间";
}

function planner(delivery,point=null){
  if(delivery&&!state.me){edit();return;}
  const opts=(condition,selected)=>pois.map((p,i)=>condition(p)?'<option value="'+i+'" '+(selected===i?"selected":"")+'>'+label(i)+'</option>':"").join("");
  show(delivery?"模拟下单":"站点路线",'<label>'+(delivery?"取餐点":"起点")+'<select id="from">'+opts(p=>!delivery||merchant(p),point!=null&&merchant(pois[point])?point:pois.findIndex(p=>p.name==="一食堂"))+'</select></label>'+
    '<label>'+(delivery?"送达点":"终点")+'<select id="to">'+opts(p=>!delivery||!merchant(p),point!=null&&!merchant(pois[point])?point:pois.findIndex(p=>p.name==="主楼"))+'</select></label>'+
    '<div class="result" id="estimate"></div><div class="actions">'+btn(delivery?"random":"reverse",delivery?"随机生成":"交换起终点","soft smallbtn")+
    '<button class="yellow" type="submit">'+(delivery?"发布订单":"查看路线")+'</button></div>',()=>{
      const from=+$("from").value,to=+$("to").value;
      if(delivery)return publish({from,to});
      else{
        if(from===to){notifyError("起点和终点不能相同");return;}
        modal.close();activeView={route:run({op:"route",from,to})};redraw(true);
      }
    });
  $("from").onchange=$("to").onchange=estimate;estimate();
}
function estimate(){
  const result=run({op:"route",from:+$("from").value,to:+$("to").value});
  $("estimate").textContent="路网 "+dist(result.distance)+"　约 "+mins(result.eta)+" · 5 倍速";
  $("formError").textContent="";
}

async function publish(attrs){
  const res=await api("makeOrder",{...attrs,ref:keygen()});
  modal.close();chosen=res.id;tab="board";await sync(true,true);backToRoute();toast("新订单已发到共享大厅");
}
function randomPair(){
  const pair=run({op:"spawn",now:clock(),seed:crypto.getRandomValues(new Uint32Array(1))[0],count:1}).orders[0];
  $("from").value=pair.src;$("to").value=pair.dst;estimate();
}
function summary(){
  if(activeView?.follow){backToRoute();return;}
  if(activeView?.point!=null){planner(true,activeView.point);return;}
  if(!currentPlan)return;
  const now=clock(),plan=currentPlan;
  const stops=plan.stops.map(s=>'<div class="data-row"><span class="point"><b class="'+s.type+'">'+(s.type==="pickup"?"取":"送")+'</b>'+label(s.poi)+'</span><em>'+(s.id?stamp(now+s.eta*1000).slice(11):s.eta?mins(s.eta):"起点")+'</em></div>').join("");
  show(tab==="history"&&!activeView?"取送路线":"路线详情",stops+
    dataRow("路程",dist(plan.distance))+dataRow("模拟骑行 · 5 倍速",mins(plan.eta))+
    (plan.plans>1?dataRow("比较取送顺序",plan.plans+" 种"):"")+
    btn("return",activeView?"返回我的订单":"在地图上查看","primary"));
}
async function accept(id){
  if(!state.me){edit();return;}
  if(!state.me.accepting){
    await api("changeShift",{accepting:true});await sync(true);toast("已开启接单");return;
  }
  const first=!state.active.length;
  try{
    await api("accept",{id});
    if(first)map.trail=[position(motion(),campus.nodes,clock())];
    await sync(true);switchTab("trip");
    toast(first?"抢单成功，已出发":"合单成功，路线已更新");
  }catch(e){
    await sync(true);throw e;
  }
}
let lastDue=0;
function step(time){
  const now=clock();
  map.people=people(now);map.riderPositions();
  if(activeView?.follow){
    const other=state.peers.find(r=>r.id===activeView.follow);
    if(other){
      map.followRoute(position(other,campus.nodes,now,true));
      if(time-lastRender>500)updateSummary(other.name,map.plan);
    }
  }
  if(state.active.length){
    const {x,y}=map.people[0],last=map.trail.at(-1);
    if(!last||Math.hypot(x-last[0],y-last[1])>3)map.trail.push([x,y]);
    if(map.trail.length>1800)map.trail.shift();
    if(tab==="trip"&&!activeView){
      const plan=run({op:"where",now,rider:motion()});
      map.plan=currentPlan=plan;map.drawPath();
      if(time-lastRender>500)updateSummary("配送中",plan);
    }
    if(!syncing && time-lastDue>1300 && state.active.some(o=>o.finish<=now)){
      lastDue=time;sync().catch(()=>{});
    }
  }
  if(time-lastRender>(state.active.length?1150:2200))redraw();
}
function frame(time){
  if(!document.hidden && time-lastFrame>(reduced.matches?380:42)){
    lastFrame=time;
    if(state.active.length||activeView?.follow||state.peers.length||time-lastRender>2200)step(time);
  }
  requestAnimationFrame(frame);
}
function drawer(next){
  const b=document.body;
  b.classList.toggle("expand",next==="expand");
  b.classList.toggle("collapse",next==="collapse");
}

async function handle(el){
  const {action,id,kind,rider,period}=el.dataset;
  if(action!=="layers"&&action!=="peers")closePanels();
  switch(action){
    case "close":modal.close();break;
    case "profile":account();break;
    case "edit":edit();break;
    case "login":login();break;
    case "recover":recoveryForm();break;
    case "logout":leave(false);break;
    case "key":showKey();break;
    case "deleteCheck":leave(true);break;
    case "copyCode":return copy(el,displayKey(session.key));
    case "copyInvite":return copy(el,siteURL);
    case "nativeShare":try{await navigator.share({title:"南开闪送",text:"来八里台骑手站一起接单",url:siteURL});}catch(e){if(e.name!=="AbortError")await copy(el,siteURL);}break;
    case "invite":invite();break;
    case "shift":await api("changeShift",{accepting:!state.me.accepting});await sync(true);account();break;
    case "grab":return accept(+id);
    case "skip":skipped.add(+id);chosen=null;backToRoute();break;
    case "unskip":skipped.clear();backToRoute();break;
    case "board":modal.close();switchTab("board");break;
    case "simulate":planner(true);break;
    case "random":randomPair();break;
    case "older":return loadHistory(true);
    case "rank":return rank(rankPeriod,0);
    case "rankReturn":return rank();
    case "rankPeriod":return rank(period,0);
    case "rankNext":return rank(rankPeriod,rankOffset+30);
    case "rankBack":return rank(rankPeriod,Math.max(0,rankOffset-30));
    case "rider":return person(rider);
    case "follow":{
      await sync(true);
      if(!state.peers.some(r=>r.id===rider))throw Error("这位骑手暂时不在地图上");
      modal.close();map.pin=null;map.showPeers=true;activeView={follow:rider};
      if(matchMedia("(max-width:760px)").matches)drawer("collapse");
      redraw(true);break;
    }
    case "myHistory":return person(state.me.id,"account");
    case "historyBack":return person(detailId,detailFrom,Math.max(0,detailOffset-12));
    case "historyNext":return person(detailId,detailFrom,detailOffset+12);
    case "receipt":{
      const order=recent.find(o=>o.id===Number(el.dataset.orderId));if(!order)return;
      show("订单明细",receipt(order).replace("<details ","<details open "),null,"singleOrder");break;
    }
    case "receiptRoute":modal.close();activeView={route:run({op:"route",from:+el.dataset.src,to:+el.dataset.dst})};redraw(true);break;
    case "manage":manage();break;
    case "ridersCSV":return download("riders");
    case "recoveryCSV":return recoveryExport();
    case "revoke":return recoveryExport(true);
    case "ordersCSV":return download("orders");
    case "lock":session.manager="";return rank();
    case "planner":planner(false);break;
    case "reverse":{const v=$("from").value;$("from").value=$("to").value;$("to").value=v;estimate();break;}
    case "summary":summary();break;
    case "return":modal.close();backToRoute();break;
    case "point":focusPoint(+id);break;
    case "layers":if($("layers").hidden)layers();else closePanels();break;
    case "peers":map.showPeers=!map.showPeers;if(!map.showPeers&&activeView?.follow)backToRoute();map.paint();layers();break;
    case "filter":map.filter=map.filter===kind?"":kind;map.paint();break;
    case "plus":map.setZoom(map.zoom*1.4);break;
    case "minus":map.setZoom(map.zoom/1.4);break;
    case "campus":map.fit(null);map.auto=false;break;
    case "locate":{
      if(!state.me){edit();break;}
      const me=map.people[0];backToRoute(false);map.center(me.x,me.y,1.55);break;
    }
    case "drawer":drawer(document.body.classList.contains("collapse")?"":"collapse");break;
  }
}
function bind(){
  document.querySelectorAll("[data-icon]").forEach(el=>el.innerHTML=icon(el.dataset.icon));
  document.addEventListener("click",e=>{
    const b=e.target.closest("[data-action]");
    if(b){guarded(()=>handle(b),b);return;}
    const t=e.target.closest("[data-tab]");
    if(t){switchTab(t.dataset.tab);return;}
    const row=e.target.closest("article");
    if(row){chosen=+row.dataset.order;backToRoute();return;}
    if(!e.target.closest("#searchArea,#layers"))closePanels();
    if(e.target===modal){
      const rect=modal.getBoundingClientRect();
      if(e.clientX<rect.left||e.clientY<rect.top||e.clientX>rect.right||e.clientY>rect.bottom)modal.close();
    }
  });
  $("search").onfocus=$("search").oninput=searchList;
  $("search").onkeydown=e=>{
    if(e.key==="Enter")$("results").querySelector("button")?.click();
  };
  document.addEventListener("keydown",e=>{if(e.key==="Escape"&&!modal.open){closePanels();if(activeView)backToRoute();}});
  let y=0;
  $("grip").onpointerdown=e=>{y=e.clientY;$("grip").setPointerCapture(e.pointerId);};
  $("grip").onpointerup=e=>{
    if(Math.abs(e.clientY-y)>10){
      $("grip").onclick=event=>{event.stopPropagation();$("grip").onclick=null;};
      drawer(e.clientY<y?(document.body.classList.contains("collapse")?"":"expand"):(document.body.classList.contains("expand")?"":"collapse"));
    }
  };

  modal.addEventListener("close",()=>{scene="";formSerial++;modal.innerHTML="";});
  document.addEventListener("visibilitychange",()=>{if(!document.hidden)sync(true).catch(()=>{});});
  window.addEventListener("online",()=>sync(true).catch(()=>{}));
  window.addEventListener("pageshow",e=>{if(e.persisted)sync(true).catch(()=>{});});
  watchAccount();
  setInterval(()=>{
    if(document.hidden||syncing||processing)return;
    const delay=state.me?3800:7000;
    if(performance.now()-lastUpdate<delay&&connected)return;
    sync().catch(()=>{});
  },1000);
  setInterval(()=>{
    if(!document.hidden && modal.open&&scene==="ranking"&&!processing)
      rank(rankPeriod,rankOffset,true).catch(()=>{});
  },10000);
}
async function preparePortraits(){
  if(!window.createImageBitmap)return;
  const sample=document.createElement("span");
  sample.className="hero";document.body.append(sample);
  const url=getComputedStyle(sample).backgroundImage.slice(5,-2);sample.remove();
  const img=new Image();img.src=url;
  try{
    await img.decode();
    const bitmap=await createImageBitmap(img,{resizeWidth:288,resizeHeight:288,resizeQuality:"high"});
    const c=document.createElement("canvas");c.width=c.height=288;
    c.getContext("2d").drawImage(bitmap,0,0);bitmap.close();
    document.documentElement.style.setProperty("--portrait","url("+c.toDataURL()+")");
    document.body.classList.add("ready");
  }catch{ /* 不支持位图缩放的浏览器直接显示原始图集 */ }
}

async function main(){
  const [data,module]=await Promise.all([
    fetch("/live/campus.json").then(r=>r.json()),
    fetch("/live/engine.wasm").then(r=>r.arrayBuffer()).then(b=>WebAssembly.compile(b))]);
  campus=data;pois=data.pois;
  run=createEngine(module,campus);
  map=new CampusMap($("map"),campus,focusPoint,focusRider);
  preparePortraits();bind();
  await sync(true,true);
  $("loading").hidden=true;requestAnimationFrame(frame);
}
main().catch(e=>{
  $("loading").innerHTML='<div><b>暂时无法载入骑手站</b><p class="muted">'+esc(e.message)+'</p><button class="yellow smallbtn" id="retry">重新连接</button></div>';
  $("retry").onclick=()=>location.reload();
});
