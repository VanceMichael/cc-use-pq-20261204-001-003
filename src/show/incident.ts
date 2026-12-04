
import {check,find,sorted} from '../domain/input.js';
import type {State,Turn,Trouble} from '../domain/model.js';
import {inside,pendingCues} from './readiness.js';

const inWindow=(a:number,b:number,low:number,high:number)=>Math.max(0,Math.min(b,high)-Math.max(a,low));

function overlap(t:Turn,event:Trouble,now:number) {
  const start=event.observedAt;
  const end=event.resolvedAt??now;
  const opens=t.createdAt;
  const closes=t.actualEnd??now;
  const applies=start<=closes&&end>=opens;
  if (!applies) return null;
  const targets=sorted(t.slot.equipment.filter(x=>x.device===event.device).map(x=>x.cue));
  if (!targets.length) return null;
  return {targets,start:Math.max(start,opens),end:Math.min(end,closes),duration:inWindow(start,end,opens,closes)};
}

function link(t:Turn,event:Trouble,now:number) {
  const actual=overlap(t,event,now);
  if (!actual) return [];
  const wasHeld=t.interruptions.some(i=>i.trouble===event.id);
  const notRun=new Set(pendingCues(t).map(v=>v.id));
  return [{
    slot:t.id,stage:t.slot.stage,programme:t.programme,status:t.status,
    crowd:inside(t),atPause:wasHeld,
    cues:actual.targets,
    executed:t.execution.filter(v=>actual.targets.includes(v.cue)).map(v=>({cue:v.cue,at:v.at,action:v.action})),
    stillPending:actual.targets.filter(v=>notRun.has(v)),
    overlap:{start:actual.start,end:actual.end,seconds:actual.duration},
  }];
}

export function incidentReport(s:State,id:string,at:number) {
  const item=find(s.troubles,id,'设备故障');
  const device=find(s.devices,item.device,'设备');
  const turns=s.turns.flatMap(t=>link(t,item,at));
  const programme=s.programmes.at(-1)!;
  const future=programme.slots.filter(v=>v.starts>=at&&v.equipment.some(e=>e.device===item.device)&&
    !s.turns.some(t=>t.id===v.id));
  return {
    incident:item,
    device:{id:device.id,name:device.name,stages:device.stages},
    current:item.resolvedAt===null,
    observedDuration:Math.max(0,(item.resolvedAt??at)-item.observedAt),
    affected:turns,
    possibleNext:future.map(v=>({slot:v.id,stage:v.stage,start:v.starts,capacity:v.capacity})),
  };
}

export function compareIncidents(s:State,device:string,start:number,end:number,now:number) {
  check(end>start&&end-start<=86400*31,'period','故障观测区间应大于零且不超过一月',400);
  const source=find(s.devices,device,'设备');
  const items=s.troubles.filter(t=>t.device===device).map(t=>{
    const period=inWindow(t.observedAt,t.resolvedAt??now,start,end);
    return {id:t.id,closed:t.resolvedAt!==null,period};
  }).filter(v=>v.period>0);
  return {
    device:source.id,period:{start,end},type:source.kind,
    unavailableSeconds:items.reduce((sum,v)=>sum+v.period,0),
    caseCount:items.length,incidents:items,
    affectedTurns:sorted(items.flatMap(t=>incidentReport(s,t.id,now).affected.map(v=>v.slot))),
  };
}
