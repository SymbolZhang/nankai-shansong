// 边界层只接受 UTF-8 JSON。只有登录凭证经过验证后才解析与本人相关的数据。
export class AppError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
export function ensure(condition, message, status = 400) {
  if (!condition) throw new AppError(status, message);
}
export const cap = (number, low, high, defaultValue) =>
  Number.isSafeInteger(number) ? Math.min(high, Math.max(low, number)) : defaultValue;
export const dayStart = now => Math.floor((now + 28800000) / 86400000) * 86400000 - 28800000;
export const id = () => crypto.randomUUID().replaceAll("-", "");
export const seed = () => crypto.getRandomValues(new Uint32Array(1))[0];
export const hash = async text => Array.from(
  new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))),
  v => v.toString(16).padStart(2,"0")
).join("");
export function statement(db, sql, ...args) {
  const query = db.prepare(sql);
  return args.length ? query.bind(...args) : query;
}
export const first = (db, ...args) => statement(db, ...args).first();
export const all = async (db, ...args) => (await statement(db, ...args).all()).results;
export const onlineSince = now => now - 80000;
export const fields = "id,src,dst,cents,distance,created,expires,deadline,(creator IS NOT NULL) AS custom";
export const historyFields = fields + ",accepted,pickup,finish";
export function safeRider(r) {
  return {id:r.id, name:r.name, photo:r.photo, joined:r.joined, shareLog:!!r.share_log};
}
export function personal(r) {
  return { ...safeRider(r), accepting:!!r.accepting, motion:JSON.parse(r.motion), revision:r.revision };
}
export async function verifyManager(request, env) {
  const code = request.headers.get("X-Project-Key");
  if (!code) return false;
  ensure(env.NK_MANAGER_HASH && /^[0-9a-f]{48}$/.test(code)
         && await hash(code) === env.NK_MANAGER_HASH, "管理码无效", 403);
  return true;
}
export async function getRider(db, code) {
  if (!code) return null;
  ensure(/^[0-9a-f]{32}$/.test(code), "请检查骑手码", 401);
  const r = await first(db, "SELECT * FROM riders WHERE key_hash=?", await hash(code));
  ensure(r, "骑手码无效，请重新登录", 401);
  return r;
}
export async function readLimited(request, size) {
  ensure(Number(request.headers.get("Content-Length") || 0) <= size, "内容过大", 413);
  const buffer = new Uint8Array(size);
  let start = 0;
  if (request.body) {
    const stream = request.body.getReader();
    while (true) {
      const {value,done} = await stream.read();
      if (done) break;
      if (start + value.length > size) {
        await stream.cancel();
        throw new AppError(413, "内容过大");
      }
      buffer.set(value,start); start += value.length;
    }
  }
  return buffer.slice(0,start);
}
export async function jsonBody(request) {
  ensure(request.headers.get("Content-Type")?.split(";")[0].trim() === "application/json", "仅接受 JSON",415);
  const bytes = await readLimited(request, 2048);
  let input;
  try { input = JSON.parse(new TextDecoder().decode(bytes) || "{}"); }
  catch { throw new AppError(400, "请求格式有误"); }
  ensure(input && typeof input === "object" && !Array.isArray(input), "请求格式有误");
  return input;
}
