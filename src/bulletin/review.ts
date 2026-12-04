
import {check,find,sorted} from '../domain/input.js';
import {recent,type Notice,type State,type Turn} from '../domain/model.js';

function entry(t:Turn) {
  const inside=t.ticketedIn-t.ticketedOut;
  return {
    in:t.ticketedIn,out:t.ticketedOut,stillInside:inside,
    denied:t.denied.reduce((n,v)=>n+v.quantity,0),
    fullyClear:t.status==='closed'&&inside===0,
  };
}

export function audienceReport(s:State,id:string) {
  const row=find(s.turns,id,'场次');
  const history=s.notices.filter(n=>n.slot===id&&n.kind!=='schedule-change');
  const receipts=s.receipts.map(r=>({
    consumer:r.consumer,
    latestNotice:history.filter(n=>n.sequence<=r.sequence).at(-1)?.sequence??null,
    awaiting:history.filter(n=>n.sequence>r.sequence).map(n=>n.sequence),
  }));
  const cancelled=row.messages.some(m=>m.kind==='abort');
  const counts=entry(row);
  return {
    slot:id,programme:row.programme,status:row.status,
    public:history.map(v=>({sequence:v.sequence,kind:v.kind,at:v.at})),
    lastNotice:history.at(-1)?.sequence??null,receipts,
    counts,cancelled,
    notes:{
      admissionClosed:row.admissionClosed,
      hadVisitors:row.ticketedIn>0,
      routeChanged:row.interruptions.length>0,
    },
  };
}

interface BroadcastCheck {
  slot:string;
  programme:number;
  missing:string[];
  counts:Record<string,number>;
  final:string|null;
}

function trail(notices:Notice[],t:Turn):BroadcastCheck {
  const relevant=notices.filter(n=>n.slot===t.id&&n.programme===t.programme&&n.kind!=='schedule-change');
  const counts:Record<string,number>=Object.create(null) as Record<string,number>;
  for (const message of relevant) counts[message.kind]=(counts[message.kind]??0)+1;
  const missing:string[]=[];
  if (counts.admission!==1) missing.push('admission');
  if (t.actualStart!==null&&counts.live!==1) missing.push('live');
  if (t.interruptions.length!==(counts.held??0)) missing.push('holds');
  if ((counts.resumed??0)>(counts.held??0)) missing.push('resumptions');
  const final=t.messages.at(-1)?.kind??null;
  if (final==='complete'&&counts.completed!==1) missing.push('completion');
  if (final==='abort'&&counts.cancelled!==1) missing.push('cancellation');
  return {slot:t.id,programme:t.programme,missing,counts,final};
}

export function bulletinAudit(s:State,revision:number) {
  const programme=s.programmes.find(p=>p.revision===revision);
  check(programme,'programme','发布版本不存在',404);
  const fromPrevious=s.programmes.find(p=>p.revision===revision-1);
  const history=s.notices.filter(n=>n.programme===revision);
  const subjects=sorted(history.filter(n=>n.kind==='schedule-change').map(n=>n.slot));
  const old=new Set((fromPrevious?.slots??[]).map(v=>v.id));
  const current=new Set(programme.slots.map(v=>v.id));
  const updates=subjects.map(slot=>({
    slot,
    former:old.has(slot),
    active:current.has(slot),
    notices:history.filter(n=>n.kind==='schedule-change'&&n.slot===slot).map(n=>n.sequence),
  }));
  const details=s.turns.filter(t=>t.programme===revision).map(t=>trail(history,t));
  return {
    revision,
    current:recent(s).revision===revision,
    notices:history.length,
    first:history[0]?.sequence??null,
    last:history.at(-1)?.sequence??null,
    updates,
    attempts:details,
    consistent:details.every(x=>!x.missing.length),
  };
}
