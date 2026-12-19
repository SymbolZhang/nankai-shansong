import { all, first, ensure, cap, dayStart, safeRider, historyFields, onlineSince } from "./common.mjs";
import { issueRecovery } from "./recovery.mjs";

export async function leaderboard({db, now, input, me, manager}) {
  const begin = input.period === "today" ? dayStart(now) : 0;
  const offset = cap(input.offset,0,1000000,0);
  const limit = cap(input.limit,1,100,40);
  // 同单量先比准时单量，再比较模拟配送费。完全相同的成绩按注册时间稳定排列。
  const sql=`WITH totals AS (
    SELECT rider,COUNT(*) AS done,SUM(cents) AS cents,SUM(finish<=deadline) AS punctual,
      ROUND(SUM(distance)) AS distance FROM orders WHERE finish>=? AND finish<=? GROUP BY rider
    ), active AS (
      SELECT rider,COUNT(*) AS busy FROM orders WHERE finish>? GROUP BY rider
    ), scores AS (
      SELECT r.id,r.name,r.photo,r.joined,r.share_log, r.seen, r.accepting,
        IFNULL(t.done,0) AS done,IFNULL(t.cents,0) AS cents,IFNULL(t.punctual,0) AS punctual,
        IFNULL(t.distance,0) AS distance,IFNULL(a.busy,0) AS busy
      FROM riders r LEFT JOIN totals t ON t.rider=r.id LEFT JOIN active a ON a.rider=r.id
    ), ranked AS (
      SELECT *,ROW_NUMBER() OVER(ORDER BY done DESC,punctual DESC,cents DESC,joined,id) AS place,
        COUNT(*) OVER() AS total, SUM(done) OVER() AS delivered FROM scores
    ) SELECT * FROM ranked WHERE (place>? AND place<=?) OR id=? ORDER BY place`;
  const rows = await all(db,sql,begin,now,now,offset,offset+limit,me?.id||"");
  function decorate(r) {
    const record = {...safeRider(r),done:r.done, cents:r.cents, punctual:r.punctual, distance:r.distance,
      busy:r.busy, place:r.place, online:!!(r.busy || (r.accepting && r.seen>=onlineSince(now)))};
    if (manager) record.lastSeen = r.seen;
    return record;
  }
  const mine=rows.find(r=>r.id===me?.id);
  return {total:rows[0]?.total||0, delivered:rows[0]?.delivered||0, mine:mine?decorate(mine):null,
    rows:rows.filter(r=>r.place>offset && r.place<=offset+limit).map(decorate), manager:!!manager};
}

export async function history({db,now,me,input,manager}) {
  const rider=input.rider || me?.id;
  ensure(typeof rider==="string" && /^[a-f0-9]{32}$/.test(rider),"请选择骑手");
  const row=await first(db,"SELECT id,name,photo,share_log,joined,seen,accepting FROM riders WHERE id=?",rider);
  ensure(row,"骑手不存在",404);
  const self=me?.id===rider;
  const allowed=!!(manager || self || row.share_log);
  const since=dayStart(now);
  const stats=await first(db,`SELECT COUNT(CASE WHEN finish<=? THEN 1 END) AS done,
    COUNT(CASE WHEN finish<=? AND finish<=deadline THEN 1 END) AS punctual,
    IFNULL(SUM(CASE WHEN finish<=? THEN cents END),0) AS cents,
    COUNT(CASE WHEN finish>? THEN 1 END) AS busy,
    COUNT(CASE WHEN finish BETWEEN ? AND ? THEN 1 END) AS today,
    IFNULL(ROUND(SUM(CASE WHEN finish<=? THEN distance END)),0) AS distance
    FROM orders WHERE rider=?`,now,now,now,now,since,now,now,rider);
  const person = {...safeRider(row), ...stats, online:!!(stats.busy || (row.accepting && row.seen>=onlineSince(now)))};
  if (manager || self) person.lastSeen=row.seen;
  if (!allowed) return {person, allowed:false, rows:[], more:false};
  const limit=cap(input.limit,1,100,20);
  const skip=cap(input.offset,0,1000000,0);
  // 其余骑手只看该用户选择公开的已完成订单。
  const maxFinish = (manager || self) && input.includeActive ? 8640000000000000 : now;
  const rows=await all(db,`SELECT ${historyFields} FROM orders WHERE rider=? AND finish<=?
    ORDER BY accepted DESC,id DESC LIMIT ? OFFSET ?`,rider,maxFinish,limit+1,skip);
  return {person,allowed:true,rows:rows.slice(0,limit),more:rows.length>limit};
}

// 统计、订单和找回名单分开导出，三者都不返回长期登录码、哈希或地图轨迹。
export async function exportRows({db,input,manager,now}) {
  ensure(manager,"仅项目管理员可以导出全站记录",403);
  const cursor=cap(input.cursor,0,2147483647,0);
  const cutoff=cap(input.cutoff,0,now,now);
  const recovery=input.kind==="recovery";
  const limit=recovery?36:150;
  if(recovery)ensure(input.confirm===true,"请确认要生成限时找回码");
  let rows;
  if (input.kind==="orders") {
    rows=await all(db,`SELECT o.id,o.rider,r.name,o.created,o.accepted,o.pickup,o.finish,o.src,o.dst,o.distance,
      o.cents,o.deadline,(o.creator IS NOT NULL) AS custom FROM orders o JOIN riders r ON o.rider=r.id
      WHERE o.id>? AND o.accepted<=? ORDER BY o.id LIMIT 151`,cursor,cutoff);
  } else {
    ensure(input.kind==="riders"||recovery,"请选择导出内容");
    rows=await all(db,`SELECT r.rowid AS seq,r.id,r.name,r.joined,r.seen,r.share_log,
      COUNT(CASE WHEN o.finish<=? THEN 1 END) AS done,
      COUNT(CASE WHEN o.finish<=? AND o.finish<=o.deadline THEN 1 END) AS punctual,
      COUNT(CASE WHEN o.finish>? THEN 1 END) AS busy,
      IFNULL(SUM(CASE WHEN o.finish<=? THEN o.cents END),0) AS cents
      FROM riders r LEFT JOIN orders o ON o.rider=r.id AND o.accepted<=?
      WHERE r.rowid>? AND r.joined<=? GROUP BY r.rowid ORDER BY r.rowid LIMIT ?`,
      cutoff,cutoff,cutoff,cutoff,cutoff,cursor,cutoff,limit+1);
  }
  const page=rows.slice(0,limit);
  if(recovery)await issueRecovery(db,page,now);
  return {cutoff,rows:page,more:rows.length>limit};
}
