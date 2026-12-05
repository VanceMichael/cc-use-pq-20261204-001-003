
import {createServer,type IncomingMessage,type ServerResponse} from 'node:http';
import {apply} from '../domain/apply.js';
import {check,find,key,keys,Rejection} from '../domain/input.js';
import {feed,publicProgramme,receiptCoverage} from '../bulletin/feed.js';
import {reviewPlan} from '../program/decide.js';
import {operationsBrief,releaseForecast,turnOverview} from '../show/overview.js';
import {Store} from '../store/store.js';
import {Access,decimal,jsonBody,query,send} from './transport.js';

export interface Inputs {
  store:Store;
  access:Access;
  now:()=>number;
}

import {alternatives} from '../program/options.js';
import {compareProgramme,plannedResources} from '../program/audit.js';
import {incidentReport,compareIncidents} from '../show/incident.js';
import {equipmentBoard,equipmentQuestion} from '../show/equipment.js';
import {audienceReport,bulletinAudit} from '../bulletin/review.js';
import {evidenceForPack} from '../show/pack.js';
import {reconcile,reconcileStage} from '../show/reconcile.js';
import {workload} from '../show/workload.js';

import {handoverBoard} from '../show/handover.js';
import {transferBoard} from '../show/transfer.js';
import {editionImpact} from '../program/edition-impact.js';
import {outstanding} from '../bulletin/outstanding.js';
import {nowShowing} from '../bulletin/now.js';

const max=Number.MAX_SAFE_INTEGER;

async function dispatch(config:Inputs,req:IncomingMessage,res:ServerResponse) {
  const path=new URL(req.url??'/','http://localhost');
  const method=req.method;
  if (method==='GET' && (path.pathname==='/'||path.pathname==='/health')) {
    config.store.state();
    send(res,200,{status:'ready'});
    return;
  }
  if (method==='GET'&&path.pathname==='/now') {
    query(path,[]);
    send(res,200,nowShowing(config.store.state(),config.now()));
    return;
  }
  if (method==='GET'&&path.pathname==='/programme') {
    const params=query(path,['revision']);
    const when=params.revision===undefined?undefined:decimal(params.revision,0,0,max);
    send(res,200,publicProgramme(config.store.state(),when));
    return;
  }
  if (method==='GET'&&path.pathname==='/notices') {
    const params=query(path,['after','limit']);
    const value=feed(config.store.state(),decimal(params.after,0,0,max),decimal(params.limit,40,1,100));
    send(res,200,value);
    return;
  }

  check(path.pathname.startsWith('/ops/'),'route','此入口不存在',404);
  const identity=config.access.verify(req);
  const state=config.store.state();
  const actor=find(state.workers,identity,'已登记身份');
  if (method==='POST'&&path.pathname==='/ops/commands') {
    query(path,[]);
    const body=await jsonBody(req);
    const result=config.store.execute(actor.id,body,config.now(),apply);
    send(res,200,result);
    return;
  }
  if (method==='POST'&&path.pathname==='/ops/alternatives') {
    check(actor.role==='planner'||actor.role==='manager','role','此操作需要编排权限',403);
    send(res,200,alternatives(state,await jsonBody(req)));
    return;
  }
  check(method==='GET','method','此入口仅接受查询',405);
  check(actor.role!=='observer','role','观察员仅可查看公开日程与确认接收进度',403);

  if (path.pathname==='/ops/overview') {
    query(path,[]);
    send(res,200,operationsBrief(state,config.now()));
    return;
  }
  if (path.pathname==='/ops/turn') {
    const params=query(path,['id']);
    send(res,200,turnOverview(state,key(params.id,'场次号'),config.now()));
    return;
  }
  if (path.pathname==='/ops/forecast') {
    const params=query(path,['id']);
    send(res,200,releaseForecast(state,key(params.id,'场次号')));
    return;
  }
  if (path.pathname==='/ops/candidate') {
    const params=query(path,['id']);
    const proposal=find(state.proposals,key(params.id,'候选'),'候选日程');
    send(res,200,{proposal,review:reviewPlan(state,proposal)});
    return;
  }
  if (path.pathname==='/ops/events') {
    const params=query(path,['after','limit','subject']);
    const subject=params.subject===undefined?undefined:key(params.subject,'关联对象');
    send(res,200,config.store.events(decimal(params.after,0,0,max),decimal(params.limit,50,1,100),subject));
    return;
  }
  if (path.pathname==='/ops/receipts') {
    const params=query(path,['consumers']);
    const values=typeof params.consumers==='string'?params.consumers.split(','):[];
    const consumers=keys(values,'接收方',1,50);
    send(res,200,{receipt:receiptCoverage(state,consumers)});
    return;
  }
  if (path.pathname==='/ops/handover') {
    send(res,200,handoverBoard(state,key(query(path,['slot']).slot,'场次')));
    return;
  }
  if (path.pathname==='/ops/transfers') {
    send(res,200,transferBoard(state,key(query(path,['slot']).slot,'场次'),config.now()));
    return;
  }
  if (path.pathname==='/ops/edition-impact') {
    const p=query(path,['production','old','new']);
    send(res,200,editionImpact(state,key(p.production,'节目'),decimal(p.old,1,1,max),decimal(p.new,2,1,max)));
    return;
  }
  if (path.pathname==='/ops/outstanding') {
    const p=query(path,['consumers','slots']);
    const values=(v:unknown)=>typeof v==='string'?v.split(','):[];
    send(res,200,outstanding(state,{consumers:values(p.consumers),slots:values(p.slots)}));
    return;
  }
  if (path.pathname==='/ops/pack') {
    send(res,200,evidenceForPack(state,key(query(path,['id']).id,'场次')));
    return;
  }
  if (path.pathname==='/ops/audience') {
    send(res,200,audienceReport(state,key(query(path,['id']).id,'场次')));
    return;
  }
  if (path.pathname==='/ops/bulletin-audit') {
    const p=query(path,['revision']);
    const revision=decimal(p.revision,state.programmes.at(-1)!.revision,0,max);
    send(res,200,bulletinAudit(state,revision));
    return;
  }
  if (path.pathname==='/ops/programme-change') {
    const p=query(path,['before','after']);
    send(res,200,compareProgramme(state,decimal(p.before,0,0,max),decimal(p.after,state.programmes.at(-1)!.revision,0,max)));
    return;
  }
  if (path.pathname==='/ops/incident') {
    send(res,200,incidentReport(state,key(query(path,['id']).id,'故障'),config.now()));
    return;
  }
  if (path.pathname==='/ops/equipment-question') {
    const p=query(path,['slot','device']);
    send(res,200,equipmentQuestion(state,key(p.slot,'场次'),key(p.device,'设备')));
    return;
  }
  if (path.pathname==='/ops/reconcile') {
    const p=query(path,['slot','through']);
    const now=config.now();
    send(res,200,reconcile(state,key(p.slot,'场次'),decimal(p.through,now,0,now)));
    return;
  }
  if (['/ops/workload','/ops/stage-use','/ops/equipment','/ops/incidents','/ops/reservations'].includes(path.pathname)) {
    const endpoint=path.pathname;
    const extra=endpoint==='/ops/reservations'?'revision':
      endpoint==='/ops/workload'?'worker':endpoint==='/ops/stage-use'?'stage':endpoint==='/ops/incidents'?'device':null;
    const p=query(path,extra?['start','end',extra]:['start','end']);
    const now=config.now();
    const start=decimal(p.start,Math.max(0,now-3600),0,max);
    const end=decimal(p.end,now,0,max);
    const view=endpoint==='/ops/workload'?workload(state,key(p.worker,'场务'),start,end,now):
      endpoint==='/ops/stage-use'?reconcileStage(state,key(p.stage,'舞台'),start,end,now):
      endpoint==='/ops/equipment'?equipmentBoard(state,start,end):
      endpoint==='/ops/incidents'?compareIncidents(state,key(p.device,'设备'),start,end,now):
      plannedResources(state,decimal(p.revision,state.programmes.at(-1)!.revision,0,max),start,end);
    send(res,200,view);
    return;
  }
  check(false,'route','此值守入口不存在',404);
}

export function application(config:Inputs) {
  const server=createServer({requestTimeout:15000,headersTimeout:10000,maxHeaderSize:16384},(req,res)=>{
    dispatch(config,req,res).catch(err=>{
      if (res.headersSent||res.destroyed) {
        res.destroy();
        return;
      }
      if (err instanceof Rejection) send(res,err.status,{error:err.code,message:err.message});
      else {
        console.error(err);
        send(res,500,{error:'internal',message:'场务服务意外中止'});
      }
    });
  });
  server.maxRequestsPerSocket=100;
  return server;
}
