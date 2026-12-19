// 仅在首次挂载空卷时，从平台的私有密文变量导入授权迁移的数据。
// 不对互联网开放导入接口，不将账号数据复制到镜像、静态目录或提交记录。
import {gunzipSync} from "node:zlib";
import {createHash} from "node:crypto";
const riderFields=["id","key_hash","name","name_key","joined","seen","photo","share_log","accepting","motion","revision"];
const orderFields=["id","slot","src","dst","created","expires","deadline","cents","distance","creator","rider","accepted","pickup","finish","claim"];

function check(ok){if(!ok)throw Error("数据校验未通过，未写入任何记录");}
function insert(conn,table,fields,records){
  const statement=conn.prepare("INSERT INTO "+table+" ("+fields.join(",")+") VALUES ("+fields.map(()=>"?").join(",")+")");
  for(const row of records){
    check(fields.every(f=>Object.hasOwn(row,f)));
    statement.run(...fields.map(f=>row[f]));
  }
}

export function hydrate(store,vars,run){
  const {conn,transaction,BUCKET}=store;
  const completed=()=>conn.prepare("SELECT value FROM meta WHERE name='initialized'").get();
  if(completed())return;
  if(!vars.NK_SEED_0){
    if(vars.NK_EMPTY_STATION==="1"){
      conn.prepare("INSERT INTO meta VALUES('initialized','test-only')").run();return;
    }
    throw Error("未检测到已迁移的持久化数据库，暂停启动以防止丢失记录");
  }
  let encoded="";
  for(let i=0;vars["NK_SEED_"+i];i++)encoded+=vars["NK_SEED_"+i];
  const bytes=gunzipSync(Buffer.from(encoded,"base64"),{maxOutputLength:48*1024*1024});
  const digest=createHash("sha256").update(bytes).digest("hex");
  check(digest===vars.NK_SEED_SHA256);
  const data=JSON.parse(bytes.toString("utf8"));
  check(data.format===1 && Array.isArray(data.riders) && Array.isArray(data.orders));
  for(const r of data.riders){
    check(/^[a-f0-9]{32}$/.test(r.id) && /^[a-f0-9]{64}$/.test(r.key_hash));
    check(!run({op:"where",rider:JSON.parse(r.motion),now:Date.now()}).error);
    if(!/^[0-4]$/.test(r.photo))check(/^[a-f0-9]{32}$/.test(r.photo)&&data.images?.[r.photo]);
  }
  transaction(()=>{
    check(!completed());
    check(!conn.prepare("SELECT 1 FROM riders LIMIT 1").get());
    check(!conn.prepare("SELECT 1 FROM orders LIMIT 1").get());
    insert(conn,"riders",riderFields,data.riders);
    insert(conn,"orders",orderFields,data.orders);
    for(const [key,str] of Object.entries(data.images||{})){
      const image=Buffer.from(str,"base64");
      check(/^[a-f0-9]{32}$/.test(key) && image.length<=72*1024 && image[0]===255&&image[1]===216);
      BUCKET.put("portraits/"+key,image);
    }
    check(!conn.prepare("PRAGMA foreign_key_check").get());
    conn.prepare("INSERT INTO meta VALUES('initialized',?)").run(digest);
    conn.prepare("INSERT INTO meta VALUES('imported',?)").run(JSON.stringify({
      people:data.riders.length,accepted:data.orders.filter(o=>o.rider).length,
      cents:data.orders.filter(o=>o.rider).reduce((s,o)=>s+o.cents,0),
      pictures:Object.keys(data.images||{}).length
    }));
  });
}
