
import {check,find} from '../domain/input.js';
import {recent,type State,type Turn} from '../domain/model.js';
import {collisions,reservations,verifySlot} from '../program/capacity.js';
import {deviceIssue,gate,inside,openTurns,pendingCues} from './readiness.js';
import {transferBoard} from './transfer.js';

function closed(t:Turn) {
  return t.status==='closed'||t.status==='cancelled';
}

export function turnOverview(state:State,id:string,at:number) {
  const t=find(state.turns,id,'场次');
  const ready=gate(state,t);
  const elapsed=t.actualStart===null?null:Math.max(0,(t.actualEnd??at)-t.actualStart);
  const prepared=new Map(t.execution.map(r=>[r.cue,r]));
  const cueStates=t.edition.cues.map(cue=>{
    const action=prepared.get(cue.id)??null;
    const waiting=cue.after.filter(parent=>prepared.get(parent)?.action!=='run');
    const device=t.slot.equipment.find(d=>d.cue===cue.id)?.device??null;
    const issue=device?deviceIssue(state,device)?.id??null:null;
    let availability='pending';
    if (action) availability=action.action==='skip'?'skipped':'done';
    else if (closed(t)||t.status==='clearance') availability='not-run';
    else if (t.status!=='live') availability='not-live';
    else if (issue) availability='device-fault';
    else if (waiting.length) availability='waiting-cue';
    else if (elapsed!==null&&elapsed>=cue.at) availability='ready';
    return {
      id:cue.id,title:cue.title,critical:cue.critical,
      planned:cue.at,actual:action?.at??null,waiting,device,issue,availability,
    };
  });
  const stage=find(state.stages,t.slot.stage,'舞台');
  return {
    id:t.id,programme:t.programme,programmeVersion:t.edition.version,pack:t.edition.pack,
    status:t.status,ready,elapsed,
    crowd:{inside:inside(t),in:t.ticketedIn,out:t.ticketedOut,capacity:t.slot.capacity,denied:t.denied},
    transfers:transferBoard(state,t.id,at),
    curtains:{openedAt:t.createdAt,startedAt:t.actualStart,endedAt:t.actualEnd,
      earliestClear:t.actualEnd===null?null:t.actualEnd+stage.turnSeconds,
      clearedAt:t.status==='closed'?t.changedAt:null},
    pendingCritical:pendingCues(t).filter(v=>v.critical).map(v=>v.id),
    interruptions:t.interruptions,
    coverage:cueStates,
  };
}

export function releaseForecast(state:State,slotId:string) {
  const current=recent(state);
  const future=find(current.slots,slotId,'当前场次');
  const setup=verifySlot(state,future);
  const opened=openTurns(state).filter(t=>t.id!==future.id);
  const blockers:{resource:string;run:string;status:string;remainingPeople:number}[]=[];
  const futureResources=new Set(reservations(state,future).map(i=>i.kind+':'+i.resource));
  for (const t of opened) {
    const booked=reservations(state,t.slot,t);
    for (const r of booked) {
      const resource=r.kind+':'+r.resource;
      if (!futureResources.has(resource)) continue;
      if (r.kind==='entry'&&(t.status!=='admission'||t.admissionClosed)) continue;
      blockers.push({resource,run:t.id,status:t.status,remainingPeople:inside(t)});
    }
  }
  const scenarios=[...opened.flatMap(t=>reservations(state,t.slot,t)),...reservations(state,future)];
  const clashes=collisions(scenarios).filter(c=>c.first===slotId||c.second===slotId);
  const service=setup.devices.flatMap(v=>{
    const fault=deviceIssue(state,v.id);
    return fault?[{device:v.id,id:fault.id,observedAt:fault.observedAt}]:[];
  });
  const prior=state.turns.find(t=>t.id===slotId);
  check(!prior||prior.programme<=current.revision,'run-version','场次版本大于当前排程',500);
  return {
    slot:slotId,programme:current.revision,alreadyOpened:Boolean(prior),canOccupy:!prior&&!blockers.length,
    blockers,clashes,service,
  };
}

export function operationsBrief(state:State,at:number) {
  const current=recent(state);
  const open=openTurns(state).map(t=>turnOverview(state,t.id,at));
  return {
    revision:state.revision,programme:current.revision,
    active:open,
    faults:state.troubles.filter(item=>item.resolvedAt===null),
    next:current.slots.filter(v=>!state.turns.some(t=>t.id===v.id)).sort((a,b)=>a.starts-b.starts)
      .slice(0,12).map(v=>releaseForecast(state,v.id)),
  };
}
