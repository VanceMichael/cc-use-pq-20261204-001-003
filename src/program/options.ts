
import {check,count,distinct,find,key,keys,list,shape,time} from '../domain/input.js';
import {recent,type Slot,type State} from '../domain/model.js';
import {programmeEdition} from '../domain/registry.js';
import {evaluateSchedule,readSlot,verifySlot} from './capacity.js';
import {deviceIssue} from '../show/readiness.js';

interface Window {
  starts:number;
  admission:number;
}

interface Alternative {
  id:string;
  stage:string;
  starts:number;
  admission:number;
  keep:boolean;
  moves:number;
  notes:string[];
}

function windows(value:unknown):Window[] {
  return distinct(list(value,'候选时间',1,40,entry=>{
    const d=shape(entry,['starts','admission']);
    const starts=time(d.starts,'开场');
    const admission=time(d.admission,'入场');
    check(admission<=starts&&starts-admission<=7200,'window','入场窗口不合法',400);
    return {starts,admission};
  }),x=>x.starts+':'+x.admission,'时间');
}

function safeDevice(state:State,slots:Slot[],name:string) {
  const warnings:string[]=[];
  const target=slots.find(x=>x.id===name)!;
  const devices=verifySlot(state,target).devices;
  for (const d of devices) {
    const fault=deviceIssue(state,d.id);
    if (fault) warnings.push('device:'+fault.id);
  }
  for (const active of state.turns) {
    if (active.status==='closed'||active.status==='cancelled'||active.id===target.id) continue;
    if (active.slot.stage===target.stage) warnings.push('stage-release:'+active.id);
    if (active.slot.equipment.some(r=>devices.some(d=>d.id===r.device))) {
      warnings.push('device-release:'+active.id);
    }
    if (active.slot.crew.some(c=>target.crew.includes(c))) warnings.push('crew-release:'+active.id);
  }
  return warnings;
}

export function alternatives(state:State,raw:unknown) {
  const d=shape(raw,['slot','stages','windows'],['limit','exclude','requireStable']);
  const original=readSlot(d.slot);
  const revision=recent(state);
  const places=keys(d.stages,'候选舞台',1,20);
  const times=windows(d.windows);
  const limit=count(d.limit??10,'候选数',1,60);
  const stable=d.requireStable??false;
  check(typeof stable==='boolean','boolean','requireStable 必须为布尔',400);
  const remove=keys(d.exclude??[],'移出场次',0,80);
  const edition=programmeEdition(state,original.production,original.version);
  check(!state.turns.some(t=>t.id===original.id||remove.includes(t.id)),
    'run-pinned','实况已发生的场次无法作为重新排程对象');
  const base=revision.slots.filter(s=>s.id!==original.id&&!remove.includes(s.id));
  check(remove.every(id=>revision.slots.some(s=>s.id===id)),'slot','排除包含未知场次',404);
  for (const id of places) find(state.stages,id,'舞台');
  check(times.length*places.length<=400,'combinations','时间与舞台组合超出上限',400);
  const options:Alternative[]=[];
  const rejected:{stage:string;starts:number;reason:string[]}[]=[];
  for (const stage of places) {
    for (const [i,window] of times.entries()) {
      const candidate:Slot={...original,...window,stage};
      const set=[...base,candidate];
      const review=evaluateSchedule(state,set);
      const issues=[
        ...review.deficits.map(v=>v.id+':'+v.detail),
        ...review.clashes.map(v=>v.resource+':'+v.first+':'+v.second),
      ];
      if (issues.length) {
        rejected.push({stage,starts:window.starts,reason:issues});
        continue;
      }
      const notes=safeDevice(state,set,candidate.id);
      if (stable && notes.length) {
        rejected.push({stage,starts:window.starts,reason:notes});
        continue;
      }
      options.push({
        id:stage+'-'+i,stage,starts:window.starts,admission:window.admission,
        keep:stage===original.stage&&window.starts===original.starts&&window.admission===original.admission,
        moves:Math.abs(original.starts-window.starts)+Math.abs(original.admission-window.admission),
        notes,
      });
    }
  }
  options.sort((a,b)=>a.notes.length-b.notes.length||Number(b.keep)-Number(a.keep)||
    a.moves-b.moves||a.starts-b.starts||a.stage.localeCompare(b.stage,'en'));
  return {
    revision:revision.revision,slot:original.id,production:edition.production,
    asked:times.length*places.length,eligible:options.length,options:options.slice(0,limit),rejected,
  };
}
