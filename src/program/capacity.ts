
import {check,count,distinct,find,key,keys,list,shape,time} from '../domain/input.js';
import type {Device,Slot,Stage,State,Turn} from '../domain/model.js';
import {programmeEdition} from '../domain/registry.js';

export interface Reservation {
  subject:string;
  resource:string;
  start:number;
  end:number;
  kind:'stage'|'entry'|'device'|'crew';
}

export interface Clash {
  resource:string;
  first:string;
  second:string;
  starts:number;
  ends:number;
}

function binding(raw:unknown):Slot['equipment'][number] {
  const d=shape(raw,['cue','device']);
  return {cue:key(d.cue,'提示'),device:key(d.device,'设备')};
}

export function readSlot(raw:unknown):Slot {
  const d=shape(raw,['id','production','version','stage','starts','admission','capacity','crew','equipment']);
  const starts=time(d.starts,'开演时间');
  const admission=time(d.admission,'入场时间');
  check(admission<=starts&&starts-admission<=7200,'admission','开放入场不晚于开演，最多提前两小时',400);
  return {
    id:key(d.id,'场次'),
    production:key(d.production,'节目'),
    version:count(d.version,'版本',1,1000000),
    stage:key(d.stage,'舞台'),
    starts,admission,
    capacity:count(d.capacity,'场次人数',1,1000),
    crew:keys(d.crew,'场务',1,15),
    equipment:distinct(list(d.equipment,'设备安排',0,100,binding),e=>e.cue,'同一提示的设备'),
  };
}

export function verifySlot(s:State,slot:Slot) {
  const stage=find(s.stages,slot.stage,'舞台');
  const programme=programmeEdition(s,slot.production,slot.version);
  check(programme.stageKind===stage.kind,'stage-kind','舞台类型与锁定节目不相容：'+slot.id);
  check(slot.capacity<=stage.audienceCap,'audience-cap','场次超过舞台人数限额：'+slot.id);
  check(slot.crew.length>=programme.minimumCrew,'crew','场务人数不足：'+slot.id);
  const workers=slot.crew.map(id=>find(s.workers,id,'场务'));
  check(workers.some(w=>w.role==='operator'),'operator','场次需要操作人员：'+slot.id);
  check(workers.some(w=>w.role==='desk'),'desk','场次需要入场查验人员：'+slot.id);
  const byCue=new Map(programme.cues.map(c=>[c.id,c]));
  for (const cue of programme.cues) {
    check(stage.supported.includes(cue.kind),'cue-stage','台型不支持该提示：'+cue.id);
    if (cue.critical && cue.kind!=='movement' && cue.kind!=='narration') {
      check(slot.equipment.some(e=>e.cue===cue.id),'equipment','必办提示未安排设备：'+cue.id);
    }
  }
  const devices:Device[]=[];
  for (const e of slot.equipment) {
    const cue=byCue.get(e.cue);
    const device=find(s.devices,e.device,'设备');
    check(cue && cue.kind===device.kind && device.stages.includes(stage.id),'equipment',
      '设备与舞台或提示不相容：'+e.device);
    if (!devices.some(d=>d.id===device.id)) devices.push(device);
  }
  return {stage,programme,devices};
}

function intervalEnd(turn:Turn|null,planned:number,stage:Stage) {
  if (!turn) return planned;
  if (turn.status==='cancelled' && turn.actualEnd===null) return turn.changedAt;
  if (turn.status==='closed') return turn.changedAt;
  if (turn.status==='clearance') return Math.max(planned,turn.changedAt+stage.turnSeconds);
  if (turn.status==='live'||turn.status==='held') {
    const duration=turn.edition.duration;
    return Math.max(planned,(turn.actualStart??turn.changedAt)+duration+stage.turnSeconds,
      turn.changedAt+stage.turnSeconds);
  }
  return Math.max(planned,turn.changedAt+stage.turnSeconds);
}

export function reservations(s:State,slot:Slot,turn:Turn|null=null):Reservation[] {
  const {stage,programme,devices}=verifySlot(s,slot);
  const end=intervalEnd(turn,slot.starts+programme.duration+stage.turnSeconds,stage);
  const from=slot.admission;
  if (end<=from) return [];
  const out:Reservation[]=[
    {subject:slot.id,kind:'stage',resource:stage.id,start:from,end},
    {subject:slot.id,kind:'entry',resource:stage.entrance,start:from,end:Math.max(from+1,turn?.actualStart??slot.starts)},
    ...slot.crew.map(id=>({subject:slot.id,kind:'crew' as const,resource:id,start:from,end})),
  ];
  for (const device of devices) {
    out.push({
      subject:slot.id,
      kind:'device',
      resource:device.id,
      start:Math.max(0,from-device.setupSeconds),
      end:end+device.removeSeconds,
    });
  }
  return out;
}

export function collisions(items:readonly Reservation[]):Clash[] {
  const groups=new Map<string,Reservation[]>();
  for (const r of items) {
    if (r.start>=r.end) continue;
    const k=r.kind+':'+r.resource;
    const current=groups.get(k)??[];
    current.push(r);
    groups.set(k,current);
  }
  const results:Clash[]=[];
  for (const [resource,group] of groups) {
    group.sort((a,b)=>a.start-b.start||a.end-b.end||a.subject.localeCompare(b.subject,'en'));
    const previous:Reservation[]=[];
    for (const r of group) {
      for (let i=previous.length-1;i>=0;i--) {
        const last=previous[i];
        if (last.end<=r.start) previous.splice(i,1);
        else if (last.subject!==r.subject) {
          results.push({
            resource,first:last.subject,second:r.subject,
            starts:r.start,ends:Math.min(last.end,r.end),
          });
        }
      }
      previous.push(r);
    }
  }
  return results;
}

export function evaluateSchedule(s:State,slots:Slot[]) {
  const live=new Map(s.turns.map(t=>[t.slot.id,t]));
  const deficits:{id:string;detail:string}[]=[];
  const bookings:Reservation[]=[];
  for (const slot of slots) {
    try {
      bookings.push(...reservations(s,slot,live.get(slot.id)??null));
    } catch (error) {
      deficits.push({id:slot.id,detail:error instanceof Error?error.message:String(error)});
    }
  }
  return {clashes:collisions(bookings),deficits,bookings};
}
