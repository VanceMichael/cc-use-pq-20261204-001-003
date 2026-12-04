
import {check,find,sorted} from '../domain/input.js';
import type {Programme,Slot,State} from '../domain/model.js';
import {evaluateSchedule} from './capacity.js';
import {fingerprint} from '../store/json.js';

function fieldChanges(before:Slot,after:Slot) {
  return (Object.keys(before) as (keyof Slot)[]).filter(k=>fingerprint(before[k])!==fingerprint(after[k]));
}

function byId(programme:Programme) {
  return new Map(programme.slots.map(v=>[v.id,v]));
}

export function compareProgramme(state:State,before:number,after:number) {
  check(before<after,'revision-order','后版需大于前版',400);
  const a=state.programmes.find(p=>p.revision===before);
  const b=state.programmes.find(p=>p.revision===after);
  check(a&&b,'programme','找不到所选日程版本',404);
  const l=byId(a);
  const r=byId(b);
  const ids=sorted([...l.keys(),...r.keys()]);
  const entries=ids.map(id=>{
    const prev=l.get(id);
    const next=r.get(id);
    const changes=prev&&next?fieldChanges(prev,next):[];
    return {
      id,
      state:!prev?'added':!next?'removed':changes.length?'changed':'same',
      fields:changes,
      before:prev?{version:prev.version,stage:prev.stage,starts:prev.starts,admission:prev.admission}:null,
      after:next?{version:next.version,stage:next.stage,starts:next.starts,admission:next.admission}:null,
      notice:state.notices.filter(n=>n.programme>before&&n.programme<=after&&n.slot===id&&n.kind==='schedule-change')
        .map(n=>n.sequence),
    };
  });
  const affected=entries.filter(v=>v.state!=='same');
  return {
    before,after,same:ids.length-affected.length,changes:affected,
    published:{before:a.publishedAt,after:b.publishedAt},
    audience:{
      changedTime:affected.filter(e=>e.fields.includes('starts')||e.fields.includes('admission')).length,
      changedPlace:affected.filter(e=>e.fields.includes('stage')).length,
    },
  };
}

export function plannedResources(state:State,revision:number,lower:number,upper:number) {
  check(lower<upper&&upper-lower<=86400*31,'interval','区间须在一月内并且非空',400);
  const programme=state.programmes.find(p=>p.revision===revision);
  check(programme,'programme','找不到所选日程版本',404);
  const requests=programme.slots.map(v=>v.id);
  const isCurrent=state.programmes.at(-1)?.revision===revision;
  const withoutActual={...state,turns:[]};
  const report=evaluateSchedule(withoutActual,programme.slots);
  const visible=report.bookings.filter(r=>r.start<upper&&r.end>lower);
  const types=['stage','entry','device','crew'] as const;
  const entries=types.map(type=>{
    const selected=visible.filter(v=>v.kind===type);
    return {
      type,
      total:selected.reduce((n,v)=>n+Math.min(v.end,upper)-Math.max(v.start,lower),0),
      resources:sorted(selected.map(v=>v.resource)).map(id=>{
        const assigned=selected.filter(v=>v.resource===id);
        const label=type==='stage'?find(state.stages,id,'舞台').name:
          type==='device'?find(state.devices,id,'设备').name:id;
        return {
          id,label,
          plannedSeconds:assigned.reduce((n,v)=>n+Math.min(v.end,upper)-Math.max(v.start,lower),0),
          assignments:assigned.map(a=>({slot:a.subject,from:a.start,to:a.end})),
        };
      }),
    };
  });
  return {revision,isCurrent,scope:[lower,upper],deficits:report.deficits,conflicts:report.clashes,
    requests:requests.length,visibleSlots:sorted(visible.map(v=>v.subject)),resources:entries};
}
