import {ensure, statement, id, hash} from "./common.mjs";

const TTL=30*60*1000;
const invalid="昵称或找回码不正确，也可能已使用或过期";

// 每次导出时为本页的骑手生成互不相同的找回码，普通名单不执行此路径。
// 使用专用前缀，避免把找回码误当作长期登录凭证。只写入校验值和失效时间。
export async function issueRecovery(db, rows, now) {
  if (!rows.length) return;
  const until=now+TTL;
  const batch=await Promise.all(rows.map(async row=>{
    const secret=id();
    const digest=await hash("nk/recover/"+secret);
    row.recovery="NK-"+secret.toUpperCase().match(/.{4}/g).join("-");
    row.until=until;
    return statement(db,"UPDATE riders SET recovery_hash=?,recovery_until=? WHERE id=? AND name=?",
      digest,until,row.id,row.name);
  }));
  const results=await db.batch(batch);
  ensure(results.every(r=>r.meta.changes===1),"骑手信息刚刚变更，请重新导出",409);
}

// 浏览器先在本地生成下一把随机骑手码，仅在本次请求中传入。
// 一条条件更新同时消费找回码并替换原校验值，两个设备并发提交只会有一个成功。
export async function recover({db, input, now, code}) {
  const name=typeof input.name==="string"?input.name.normalize("NFKC").trim().toLowerCase():"";
  const token=typeof input.recovery==="string"?input.recovery.replace(/[\s-]+/g,"").toLowerCase():"";
  ensure(name && name.length<=32 && /^nk[0-9a-f]{32}$/.test(token),invalid,400);
  ensure(code && /^[0-9a-f]{32}$/.test(code) && code!==token.slice(2),"请重新生成骑手码");
  const [next,proof]=await Promise.all([hash(code),hash("nk/recover/"+token.slice(2))]);
  const result=await statement(db,`UPDATE OR IGNORE riders SET
      key_hash=?,recovery_hash=NULL,recovery_until=NULL,seen=?,revision=revision+1
      WHERE name_key=? AND recovery_hash=? AND recovery_until>? AND key_hash<>?`,
      next,now,name,proof,now,next).run();
  ensure(result.meta.changes===1,invalid,400);
  return {ok:true};
}

// 误发名单时可立即撤销，不影响任何一人的当前骑手码。
export async function revokeRecoveries({db,manager,input}) {
  ensure(manager,"请先验证管理码",403);
  ensure(input.confirm===true,"请明确确认撤销操作");
  const result=await statement(db,`UPDATE riders SET recovery_hash=NULL,recovery_until=NULL
    WHERE recovery_hash IS NOT NULL`).run();
  return {count:result.meta.changes};
}
