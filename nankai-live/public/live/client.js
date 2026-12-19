// 长期凭证只放在本机和请求头。找回码仅在单独确认的限时名册中出现。
const slot="nankai.rider.v2";
function readKey(){try {return localStorage.getItem(slot)||"";} catch{return "";}}
export const session={key:readKey(), manager:""};
export function setKey(key){
  session.key=key;
  try {
    if(key)localStorage.setItem(slot,key);
    else localStorage.removeItem(slot);
    return readKey()===key;
  } catch{return false;}
}
export const keygen=()=>Array.from(crypto.getRandomValues(new Uint8Array(16)),
  x=>x.toString(16).padStart(2,"0")).join("");
export const normal=value=>value.toLowerCase().replace(/[\s-]+/g,"");
export const displayKey=key=>(key.match(/.{1,4}/g)||[]).join("-");
export function watchAccount(){
  window.addEventListener("storage",e=>{if(e.key===slot && e.newValue!==session.key)location.reload();});
}
export async function api(path,body={},key=session.key,manager=""){
  const form=body instanceof Blob;
  const headers={"Content-Type":form?"image/jpeg":"application/json"};
  if(key)headers["X-Rider-Key"]=key;
  if(manager)headers["X-Project-Key"]=manager;
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),14000);
  try {
    const response=await fetch("/api/"+path,{method:"POST",cache:"no-store",headers,signal:controller.signal,
      body:form?body:JSON.stringify(body)});
    const data=await response.json();
    if(!response.ok||data.error){
      const err=Error(data.error||"暂时无法连接骑手站");
      err.status=response.status;
      throw err;
    }
    return data;
  } catch(error){
    if(error.status)throw error;
    throw Error("暂时无法连接骑手站，请检查网络");
  } finally {clearTimeout(timer);}
}
export async function copyText(text){
  try {await navigator.clipboard.writeText(text);return true;}catch{
    const box=document.createElement("textarea");
    box.value=text;box.style.cssText="position:absolute;opacity:0;left:0;bottom:0";
    (document.querySelector("dialog[open]")||document.body).append(box);
    box.select();box.setSelectionRange(0,text.length);
    try{return document.execCommand("copy");}catch{return false;}finally{box.remove();}
  }
}
const china=t=>new Date(t+28800000).toISOString();
export const fmtTime=t=>china(t).slice(11,16);
export const stamp=t=>china(t).slice(0,19).replace("T"," ");
export const dateOf=t=>china(t).slice(0,10).replaceAll("-",".");
export const mins=t=>{
  const seconds=Math.max(0,Math.ceil(t));
  if(seconds<60)return seconds+" 秒";
  return Math.floor(seconds/60)+" 分"+(seconds%60?seconds%60+" 秒":"");
};
export const money=cents=>"¥"+(cents/100).toFixed(2);
export const dist=d=>d>=1000?(d/1000).toFixed(2)+" km":Math.round(Math.max(0,d))+" m";

// 只插值已被服务器确认的路径。客户端时钟变化不能改变订单状态或排名。
export function position(m,nodes,now,trace=false) {
  let [x,y]=nodes[m.at];
  let budget=(m.offset||0)+Math.max(0,now-(m.t||now))*.02;
  const path=m.path||[];
  let index=0;
  for(const node of path){
    const [a,b]=nodes[node];
    const len=Math.hypot(a-x,b-y);
    if(budget<len){
      x+=(a-x)*budget/len;y+=(b-y)*budget/len;
      break;
    }
    x=a;y=b;budget-=len;index++;
  }
  if(!trace)return [x,y];
  const route=[[x,y],...path.slice(index).map(i=>nodes[i])];
  const trail=path.length>index?[nodes[m.at],...path.slice(0,index).map(i=>nodes[i]),[x,y]]:[];
  let distance=0;
  for(let i=1;i<route.length;i++)
    distance+=Math.hypot(route[i][0]-route[i-1][0],route[i][1]-route[i-1][1]);
  return {route,trail,distance,eta:distance/20,stops:[],follow:m.id};
}

export async function saveReport(kind,pois,confirmation="") {
  const recovery=kind==="recovery",people=kind==="riders"||recovery;
  if(recovery&&(!confirmation||confirmation!==session.manager))throw Error("请重新验证管理码");
  const lines=[people?["骑手ID","昵称","注册时间","最近上线","已送单量","准时单量","配送中","模拟配送费(元)","公开历史"]:
    ["订单号","骑手ID","昵称","来源","取餐点","送达点","取送距离(米)","配送费(元)","下单时间","接单时间","取餐时间","送达时间","承诺时间","状态"]];
  if(recovery)lines[0].push("一次性骑手找回码","失效时间（北京时间）");
  let cursor=0,cutoff;
  while(true){
    const res=await api("exportRows",{kind,cursor,cutoff,confirm:recovery},session.key,recovery?confirmation:session.manager);
    cutoff=res.cutoff;
    for(const row of res.rows){
      const o=row;
      lines.push(people?[o.id,o.name,stamp(o.joined),stamp(o.seen),o.done,o.punctual,o.busy,(o.cents/100).toFixed(2),o.share_log?"是":"否"]:
        [o.id,o.rider,o.name,o.custom?"自选":"自动",pois[o.src].name,pois[o.dst].name,o.distance,(o.cents/100).toFixed(2),
          stamp(o.created),stamp(o.accepted),o.pickup<=cutoff?stamp(o.pickup):"",o.finish<=cutoff?stamp(o.finish):"",
          stamp(o.deadline),o.finish<=cutoff?(o.finish<=o.deadline?"准时送达":"超时送达"):(o.pickup<=cutoff?"配送中":"待取餐")]);
      if(recovery)lines.at(-1).push(row.recovery,stamp(row.until));
      cursor=people?row.seq:row.id;
    }
    if(!res.more)break;
  }
  const cell=value=>{
    let s=String(value);
    if(/^[\s=+@-]/.test(s)||/^\d{16,}$/.test(s))s="'"+s;
    return '"'+s.replaceAll('"','""')+'"';
  };
  const blob=new Blob(["\ufeff",lines.map(row=>row.map(cell).join(",")).join("\r\n")],{type:"text/csv;charset=utf-8"});
  const link=document.createElement("a");
  link.href=URL.createObjectURL(blob);
  link.download="南开闪送-"+(recovery?"骑手名册-含限时找回码-请勿转发":people?"骑手名册":"订单记录")+"-"+dateOf(cutoff)+".csv";
  (document.querySelector("dialog[open]")||document.body).append(link);
  link.click();link.remove();
  setTimeout(()=>URL.revokeObjectURL(link.href),60000);
  return lines.length-1;
}
