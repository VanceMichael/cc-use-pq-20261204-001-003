
import {check,choice,count,distinct,flag,key,keys,list,shape,string} from './input.js';
import type {Cue,CueKind,Device,Edition,Stage,State,Worker} from './model.js';

export const kinds:readonly CueKind[]=['lighting','sound','projection','movement','narration'];
const stages=['platform','floor','street'] as const;
const roles=['planner','manager','desk','operator','observer'] as const;

export function worker(raw:unknown):Worker {
  const d=shape(raw,['id','role']);
  return {id:key(d.id,'场务'),role:choice(d.role,roles,'职务')};
}

export function stage(raw:unknown):Stage {
  const d=shape(raw,['id','name','kind','audienceCap','turnSeconds','supported','entrance']);
  return {
    id:key(d.id,'舞台'),
    name:string(d.name,'舞台名称'),
    kind:choice(d.kind,stages,'台型'),
    audienceCap:count(d.audienceCap,'最高人数',1,1000),
    turnSeconds:count(d.turnSeconds,'清场占用',0,3600),
    supported:distinct(list(d.supported,'可用提示类型',1,5,v=>choice(v,kinds,'提示类型')),v=>v,'提示类型'),
    entrance:key(d.entrance,'入口'),
  };
}

export function device(raw:unknown):Device {
  const d=shape(raw,['id','name','kind','stages','setupSeconds','removeSeconds']);
  return {
    id:key(d.id,'设备'),
    kind:choice(d.kind,kinds,'设备类别'),
    name:string(d.name,'设备名称'),
    stages:keys(d.stages,'设备可用舞台',1,50),
    setupSeconds:count(d.setupSeconds,'布置耗时',0,3600),
    removeSeconds:count(d.removeSeconds,'收走耗时',0,3600),
  };
}

function cue(raw:unknown):Cue {
  const d=shape(raw,['id','kind','title','at','after','critical']);
  return {
    id:key(d.id,'提示'),
    kind:choice(d.kind,kinds,'提示类型'),
    title:string(d.title,'提示内容'),
    at:count(d.at,'计划秒数',0,1800),
    after:keys(d.after,'前置提示',0,60),
    critical:flag(d.critical,'是否必办'),
  };
}

function validateCues(cues:Cue[],duration:number) {
  const positions=new Map(cues.map((v,i)=>[v.id,i]));
  for (const [pos,c] of cues.entries()) {
    check(c.at<duration,'cue-time','提示超出演出时间：'+c.id,400);
    for (const dependency of c.after) {
      const other=positions.get(dependency);
      check(other!==undefined && other<pos && cues[other].at<=c.at,
        'cue-order','前置提示不在更早的合法位置：'+dependency,400);
      check(!c.critical||cues[other].critical,'cue-required','必办提示不能依赖可选提示',400);
    }
  }
  check(cues.some(c=>c.critical),'cue-required','至少需要一个必办提示',400);
}

export function edition(raw:unknown):Edition {
  const d=shape(raw,['production','version','label','duration','stageKind','minimumCrew','pack','cues']);
  const duration=count(d.duration,'节目时长',20,1800);
  const cues=distinct(list(d.cues,'提示',1,100,cue),v=>v.id,'提示');
  validateCues(cues,duration);
  return {
    production:key(d.production,'节目'),
    version:count(d.version,'节目版本',1,1000000),
    label:string(d.label,'节目名称'),
    duration,
    stageKind:choice(d.stageKind,stages,'节目所需台型'),
    minimumCrew:count(d.minimumCrew,'工作人员人数',1,15),
    pack:key(d.pack,'素材包'),
    cues,
  };
}

export function readRegistry(raw:unknown):Pick<State,'workers'|'stages'|'devices'|'editions'> {
  const d=shape(raw,['workers','stages','devices','editions']);
  const workers=distinct(list(d.workers,'工作人员',1,200,worker),v=>v.id,'工作人员');
  const platforms=distinct(list(d.stages,'舞台',1,25,stage),v=>v.id,'舞台');
  const equipment=distinct(list(d.devices,'设备',1,200,device),v=>v.id,'设备');
  const entries=distinct(list(d.editions,'节目版本',1,400,edition),v=>v.production+':'+v.version,'节目版本');
  const exists=new Set(platforms.map(p=>p.id));
  check(equipment.every(v=>v.stages.every(id=>exists.has(id))),'stage','设备包含未知舞台',400);
  for (const role of ['planner','manager','desk','operator'] as const) {
    check(workers.some(w=>w.role===role),'crew','缺少值守职务：'+role,400);
  }
  return {workers,stages:platforms,devices:equipment,editions:entries};
}

export function programmeEdition(s:State,production:string,version:number):Edition {
  const current=s.editions.find(v=>v.production===production&&v.version===version);
  check(current,'edition','找不到指定节目版本',404);
  return current;
}
