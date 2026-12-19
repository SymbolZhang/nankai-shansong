import {AppError, ensure, jsonBody, verifyManager, getRider} from "./common.mjs";
import {register, edit, picture, portrait, changeShift, removeAccount} from "./accounts.mjs";
import {sync, accept, makeOrder} from "./orders.mjs";
import {leaderboard, history, exportRows} from "./reports.mjs";
import {recover, revokeRecoveries} from "./recovery.mjs";

const actions=Object.freeze({register,sync,accept,makeOrder,leaderboard,history,exportRows,edit,picture,changeShift,removeAccount,recover,revokeRecoveries});
const guests = new Set(["sync","register","history","leaderboard","exportRows","recover","revokeRecoveries"]);
const reports = new Set(["leaderboard","history","exportRows","revokeRecoveries"]);
const respond = (data,status=200) => Response.json(data,{status, headers:{
  "Cache-Control":"private, no-store, max-age=0", "X-Content-Type-Options":"nosniff",
  "Cross-Origin-Resource-Policy":"same-origin", "Referrer-Policy":"no-referrer"
}});

export async function handleAPI(request,env,run,graph,clock=Date.now) {
  try {
    const path=new URL(request.url).pathname.slice(5);
    if (request.method==="GET" && path.startsWith("portrait/")) return await portrait(path.slice(9),env);
    ensure(request.method==="POST","请使用 POST",405);
    ensure(request.headers.get("Sec-Fetch-Site")!=="cross-site","请在骑手站内操作",403);
    ensure(Object.hasOwn(actions,path),"接口不存在",404);
    const input=path==="picture" ? {} : await jsonBody(request);
    const db=env.DB;
    const code=request.headers.get("X-Rider-Key");
    const manager=reports.has(path) && await verifyManager(request,env);
    const me=(path==="register" || path==="recover") ? null : await getRider(db, code);
    ensure(me || guests.has(path),"请先注册或登录骑手",401);
    const now=clock();
    const out=await actions[path]({request,env,db,run,graph,me,code,input,manager,now});
    return respond({now,...out});
  } catch (err) {
    if (err instanceof AppError) return respond({error:err.message},err.status);
    // 不把请求、骑手码、SQL 或堆栈交给浏览器。
    console.error("dispatch failure",err?.name,err?.message?.slice(0,160));
    return respond({error:"服务暂时繁忙，请稍后再试"},503);
  }
}
