import {
  ensure, first, statement, all, seed, id, fields, historyFields, personal, dayStart, onlineSince
} from "./common.mjs";

const board = (db, now) => all(db,`SELECT ${fields} FROM orders
  WHERE rider IS NULL AND expires>? ORDER BY id DESC LIMIT 32`, now);
function insertOffer(db, slot, o, now, creator=null) {
  return statement(db,`INSERT OR IGNORE INTO orders
    (slot,src,dst,created,expires,deadline,cents,distance,creator)
    VALUES(?,?,?,?,?,?,?,?,?)`, slot, o.src, o.dst, now, now+o.ttl*1000,
    now+o.due*1000, o.cents, Math.round(o.distance*10)/10, creator);
}

// 有人打开时按需补单；同一批使用相同 slot，并发请求靠唯一索引去重。
async function replenish({db, now, run}) {
  let offers = await board(db, now);
  const hour = new Date(now + 28800000).getUTCHours();
  const interval = (hour>=11 && hour<14) || (hour>=17 && hour<20) ? 8500 : 12500;
  const count = offers.length < 7 ? 8-offers.length :
    offers.length < 13 && now-offers[0].created>=interval ? 1 : 0;
  if (!count) return offers;
  const batch = "a:"+Math.floor(now/interval)+":"+(offers[0]?.id || 0)+":";
  const made = run({op:"spawn", now, seed:seed(), count, pending:offers});
  const writes = made.orders.map((o,i) => insertOffer(db,batch+i,o,now));
  writes.push(statement(db,`DELETE FROM orders WHERE rider IS NULL AND expires<?`,now-300000));
  await db.batch(writes);
  return board(db,now);
}

export async function makeOrder({db, run, me, input, now}) {
  const {from,to,ref} = input;
  ensure(Number.isInteger(from) && from>=0 && from<10000 && Number.isInteger(to) && to>=0 && to<10000
    && typeof ref === "string" && /^[a-f0-9]{16,32}$/.test(ref),"订单信息无效");
  const slot = "m:"+me.id+":"+ref;
  const retry = await first(db,"SELECT id FROM orders WHERE slot=?",slot);
  if (retry) return retry;
  const result = run({op:"spawn",now,seed:seed(),from,to});
  ensure(!result.error, result.error);
  const o = result.orders[0];
  // 同一骑手不能用并发请求刷满大厅。领取尚未分配的模拟单仍走统一事务。
  const res = await statement(db,`INSERT OR IGNORE INTO orders
    (slot,src,dst,created,expires,deadline,cents,distance,creator)
    SELECT ?,?,?,?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM riders WHERE id=?)
    AND NOT EXISTS(SELECT 1 FROM orders WHERE creator=? AND created>?)
    AND (SELECT COUNT(*) FROM orders WHERE rider IS NULL AND expires>?)<28`,
    slot, from,to, now, now+o.ttl*1000, now+o.due*1000, o.cents, Math.round(o.distance*10)/10,
    me.id, me.id, me.id, now-10000, now).run();
  if (!res.meta.changes) {
    const other = await first(db,"SELECT id FROM orders WHERE slot=?",slot);
    ensure(other,"发单太快或大厅已满，稍后再试",429);
    return other;
  }
  return {id:res.meta.last_row_id};
}

// 位置只来自模拟路网。不下发其他人的订单、账号或骑手码。
function presence(row) {
  const m = JSON.parse(row.motion);
  return {id:row.id, name:row.name, photo:row.photo,
    at:m.at, path:m.path||[], offset:m.offset||0, t:m.t||0};
}

export async function sync(ctx) {
  const {db, me, now} = ctx;
  if (me && me.seen < now-30000) {
    await statement(db, "UPDATE riders SET seen=? WHERE id=? AND seen<?",now,me.id,now-30000).run();
  }
  const offers = await replenish(ctx);
  const queries = [
    statement(db,`SELECT id,name,photo,motion,COUNT(*) OVER() AS total FROM riders
      WHERE (seen>=? AND accepting=1) OR id IN (SELECT rider FROM orders WHERE finish>?)
      ORDER BY id LIMIT 150`, onlineSince(now), now)
  ];
  if (me) {
    queries.push(statement(db,`SELECT ${historyFields} FROM orders WHERE rider=? AND finish>? ORDER BY finish`,me.id,now));
    queries.push(statement(db,`SELECT COUNT(*) AS done,IFNULL(SUM(cents),0) AS cents,
      COUNT(CASE WHEN finish>=? THEN 1 END) AS today,
      IFNULL(SUM(CASE WHEN finish>=? THEN cents END),0) AS todayCents
      FROM orders WHERE rider=? AND finish<=?`,dayStart(now),dayStart(now),me.id,now));
    queries.push(statement(db,"SELECT * FROM riders WHERE id=?",me.id));
  }
  const [peers,active,stats,self] = await db.batch(queries);
  if(me) ensure(self.results[0],"请重新登录",401);
  return {
    offers, me:me ? personal(self.results[0]) : null, active:active?.results || [],
    stats:stats?.results[0] || null, online:peers.results[0]?.total || 0,
    peers:peers.results.filter(p=>p.id!==me?.id).map(presence)
  };
}

// CAS + D1 原子批处理。以抢到订单的随机事务号作为后续写入的共同条件。
// 只有同时满足未分配、尚未过期、骑手版本一致、仍在接单时才改变任何人的路线。
export async function accept({db,me,input,run,now}) {
  ensure(me.accepting,"你已休息，请先开始接单",409);
  ensure(Number.isSafeInteger(input.id) && input.id>0 && input.id<2147483647,"订单编号无效");
  const order = await first(db,`SELECT ${fields},rider,finish FROM orders WHERE id=?`,input.id);
  if (order?.rider===me.id) return {id:order.id,finish:order.finish,repeat:true};
  ensure(order && !order.rider && order.expires>now,"这单已被抢走或过期",409);
  const rider=JSON.parse(me.motion);
  const plan=run({op:"plan",rider,offers:[order],id:order.id,now});
  ensure(!plan.error,plan.error,409);
  const stops = new Map();
  for (const stop of plan.stops) {
    if (!stops.has(stop.id)) stops.set(stop.id,{pickup:null});
    const row = stops.get(stop.id);
    row[stop.type==="pickup" ? "pickup" : "finish"] = now+Math.ceil(stop.eta*1000);
  }
  const times = stops.get(order.id), claim=id();
  ensure(times?.pickup && times.finish >= times.pickup,"路线无效，请稍后重试",409);
  const won = "EXISTS(SELECT 1 FROM orders WHERE id=? AND claim=?)";
  const tx = [
    statement(db,`UPDATE orders SET rider=?, accepted=?, pickup=?, finish=?, claim=?
      WHERE id=? AND rider IS NULL AND expires>?
      AND EXISTS(SELECT 1 FROM riders WHERE id=? AND revision=? AND accepting=1)`,
      me.id,now,times.pickup,times.finish,claim,order.id,now,me.id,me.revision),
    statement(db,`UPDATE riders SET motion=?,revision=revision+1,seen=?
      WHERE id=? AND revision=? AND ${won}`,JSON.stringify(plan.motion),now,me.id,me.revision,order.id,claim)
  ];
  for (const [oid,stop] of stops) {
    if (oid===order.id) continue;
    tx.push(statement(db,`UPDATE orders SET pickup=COALESCE(?,pickup),finish=?
        WHERE id=? AND rider=? AND finish>? AND ${won}`,
      stop.pickup,stop.finish,oid,me.id,now,order.id,claim));
  }
  const [reserved,updated]=await db.batch(tx);
  ensure(reserved.meta.changes===1 && updated.meta.changes===1,"订单或路线刚刚变化，已同步最新状态",409);
  return {id:order.id,finish:times.finish};
}
