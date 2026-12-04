
import {check,choice,find,key,shape,string} from '../domain/input.js';
import {note,recent,type Context,type State,type Turn} from '../domain/model.js';
import {reservations} from '../program/capacity.js';
import {fingerprint} from '../store/json.js';
import {deviceIssue,gate,inside,pendingCues} from './readiness.js';

export interface Handover {
  id:string;
  slot:string;
  next:string;
  state:'pending'|'confirmed';
  programme:number;
  createdAt:number;
  enteredBy:string;
  reason:string;
  deltaHash:string;
  acknowledgedAt:number|null;
  acknowledgedBy:string|null;
}

function compared(s:State,t:Turn,nextId:string) {
  const schedule=recent(s);
  const next=find(schedule.slots,nextId,'后续场次');
  check(next.starts>t.slot.starts,'handover-order','接班应是开始计划更晚的场次');
  const old=reservations(s,t.slot);
  const future=reservations(s,next);
  const mine=new Map(old.map(r=>[r.kind+':'+r.resource,r]));
  const shared=future.filter(r=>mine.has(r.kind+':'+r.resource)).map(r=>({
    kind:r.kind,resource:r.resource,
    plannedFree:mine.get(r.kind+':'+r.resource)!.end,
    nextNeed:r.start,
  }));
  check(shared.length>0,'unrelated','所选后续场次没有共同场务资源');
  const critical=pendingCues(t).filter(c=>c.critical).map(c=>c.id);
  const devices=shared.filter(r=>r.kind==='device').map(r=>({
    device:r.resource,fault:deviceIssue(s,r.resource)?.id??null,
  }));
  return {
    from:t.id,to:next.id,programme:schedule.revision,
    status:t.status,inside:inside(t),clearAt:t.status==='closed'?t.changedAt:null,
    shared,devices,pending:critical,
    nextStaff:next.crew,
  };
}

function hash(d:ReturnType<typeof compared>) {
  return fingerprint({
    from:d.from,to:d.to,programme:d.programme,status:d.status,inside:d.inside,clearAt:d.clearAt,
    shared:d.shared,devices:d.devices,pending:d.pending,nextStaff:d.nextStaff,
  });
}

export function offerHandover(s:State,c:Context,t:Turn,raw:unknown) {
  const d=shape(raw,['id','next','reason']);
  const id=key(d.id,'交接编号');
  const next=key(d.next,'接班场次');
  const reason=string(d.reason,'交接说明',380);
  check(!s.handovers.some(v=>v.id===id),'handover','交接编号已经使用');
  const current=compared(s,t,next);
  const entry:Handover={
    id,slot:t.id,next,state:'pending',programme:current.programme,
    createdAt:c.at,enteredBy:c.actor.id,reason,deltaHash:hash(current),
    acknowledgedAt:null,acknowledgedBy:null,
  };
  s.handovers.push(entry);
  note(c,'handover',t.id,{id,next});
  return {entry,current};
}

export function acceptHandover(s:State,c:Context,t:Turn,raw:unknown) {
  const d=shape(raw,['id','confirmation']);
  const entry=find(s.handovers,key(d.id,'交接编号'),'交接');
  check(entry.slot===t.id,'handover-slot','该凭单属于另一场次');
  check(entry.state==='pending','handover','交接已经确认');
  const mark=choice(d.confirmation,['observed'],'确认方式');
  const current=compared(s,t,entry.next);
  check(current.nextStaff.includes(c.actor.id),'handover-staff','需后续场次实际值守人员确认');
  check(entry.enteredBy!==c.actor.id,'handover-review','同一人不能代办两侧');
  check(hash(current)===entry.deltaHash,'handover-stale','场次或接班状态变化，请重新发出交接');
  entry.state='confirmed';
  entry.acknowledgedBy=c.actor.id;
  entry.acknowledgedAt=c.at;
  note(c,'handover-confirm',t.id,{id:entry.id,confirmation:mark});
  return {entry,current};
}

export function handoverBoard(s:State,slot:string) {
  const t=find(s.turns,slot,'场次');
  const transfers=s.handovers.filter(v=>v.slot===slot||v.next===slot).map(h=>{
    const from=find(s.turns,h.slot,'交出场次');
    const stillScheduled=recent(s).slots.some(v=>v.id===h.next);
    if (!stillScheduled) return {entry:h,valid:false,current:null};
    let update:ReturnType<typeof compared>|null=null;
    try {
      update=compared(s,from,h.next);
    } catch {
      return {entry:h,valid:false,current:null};
    }
    return {entry:h,valid:hash(update)===h.deltaHash,current:update};
  });
  const ready=gate(s,t);
  return {
    slot,status:t.status,transfers,
    confirmed:transfers.filter(x=>x.valid&&x.entry.state==='confirmed').length,
    pending:transfers.filter(x=>x.valid&&x.entry.state==='pending').length,
    stale:transfers.filter(x=>!x.valid).length,
    preparation:ready.lacking,
  };
}
