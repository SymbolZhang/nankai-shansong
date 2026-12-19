"use strict";
const $=id=>document.getElementById(id);
const esc=s=>String(s).replace(/[&<>"']/g,ch=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[ch]));
const campus=JSON.parse($("data").textContent), pois=campus.pois;
const label=id=>esc(pois[id].name);
const merchant=p=>p.kind==="商家"||p.kind==="校门";
const fmtTime=t=>[Math.floor(t/3600)%24,Math.floor(t/60)%60].map(v=>String(v).padStart(2,"0")).join(":");
const mins=t=>Math.ceil(Math.max(0,t)/60)+" 分钟";
const dist=d=>d>=1000?(d/1000).toFixed(2)+" km":Math.round(Math.max(0,d))+" m";
const money=f=>"¥"+Number(f).toFixed(2);
function html(el,content){if(el._value!==content){el.innerHTML=content;el._value=content;}}
const btn=(act,text,cls="soft",extra="")=>'<button type="button" class="'+cls+'" data-action="'+act+'" '+extra+'>'+text+'</button>';
let alertTimer=0;
function toast(text){
  $("toast").textContent=text;$("toast").classList.add("show");clearTimeout(alertTimer);
  alertTimer=setTimeout(()=>$("toast").classList.remove("show"),2550);
}
const storageKey="nankai.delivery.v1."+campus.date;
function read(){
  try {return JSON.parse(localStorage.getItem(storageKey))||{};} catch {return {};}
}
let mem=read(), run, state, map, tab="board", mode="智能推荐", chosen, currentPlan, lastTime, speed=5;
let paused=matchMedia("(prefers-reduced-motion: reduce)").matches, lastDraw=-1, activeView=null;
let user=mem.user||null, pictures=mem.pictures||{}, events=mem.events||[], seed=mem.seed||16;
const modal=$("modal");
const me=()=>state.riders[0];
const avatarNumber=i=>(i+(user?.face||0))%5;
const pic=i=>pictures[i]??avatarNumber(i);
let storageWarn=false;
function save(){
  try{localStorage.setItem(storageKey,JSON.stringify({user,pictures,events,seed}));}
  catch{if(!storageWarn)toast("浏览器存储不可用，本次进度仅在当前页面保留");storageWarn=true;}
}
// 只存用户操作和相邻操作之间的模拟时长；刷新时由同一 C++ 引擎恢复。
function record(req){
  const last=events.at(-1);
  if(req.op==="tick"&&last?.op==="tick"&&last.dt+req.dt<3500) last.dt+=req.dt;
  else events.push({...req});
}
function act(req){
  const result=run(req);
  if(result.error){notifyError(result.error);return false;}
  state=result;record(req);save();return true;
}
function notifyError(text){
  if(modal.open&&$("formError"))$("formError").textContent=text;
  else toast(text);
}
function newWorld(){
  const {nodes,edges}=campus;
  const start=pois.findIndex(p=>p.name.includes("新图书馆"));
  const result=run({op:"init",campus:{nodes,edges,pois},seed,start:start<0?0:start});
  if(result.error)throw Error(result.error);
  return result;
}
function restore(){
  state=newWorld();
  for(const op of events){
    if(!["tick","skip","accept","generate","online"].includes(op.op)||run({...op,silent:true}).error){
      events=[];state=newWorld();toast("历史进度与数据不匹配，已从午间重新开始");return;
    }
  }
  state=run({op:"state"});
}
function profile(){
  html($("profile"),avatar(pic(0))+"<b>"+esc(user?.name||"注册骑手")+"</b>"+icon("arrow",16));
  $("profile").setAttribute("aria-label",user?"骑手中心 "+user.name:"注册骑手");
}
function controls(){
  html($("pause"),icon(paused?"play":"pause"));
  $("pause").title=paused?"继续模拟":"暂停模拟";
  $("pause").setAttribute("aria-label",$("pause").title);
  $("speed").textContent=speed+"×";
}
function sortOffers(){
  const orders=[...state.offers];
  if(mode==="配送费最高")orders.sort((a,b)=>b.fee-a.fee);
  if(mode==="距离最短")orders.sort((a,b)=>a.extra-b.extra);
  if(mode==="最早送达")orders.sort((a,b)=>a.deadline-b.deadline);
  return orders;
}
function drawToolbar(){
  const opts=["智能推荐","配送费最高","距离最短","最早送达"];
  let body;
  if(tab==="board")body='<div class="sort">'+mode+icon("down",15)+'<select id="sort" aria-label="订单排序">'+opts.map(x=>'<option '+(mode===x?"selected":"")+'>'+x+'</option>').join("")+'</select></div>'+btn("simulate",icon("plus",17)+"模拟下单","yellow");
  if(tab==="trip")body='<b>当前配送 '+me().orders.length+' / 3</b>'+btn("board",icon("plus",16)+"顺路接单","yellow");
  if(tab==="history")body='<b>已送 '+me().count+' 单</b><b>累计收入 '+money(me().income)+'</b>';
  html($("toolbar"),body);
  if($("sort"))$("sort").onchange=e=>{mode=e.target.value;chosen=null;redraw(true);};
}
function orderCard(o,focus){
  const board=tab==="board",done=tab==="history";
  const first=o.id===state.offers[0]?.id;
  let title=done?(o.finished>o.deadline?"超时送达":"准时送达"):board?
      (first?"顺路推荐":o.expires-state.now<=45?"即将过期":o.extra<600?"短途单":"校园单"):(o.status==="pickup"?"待取餐":"送餐中");
  const status=done?(o.finished>o.deadline?"red":"green"):board?"":"blue";
  const due=done?fmtTime(o.finished)+" 送达":fmtTime(o.deadline)+" 前送达";
  const add=board&&!me().orders.length?dist(o.extra-o.distance):"";
  const tag=board&&first?icon("bolt",18):"";
  let buttons="";
  if(focus&&board){
    const full=me().orders.length>=3;
    buttons='<div class="actions">'+btn("grab","<span>"+(full?"已满 3 单":!state.online?"开始接单":"立即抢单")+"</span>","yellow grab",'data-id="'+o.id+'" '+(full?"disabled":""))+btn("skip","跳过","soft",'data-id="'+o.id+'"')+'</div>';
    if(me().orders.length&&!full)buttons='<p class="extra">合单多骑 '+dist(o.extra)+'，本单约 '+mins(o.eta)+' 送达</p>'+buttons;
  }
  if(!board&&!done)buttons='<div class="extra">'+(state.now+o.eta>o.deadline?'<b class="red">可能超时</b>　':"")+'预计 '+fmtTime(state.now+o.eta)+' 送达</div>';
  return '<div class="row"><span class="tag '+status+'">'+tag+title+'</span><span class="due">'+due+'</span><strong class="fee"><span>¥</span>'+o.fee.toFixed(2)+'</strong></div>'+
    '<div class="stop"><b>取</b><span class="place">'+label(o.from)+'</span><small>'+add+'</small></div>'+
    '<div class="stop"><b class="drop">送</b><span class="place">'+label(o.to)+'</span><small>'+dist(o.distance)+'</small></div>'+buttons;
}
function cards(rows){
  const list=$("list");
  if(!rows.length){
    html(list,'<div class="empty">'+icon(tab==="history"?"history":"parcel",43)+'<b>'+(tab==="history"?"还没有已完成的订单":"当前没有配送任务")+'</b>'+btn("board","去抢单大厅","smallbtn yellow")+'</div>');
    return;
  }
  if(list._value){list.innerHTML="";list._value="";}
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
}
function people(){return state.riders.map((r,i)=>({x:r.x,y:r.y,pic:pic(i)}));}
function redraw(refocus=false){
  const my=me(), board=tab==="board",trip=tab==="trip";
  $("time").textContent=fmtTime(state.now);
  $("running").textContent=my.orders.length||"";
  document.querySelectorAll("nav button").forEach(b=>{b.classList.toggle("active",b.dataset.tab===tab);b.setAttribute("aria-pressed",b.dataset.tab===tab);});
  drawToolbar();
  const rows=board?sortOffers():trip?[...my.orders]:[...state.history];
  let order=rows.find(o=>o.id===chosen);
  if(!order){order=rows[0];chosen=order?.id;}
  // 选中订单固定在最上方，避免新单把手指下的抢单按钮挤走。
  if(board&&order)rows.unshift(...rows.splice(rows.indexOf(order),1));
  cards(rows);
  if(refocus)$("list").scrollTop=0;
  let title="路线预览",plan=null;
  if(board&&order&&my.orders.length<3)plan=run({op:"preview",id:chosen});
  else if(!board&&!trip&&order){plan=run({op:"route",from:order.from,to:order.to});title="取送路线";}
  else if(my.orders.length){plan=my;title="配送中";}
  if(activeView?.point!=null){title=pois[activeView.point].name;}
  else if(activeView?.rider!=null){plan=state.riders[activeView.rider];title="骑手 "+activeView.rider;}
  else if(activeView?.route){plan=activeView.route;title="站点路线";}
  if(plan?.error)plan=null;
  const key=[tab,chosen,activeView?.point,activeView?.rider,activeView?.route?.distance,plan?.stops.map(s=>s.poi).join(",")].join("/");
  currentPlan=plan;
  map.update(plan,people(),key,refocus);
  if(activeView?.point!=null&&map.pin!==activeView.point){
    const p=pois[activeView.point];map.pin=activeView.point;map.center(p.x,p.y,1.75);
  }
  const point=activeView?.point!=null, other=activeView?.rider!=null;
  $("summary").hidden=!plan&&!point;
  if(point)html($("summary"),icon("pin",19)+esc(title)+'<span>模拟下单</span>'+icon("arrow",15));
  else if(plan)html($("summary"),icon("cycle",24)+title+'<span>'+dist(plan.distance)+'</span><span>'+(other&&!plan.stops.length?"空闲":"预计 "+mins(plan.eta))+'</span>'+icon("arrow",15));
}
function closePanels(){
  $("layers").hidden=true;$("results").hidden=true;
}
function backToRoute(refocus=true){
  activeView=null;map.pin=null;closePanels();$("search").value="";redraw(refocus);
}
function switchTab(next){
  tab=next;chosen=null;
  document.body.classList.remove("collapse");backToRoute();
}
function focusPoint(id){
  closePanels();$("search").value="";$("search").blur();
  if(id==null){if(activeView)backToRoute();return;}
  activeView={point:id};redraw();
}
function focusRider(i){
  closePanels();
  if(!i){if(me().orders.length)switchTab("trip");else account();return;}
  activeView={rider:i};redraw(true);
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
    btn("bots","其他骑手"+(map.showBots?icon("check",18):""),"")+btn("campus","全校地图"+icon("fit",18),"")+btn("planner","站点路线"+icon("route",18),"");
  $("layers").hidden=false;
}
function show(title,body,submit){
  closePanels();
  modal.innerHTML='<div class="row top"><h2 id="dialogTitle">'+title+'</h2>'+btn("close",icon("close",18),"close",'aria-label="关闭"')+'</div><form id="dialogForm">'+body+'<p id="formError" class="error" role="alert"></p></form>';
  modal.setAttribute("aria-labelledby","dialogTitle");
  $("dialogForm").onsubmit=e=>{e.preventDefault();submit?.();};
  if(!modal.open)modal.showModal();
}
function upload(callback){
  const input=$("file");
  input.onchange=async()=>{
    try{
      const file=input.files[0];if(!file)return;
      if(file.size>10*1024*1024)throw Error();
      const image=await createImageBitmap(file);
      const canvas=document.createElement("canvas");canvas.width=canvas.height=192;
      const s=Math.min(image.width,image.height);
      canvas.getContext("2d").drawImage(image,(image.width-s)/2,(image.height-s)/2,s,s,0,0,192,192);
      const url=canvas.toDataURL("image/png");image.close();
      if(modal.open&&input===$("file"))callback(url);
    }catch{notifyError("请选择 10 MB 以内的 PNG、JPEG 或 WebP 头像");}
  };
}
function edit(rider=0,pending=null){
  let face=avatarNumber(rider),custom=pictures[rider];
  const signup=!user&&!rider;
  const title=rider?"骑手 "+rider+" 的头像":signup?"注册骑手":"编辑骑手";
  show(title,(rider?"":'<label>骑手昵称<input id="nickname" maxlength="12" placeholder="输入 1–12 个字" autocomplete="off" required value="'+esc(user?.name||"")+'"></label>')+
    '<label>选择头像</label><div class="faces" id="faces"></div><p class="muted">可上传自己的图片，资料仅保存在本机。</p>'+
    '<button type="submit" class="primary">'+(signup?(pending?"注册并抢单":"注册并开工"):"保存")+'</button>',()=>{
    if(!rider){
      const name=$("nickname").value.trim();
      if(!name){notifyError("输入昵称后即可接单");return;}
      user={name,face};
    }
    if(custom)pictures[rider]=custom;
    else if(rider)pictures[rider]=face;
    else delete pictures[rider];
    modal.close();save();profile();redraw();
    if(pending)accept(pending);
    else toast(signup?"注册成功，可以抢单了":"已保存");
  });
  if(typeof custom==="number"){face=custom;custom=null;}
  function drawFaces(){
    $("faces").innerHTML=[0,1,2,3,4].map((n)=>'<button type="button" data-face="'+n+'" aria-label="头像 '+(n+1)+'" class="'+(!custom&&face===n?"on":"")+'">'+avatar(n)+'</button>').join("")+
      '<label class="camera '+(custom?"on":"")+'" title="上传头像" tabindex="0" role="button" aria-label="上传头像">'+(custom?avatar(custom):icon("camera",21))+'<input type="file" id="file" accept="image/png,image/jpeg,image/webp"></label>';
    $("faces").querySelectorAll("[data-face]").forEach(b=>b.onclick=()=>{face=+b.dataset.face;custom=null;drawFaces();});
    $("faces").querySelector("label").onkeydown=e=>{if(e.key==="Enter"||e.key===" "){e.preventDefault();$("file").click();}};
    upload(url=>{custom=url;drawFaces();});
  }
  drawFaces();
}
function account(){
  if(!user){edit();return;}
  show("骑手中心",'<div class="data-row"><span class="point">'+avatar(pic(0))+'<bdi>'+esc(user.name)+'</bdi></span>'+btn("edit","编辑资料","smallbtn soft")+'</div>'+
    '<div class="data-row">已送 '+me().count+' 单<strong class="amount">'+money(me().income)+'</strong></div>'+
    '<div class="data-row">接单状态'+btn("online",state.online?"暂停接单":"开启接单","smallbtn yellow")+'</div>'+
    '<div class="data-row">其他骑手<div class="row">'+[1,2,3,4].map(i=>btn("face",avatar(pic(i)),"",'data-id="'+i+'" aria-label="设置骑手 '+i+' 的头像"')).join("")+'</div></div>'+
    '<div class="row bottom">'+btn("planner","站点路线","link")+btn("reset","重新模拟","link")+'</div>');
}
function planner(delivery,point=null){
  const opts=(condition,selected)=>pois.map((p,i)=>condition(p)?'<option value="'+i+'" '+(selected===i?"selected":"")+'>'+label(i)+'</option>':"").join("");
  show(delivery?"模拟下单":"站点路线",'<label>'+(delivery?"取餐点":"起点")+'<select id="from">'+opts(p=>!delivery||merchant(p),point!=null&&merchant(pois[point])?point:pois.findIndex(p=>p.name==="一食堂"))+'</select></label>'+
    '<label>'+(delivery?"送达点":"终点")+'<select id="to">'+opts(p=>!delivery||!merchant(p),point!=null&&!merchant(pois[point])?point:pois.findIndex(p=>p.name==="主楼"))+'</select></label>'+
    '<div class="result" id="estimate"></div><div class="actions">'+btn(delivery?"random":"reverse",delivery?"随机生成":"交换起终点","soft smallbtn")+
    '<button class="yellow" type="submit">'+(delivery?"发布订单":"查看路线")+'</button></div>',()=>{
      const from=+$("from").value,to=+$("to").value;
      if(delivery)publish({from,to});
      else{
        if(from===to){notifyError("起点和终点不能相同");return;}
        modal.close();activeView={route:run({op:"route",from,to})};redraw(true);
      }
    });
  $("from").onchange=$("to").onchange=estimate;estimate();
}
function estimate(){
  const result=run({op:"route",from:+$("from").value,to:+$("to").value});
  $("estimate").textContent="路网 "+dist(result.distance)+"　约 "+mins(result.eta);
  $("formError").textContent="";
}
function publish(attrs){
  if(!act({op:"generate",...attrs}))return;
  modal.close();chosen=state.id;tab="board";backToRoute();toast("新订单已加入抢单大厅");
}
function summary(){
  if(activeView?.point!=null){planner(true,activeView.point);return;}
  const i=activeView?.rider;
  if(!currentPlan)return;
  const plan=currentPlan;
  const stops=plan.stops.map(s=>'<div class="data-row"><span class="point"><b class="'+s.type+'">'+(s.type==="pickup"?"取":"送")+'</b>'+label(s.poi)+'</span><em>'+(s.id?fmtTime(state.now+s.eta):s.eta?mins(s.eta):"起点")+'</em></div>').join("");
  show(i?"骑手 "+i:tab==="history"&&!activeView?"取送路线":"路线详情",stops+
    '<div class="data-row">路程<strong>'+dist(plan.distance)+'</strong></div><div class="data-row">骑行用时<strong>'+mins(plan.eta)+'</strong></div>'+
    (plan.plans>1?'<div class="data-row">比较取送顺序<strong>'+plan.plans+' 种</strong></div>':"")+
    (i?btn("face","设置头像","link",'data-id="'+i+'"'):"")+
    btn("return",activeView?"返回我的订单":"在地图上查看","primary"));
}
function accept(id){
  if(!user){edit(0,id);return;}
  if(!state.online){act({op:"online",value:true});redraw();toast("已开启接单");return;}
  const first=!me().orders.length;
  if(act({op:"accept",id})){
    if(first)map.trail=[[me().x,me().y]];
    controls();switchTab("trip");
    toast(paused?"接单成功，点播放继续配送":first?"抢单成功，已出发":"合单成功，路线已更新");
  }else redraw();
}
function step(dt){
  const old=me(),req={op:"tick",dt};
  state=run(req);record(req);
  const r=me();
  if(old.orders.length){
    const last=map.trail.at(-1);
    if(!last||Math.hypot(r.x-last[0],r.y-last[1])>3)map.trail.push([r.x,r.y]);
    if(map.trail.length>2000)map.trail.shift();
  }
  if(r.count>old.count){
    toast("已送达　+"+money(r.income-old.income));
    if(!r.orders.length&&tab==="trip"&&!activeView){tab="history";chosen=null;}
    save();redraw(true);
  }else if(old.stops.length>r.stops.length){
    toast("已取餐，前往下一站");redraw();
  }else if(lastDraw<0||state.now-lastDraw>=Math.max(1,speed*.35)){
    lastDraw=state.now;redraw();
  }else{
    map.people=people();map.riderPositions();
    if(tab==="trip"&&!activeView){map.plan=r;map.drawPath();}
  }
}
function frame(time){
  if(!lastTime)lastTime=time;
  const elapsed=time-lastTime;
  if(paused||modal.open||document.hidden){lastTime=time;}
  else if(elapsed>=32){
    step(Math.min(200,Math.round(elapsed))*speed/1000);
    lastTime=time;
  }
  requestAnimationFrame(frame);
}
function drawer(next){
  const b=document.body;
  b.classList.toggle("expand",next==="expand");
  b.classList.toggle("collapse",next==="collapse");
}
function handle(el){
  const {action,id,kind}=el.dataset;
  if(action!=="layers"&&action!=="bots")closePanels();
  switch(action){
    case "close":modal.close();break;
    case "pause":paused=!paused;controls();save();break;
    case "speed":speed=({1:5,5:10,10:20,20:1})[speed];controls();break;
    case "profile":account();break;
    case "edit":edit();break;
    case "face":edit(+id);break;
    case "online":act({op:"online",value:!state.online});account();redraw();break;
    case "reset":show("重新模拟","<p>将清空本轮订单和收入，保留昵称与头像。</p>"+btn("restart","开始新一轮","primary"));break;
    case "restart":events=[];seed=(Date.now()%10000000)+1;state=newWorld();modal.close();map.trail=[];save();lastDraw=-1;switchTab("board");break;
    case "grab":accept(+id);break;
    case "skip":if(act({op:"skip",id:+id})){chosen=null;backToRoute();}break;
    case "board":switchTab("board");break;
    case "simulate":planner(true);break;
    case "random":publish({});break;
    case "planner":planner(false);break;
    case "reverse":{const v=$("from").value;$("from").value=$("to").value;$("to").value=v;estimate();break;}
    case "summary":summary();break;
    case "return":modal.close();backToRoute();break;
    case "point":focusPoint(+id);break;
    case "layers":if($("layers").hidden)layers();else closePanels();break;
    case "bots":map.showBots=!map.showBots;map.paint();layers();break;
    case "filter":map.filter=map.filter===kind?"":kind;map.paint();break;
    case "plus":map.setZoom(map.zoom*1.4);break;
    case "minus":map.setZoom(map.zoom/1.4);break;
    case "campus":map.fit(null);map.auto=false;break;
    case "locate":backToRoute(false);map.center(me().x,me().y,1.55);break;
    case "drawer":drawer(document.body.classList.contains("collapse")?"":"collapse");break;
  }
}
function bind(){
  document.querySelectorAll("[data-icon]").forEach(el=>el.innerHTML=icon(el.dataset.icon));
  document.addEventListener("click",e=>{
    const b=e.target.closest("[data-action]");
    if(b){handle(b);return;}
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
  window.addEventListener("pagehide",save);
  document.addEventListener("visibilitychange",()=>{lastTime=null;if(document.hidden)save();});
  setInterval(save,4000);
}
// 为小尺寸圆形图钉预采样，避免显卡在动态缩放整张图集时出现锯齿。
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
  const bytes=Uint8Array.from(atob($("binary").textContent),ch=>ch.charCodeAt(0));
  run=await window.loadEngine(bytes);
  restore();await preparePortraits();
  map=new CampusMap($("map"),campus,focusPoint,focusRider);
  if(me().orders.length)tab="trip";
  bind();profile();controls();redraw(true);$("loading").hidden=true;
  requestAnimationFrame(frame);
}
main().catch(e=>{$("loading").textContent="启动失败，请用新版 Edge 或 Chrome 打开。"+e.message;console.error(e);});
