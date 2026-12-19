import { ensure, hash, id, first, statement, personal, readLimited } from "./common.mjs";

function details(input) {
  const name = typeof input.name === "string" ? input.name.normalize("NFKC").trim() : "";
  ensure(/^[\p{L}\p{N}][\p{L}\p{N}_·.\-]{0,11}$/u.test(name),
    "昵称限 1–12 个字，以文字或数字开头");
  const photo = String(input.photo);
  ensure(/^[0-4]$/.test(photo) || photo === "keep", "请选择头像");
  return [name, name.toLowerCase(), photo, input.shareLog === true ? 1 : 0];
}

export async function register({db, input, now, code, graph}) {
  ensure(input.consent === true, "请先阅读并同意骑手数据说明");
  ensure(typeof code === "string" && /^[a-f0-9]{32}$/.test(code), "请刷新后重新注册");
  const [name, normalized, photo, shared] = details(input);
  const site = Number.isInteger(input.start) && graph.pois[input.start];
  ensure(site && photo !== "keep", "请选择你的出发站和头像");
  const key = await hash(code);
  const motion = JSON.stringify({at:site.node});
  // 相同设备可安全重试，昵称冲突交给唯一索引决定。
  await statement(db, `INSERT OR IGNORE INTO riders
    (id,key_hash,name,name_key,joined,seen,photo,share_log,motion)
    VALUES (?,?,?,?,?,?,?,?,?)`, id(), key, name, normalized, now, now, photo, shared, motion).run();
  const row = await first(db, "SELECT * FROM riders WHERE key_hash=?", key);
  ensure(row, "昵称已被使用，换一个试试",409);
  return {me:personal(row)};
}

async function removePhoto(env, file) {
  if (file.length === 32) await env.BUCKET.delete("portraits/"+file);
}

export async function edit({db, env, input, me, now}) {
  const [name, normalized, photo, shared] = details(input);
  const file = photo === "keep" ? me.photo : photo;
  const result = await statement(db, `UPDATE OR IGNORE riders SET name=?,name_key=?,photo=?,share_log=?,seen=?
    WHERE id=? AND photo=?`,name,normalized,file,shared,now,me.id,me.photo).run();
  ensure(result.meta.changes, "昵称已占用或头像已变更，请刷新重试",409);
  if (me.photo !== file) await removePhoto(env,me.photo);
  return {ok:true};
}

export async function changeShift({db, me, input, now}) {
  ensure(typeof input.accepting === "boolean","接单状态有误");
  await statement(db,"UPDATE riders SET accepting=?,seen=? WHERE id=?",input.accepting?1:0,now,me.id).run();
  return {ok:true};
}

export async function erase({db, me, input}) {
  ensure(input.confirmId === me.id, "请确认要注销的骑手");
  // 保留其他人已经接走的订单，移除发布者关联；本人接单明细与账户一并删除。
  await db.batch([
    statement(db,"DELETE FROM orders WHERE creator=? AND rider IS NULL",me.id),
    statement(db,"UPDATE orders SET creator=NULL WHERE creator=?",me.id),
    statement(db,"DELETE FROM orders WHERE rider=?",me.id),
    statement(db,"DELETE FROM riders WHERE id=?",me.id)
  ]);
  return {ok:true};
}

// 手机先将照片重新绘制为 192x192 JPEG。服务器再检查文件长度、帧头和尺寸。
function portraitJPEG(b) {
  if (b.length < 32 || b[0]!==255 || b[1]!==216 || b.at(-2)!==255 || b.at(-1)!==217) return false;
  for (let k=2; k+10 < b.length && b[k]===255;) {
    const marker = b[k+1], length = b[k+2]*256 + b[k+3];
    if (marker===192 || marker===194)
      return b[k+4]===8 && b[k+5]===0 && b[k+6]===192 && b[k+7]===0 && b[k+8]===192;
    if (length < 2 || marker===218) return false;
    k += 2 + length;
  }
  return false;
}
export async function picture({request,env,me,db}) {
  ensure(request.headers.get("Content-Type") === "image/jpeg", "请上传 JPEG 头像",415);
  const data = await readLimited(request, 72*1024);
  ensure(portraitJPEG(data), "头像格式无效，请换一张照片");
  const file=id();
  await env.BUCKET.put("portraits/"+file,data,{httpMetadata:{contentType:"image/jpeg"}});
  const result=await statement(db,"UPDATE riders SET photo=? WHERE id=? AND photo=?",file,me.id,me.photo).run();
  if (!result.meta.changes) await removePhoto(env,file);
  ensure(result.meta.changes,"头像已变更，请刷新重试",409);
  await removePhoto(env,me.photo);
  return {photo:file};
}
export async function portrait(file,env) {
  ensure(/^[a-f0-9]{32}$/.test(file),"头像不存在",404);
  const object=await env.BUCKET.get("portraits/"+file);
  ensure(object,"头像不存在",404);
  return new Response(object.body,{headers:{"Content-Type":"image/jpeg","X-Content-Type-Options":"nosniff",
    "Cache-Control":"public, max-age=300", "Cross-Origin-Resource-Policy":"same-origin",
    "Content-Security-Policy":"default-src 'none'; sandbox"}});
}
export async function removeAccount(ctx) {
  const result=await erase(ctx);
  await removePhoto(ctx.env,ctx.me.photo);
  return result;
}
