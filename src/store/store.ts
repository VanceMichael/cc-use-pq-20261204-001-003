
import {DatabaseSync,type SQLInputValue} from 'node:sqlite';
import {check,count,key,shape,string,time} from '../domain/input.js';
import type {Change,Context,State} from '../domain/model.js';
import {readRegistry} from '../domain/registry.js';
import {fingerprint,ordered,parsed} from './json.js';

export interface Command {
  request:string;
  expected:number;
  type:string;
  target:string|null;
  args:unknown;
}

export interface Result {
  revision:number;
  at:number;
  events:number[];
  result:unknown;
}

interface Current {
  body:string;
  revision:number;
  clock:number;
  signature:string;
}

export type Apply = (state:State,ctx:Context,request:Command)=>unknown;

export function command(value:unknown):Command {
  const d=shape(value,['request','expected','type','args'],['target']);
  return {
    request:key(d.request,'请求'),
    expected:count(d.expected,'期望版本',0,Number.MAX_SAFE_INTEGER),
    type:key(d.type,'动作'),
    target:d.target===undefined||d.target===null?null:key(d.target,'动作对象'),
    args:d.args,
  };
}

export class Store {
  private readonly db:DatabaseSync;

  constructor(file:string) {
    this.db=new DatabaseSync(file);
    this.db.exec(`
      PRAGMA busy_timeout=5000;
      PRAGMA journal_mode=WAL;
      PRAGMA foreign_keys=ON;
      CREATE TABLE IF NOT EXISTS state (
        singleton INTEGER PRIMARY KEY CHECK (singleton=1),
        body TEXT NOT NULL,
        revision INTEGER NOT NULL,
        clock INTEGER NOT NULL,
        signature TEXT NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS commands (
        actor TEXT NOT NULL,
        request TEXT NOT NULL,
        input TEXT NOT NULL,
        response TEXT NOT NULL,
        PRIMARY KEY (actor, request)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS events (
        seq INTEGER PRIMARY KEY,
        revision INTEGER NOT NULL,
        happened INTEGER NOT NULL,
        actor TEXT NOT NULL,
        request TEXT NOT NULL,
        type TEXT NOT NULL,
        subject TEXT NOT NULL,
        body TEXT NOT NULL
      ) STRICT;
      CREATE INDEX IF NOT EXISTS event_subject ON events(subject,seq);
    `);
  }

  close() {
    this.db.close();
  }

  private transact<T>(action:()=>T):T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result=action();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  private current():Current|undefined {
    return this.db.prepare('SELECT body,revision,clock,signature FROM state WHERE singleton=1')
      .get() as unknown as Current|undefined;
  }

  initialize(registry:unknown):void {
    const parsed=readRegistry(registry);
    const signature=fingerprint(parsed);
    this.transact(()=>{
      const existing=this.current();
      if (existing) {
        check(existing.signature===signature,'registry','已有数据库的场务名录与本次输入不一致');
        return;
      }
      const state:State={
        ...parsed,revision:0,programmes:[{revision:0,title:'未发日程',slots:[],publishedAt:0,publishedBy:'system'}],
        proposals:[],troubles:[],turns:[],notices:[],receipts:[],handovers:[],transfers:[],
      };
      this.db.prepare('INSERT INTO state VALUES (1,?,0,0,?)').run(ordered(state),signature);
    });
  }

  state():State {
    const row=this.current();
    check(row,'state','服务器尚未载入名录',503);
    const s=parsed<State>(row.body);
    check(s.revision===row.revision,'state','运行状态与存档版本不符',500);
    return s;
  }

  execute(actorId:string,raw:unknown,now:number,apply:Apply):Result {
    const req=command(raw);
    const identity=key(actorId,'工作人员');
    const body=fingerprint(req);
    return this.transact(()=>{
      const current=this.current();
      check(current,'state','服务器尚未载入名录',503);
      const s=parsed<State>(current.body);
      const actor=s.workers.find(v=>v.id===identity);
      check(actor,'actor','操作人员未登记',403);
      const old=this.db.prepare('SELECT input,response FROM commands WHERE actor=? AND request=?')
        .get(actor.id,req.request);
      if (old) {
        check(old.input===body,'request-reused','请求编号已用于不同操作');
        return parsed<Result>(old.response);
      }
      check(req.expected===current.revision,'revision','场务记录已变化，请先刷新');
      check(s.revision===current.revision,'state','运行状态与存档版本不符',500);
      const at=time(now);
      check(at>=current.clock,'clock','服务器时间早于已保存场务记录');
      const changes:Change[]=[];
      const result=apply(s,{actor,at,changes},req);
      const revision=current.revision+1;
      s.revision=revision;
      const events=this.db.prepare(`INSERT INTO events
        (revision,happened,actor,request,type,subject,body) VALUES(?,?,?,?,?,?,?)`);
      const ids=changes.map(event=>Number(events.run(
        revision,at,actor.id,req.request,event.type,event.subject,ordered(event.data),
      ).lastInsertRowid));
      const payload:Result={revision,at,events:ids,result};
      this.db.prepare('UPDATE state SET body=?,revision=?,clock=? WHERE singleton=1')
        .run(ordered(s),revision,at);
      this.db.prepare('INSERT INTO commands VALUES(?,?,?,?)')
        .run(actor.id,req.request,body,ordered(payload));
      return payload;
    });
  }

  events(after:number,limit:number,subject?:string) {
    const suffix=subject?' AND subject=?':'';
    const args:SQLInputValue[]=[after];
    if (subject) args.push(string(subject,'查询对象',60));
    args.push(limit+1);
    const rows=this.db.prepare(`SELECT * FROM events WHERE seq>?${suffix} ORDER BY seq LIMIT ?`).all(...args);
    const selected=rows.slice(0,limit);
    return {
      items:selected.map(({body,...row})=>({...row,data:parsed(body)})),
      more:rows.length>limit,
      cursor:selected.at(-1)?.seq??after,
    };
  }
}
