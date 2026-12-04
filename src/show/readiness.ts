
import {check,find,key,shape,string} from '../domain/input.js';
import {note,type Context,type State,type Trouble,type Turn} from '../domain/model.js';
import {clearanceForPack} from './pack.js';
import {notify} from '../bulletin/feed.js';

export function openTurns(s:State) {
  return s.turns.filter(t=>t.status!=='closed'&&t.status!=='cancelled');
}

export function deviceIssue(s:State,device:string):Trouble|undefined {
  return s.troubles.find(v=>v.device===device&&v.resolvedAt===null);
}

export function inside(t:Turn):number {
  return t.ticketedIn-t.ticketedOut;
}

export function pendingCues(t:Turn) {
  const completed=new Set(t.execution.map(v=>v.cue));
  return t.edition.cues.filter(c=>!completed.has(c.id));
}

export function checkIsCurrent(s:State,t:Turn,kind:string,key:string) {
  const item=t.checks.find(v=>v.kind===kind&&v.key===key);
  if (!item) return false;
  if (kind!=='device') return true;
  const latest=s.troubles.filter(v=>v.device===key).at(-1);
  return !latest || (latest.resolvedAt!==null && item.at>=latest.resolvedAt);
}

export function gate(s:State,t:Turn) {
  const lacking:string[]=[];
  if (!clearanceForPack(t).clear) lacking.push('pack');
  if (!checkIsCurrent(s,t,'stage',t.slot.stage)) lacking.push('stage:'+t.slot.stage);
  if (!checkIsCurrent(s,t,'audience',t.slot.id)) lacking.push('audience:'+t.slot.id);
  const crew=t.slot.crew.filter(id=>checkIsCurrent(s,t,'crew',id));
  if (crew.length<t.edition.minimumCrew) lacking.push('crew');
  if (!crew.some(id=>s.workers.find(v=>v.id===id)?.role==='operator')) lacking.push('operator');
  if (!crew.some(id=>s.workers.find(v=>v.id===id)?.role==='desk')) lacking.push('desk');
  const waiting=new Set(pendingCues(t).filter(c=>c.critical).map(c=>c.id));
  for (const device of new Set(t.slot.equipment.filter(r=>waiting.has(r.cue)).map(v=>v.device))) {
    if (deviceIssue(s,device)) lacking.push('incident:'+device);
    else if (!checkIsCurrent(s,t,'device',device)) lacking.push('device:'+device);
  }
  return {lacking,crew,inside:inside(t),ready:lacking.length===0};
}

export function markReady(s:State,ctx:Context,t:Turn,raw:unknown) {
  check(t.status==='admission'||t.status==='held','run-state','仅进场或暂停期间可确认准备');
  const d=shape(raw,['kind','key']);
  const keyValue=key(d.key,'确认对象');
  const kind=d.kind;
  if (kind==='crew') {
    check(t.slot.crew.includes(keyValue),'staff','此人不在本场计划');
    check(ctx.actor.id===keyValue||ctx.actor.role==='manager','staff-role','场务本人或值班负责人办理');
  } else if (kind==='stage') {
    check(ctx.actor.role==='manager'&&keyValue===t.slot.stage,'stage-role','仅负责人可确认本场舞台');
  } else if (kind==='audience') {
    check(ctx.actor.role==='desk'&&keyValue===t.slot.id,'audience-role','仅入口人员可确认本场观众区');
    check(t.slot.crew.includes(ctx.actor.id),'staff','工作人员不在本场计划');
  } else if (kind==='device') {
    check(ctx.actor.role==='operator'&&t.slot.crew.includes(ctx.actor.id),'device-role','仅本场操作人员可确认设备');
    check(t.slot.equipment.some(e=>e.device===keyValue),'device','不属于本场安排的设备');
    check(!deviceIssue(s,keyValue),'device','设备仍在故障中');
  } else {
    check(false,'check','确认类型未知',400);
  }
  t.checks=t.checks.filter(v=>v.kind!==kind||v.key!==keyValue);
  t.checks.push({kind,key:keyValue,at:ctx.at,who:ctx.actor.id});
  note(ctx,'check',t.id,{kind,key:keyValue});
  return gate(s,t);
}

export function reportTrouble(s:State,ctx:Context,raw:unknown) {
  const d=shape(raw,['id','device','basis']);
  const id=key(d.id,'设备故障');
  const device=find(s.devices,key(d.device,'设备'),'设备');
  check(!s.troubles.some(v=>v.id===id),'trouble','故障编号已存在');
  check(!deviceIssue(s,device.id),'trouble-open','设备已有待解决的故障');
  const incident:Trouble={
    id,device:device.id,basis:string(d.basis,'观察依据',400),
    observedAt:ctx.at,reportedBy:ctx.actor.id,resolvedAt:null,resolution:null,
  };
  s.troubles.push(incident);
  const held:string[]=[];
  for (const t of openTurns(s)) {
    if (!t.slot.equipment.some(v=>v.device===device.id)) continue;
    t.checks=t.checks.filter(v=>v.kind!=='device'||v.key!==device.id);
    const missing=new Set(pendingCues(t).filter(c=>c.critical).map(c=>c.id));
    if (t.status!=='live'||!t.slot.equipment.some(v=>v.device===device.id&&missing.has(v.cue))) continue;
    t.status='held';
    t.changedAt=ctx.at;
    t.interruptions.push({at:ctx.at,code:'device',trouble:id,reason:'一项未办关键提示的设备故障'});
    held.push(t.id);
    notify(s,ctx,{kind:'held',slot:t.slot.id,title:t.edition.label,body:'现场暂停，请听从场务安排',programme:t.programme});
  }
  note(ctx,'trouble',id,{device:device.id,held});
  return {incident,held};
}

export function clearTrouble(s:State,ctx:Context,raw:unknown) {
  const d=shape(raw,['id','resolution']);
  const item=find(s.troubles,key(d.id,'故障'),'故障');
  check(item.resolvedAt===null,'trouble-closed','故障已经关闭');
  item.resolvedAt=ctx.at;
  item.resolution=string(d.resolution,'复验结果',400);
  note(ctx,'repair',item.id,{device:item.device});
  return item;
}
