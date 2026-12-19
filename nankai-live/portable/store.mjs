// 创空间单实例本地持久卷。这里实现与原 D1 业务层一致的预编译语句和原子批处理。
import {DatabaseSync} from "node:sqlite";
import {readFileSync,mkdirSync} from "node:fs";
import {join} from "node:path";

export function openStore(folder, schemaRoot) {
  const memory=folder===":memory:";
  if(!memory)mkdirSync(folder,{recursive:true,mode:0o700});
  const conn=new DatabaseSync(memory?folder:join(folder,"rider-station.sqlite"));
  conn.exec("PRAGMA foreign_keys=ON;PRAGMA busy_timeout=5000; PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL;");
  function transaction(op){
    conn.exec("BEGIN IMMEDIATE");
    try{const out=op();conn.exec("COMMIT");return out;}
    catch(error){conn.exec("ROLLBACK");throw error;}
  }
  conn.exec(`CREATE TABLE IF NOT EXISTS meta (name TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS uploads (path TEXT PRIMARY KEY, bytes BLOB NOT NULL);`);
  for(const sql of ["0000_oval_lockjaw.sql","0001_rider_recovery.sql"]){
    transaction(()=>{
      const name="schema/"+sql;
      if(conn.prepare("SELECT 1 FROM meta WHERE name=?").get(name))return;
      conn.exec(readFileSync(join(schemaRoot,sql),"utf8"));
      conn.prepare("INSERT INTO meta VALUES (?,?)").run(name,"ok");
    });
  }
  const wrap=(stmt,params=[])=>({
    bind:(...values)=>wrap(stmt,values),
    first:()=>stmt.get(...params)??null,
    all:()=>({results:stmt.all(...params)}),
    run:()=>{
      const {changes,lastInsertRowid}=stmt.run(...params);
      return {meta:{changes,last_row_id:lastInsertRowid}};
    },
    execute(){return stmt.columns().length?this.all():this.run();}
  });
  const DB={
    prepare:sql=>wrap(conn.prepare(sql)),
    batch:statements=>transaction(()=>statements.map(s=>s.execute()))
  };
  const BUCKET={
    get(path){const row=conn.prepare("SELECT bytes FROM uploads WHERE path=?").get(path);return row?{body:row.bytes}:null;},
    put(path,data){conn.prepare("INSERT OR REPLACE INTO uploads(path,bytes) VALUES (?,?)").run(path,data);},
    delete(path){conn.prepare("DELETE FROM uploads WHERE path=?").run(path);}
  };
  return {DB,BUCKET,conn,transaction};
}
