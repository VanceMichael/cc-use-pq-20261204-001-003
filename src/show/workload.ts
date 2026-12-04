
import {check,find} from '../domain/input.js';
import {recent,type State,type Turn} from '../domain/model.js';
import {reservations} from '../program/capacity.js';

interface Period {
  slot:string;
  stage:string;
  plannedStart:number;
  plannedEnd:number;
  actualStart:number|null;
  actualEnd:number|null;
  openedAt:number|null;
  checkedAt:number|null;
  status:string;
}

function intersection(a:number,b:number,lower:number,upper:number) {
  return Math.max(0,Math.min(b,upper)-Math.max(a,lower));
}

function aggregate(items:{start:number;end:number}[]) {
  let total=0;
  let latest=-1;
  for (const r of items.sort((a,b)=>a.start-b.start||a.end-b.end)) {
    const start=Math.max(latest,r.start);
    if (r.end>start) {
      total+=r.end-start;
      latest=r.end;
    }
  }
  return total;
}

function period(t:Turn|undefined,slot:string,stage:string,plannedStart:number,plannedEnd:number,staff:string):Period {
  const verified=t?.checks.find(item=>item.kind==='crew'&&item.key===staff);
  const ended=t?.status==='closed'||t?.status==='cancelled';
  return {
    slot,stage,plannedStart,plannedEnd,openedAt:t?.createdAt??null,
    checkedAt:verified?.at??null,actualStart:t?.actualStart??null,
    actualEnd:ended?t!.changedAt:null,status:t?.status??'pending',
  };
}

export function workload(state:State,worker:string,start:number,end:number,at:number) {
  check(start<end&&end-start<=86400*31,'period','需提交不超过一月的非空工时区间',400);
  const staff=find(state.workers,worker,'场务');
  const programme=recent(state);
  const selected:Period[]=[];
  const work:{start:number;end:number}[]=[];
  let promised=0;
  let notRecorded=0;
  for (const slot of programme.slots) {
    if (!slot.crew.includes(worker)) continue;
    const prior=state.turns.find(t=>t.id===slot.id);
    const booking=reservations(state,slot).find(r=>r.kind==='crew'&&r.resource===worker);
    if (!booking) continue;
    const scheduled=intersection(booking.start,booking.end,start,end);
    const item=period(prior,slot.id,slot.stage,booking.start,booking.end,worker);
    const done=item.checkedAt===null?0:intersection(item.checkedAt,item.actualEnd??at,start,end);
    if (!scheduled&&!done) continue;
    selected.push(item);
    promised+=scheduled;
    if (done&&item.checkedAt!==null) {
      work.push({start:Math.max(item.checkedAt,start),end:Math.min(item.actualEnd??at,end)});
    }
    if (item.checkedAt===null&&item.openedAt!==null) notRecorded++;
  }
  return {
    worker:staff.id,role:staff.role,revision:programme.revision,start,end,
    plannedSeconds:promised,observedSeconds:aggregate(work),missingSignIn:notRecorded,
    bookings:selected.sort((a,b)=>a.plannedStart-b.plannedStart),
  };
}
