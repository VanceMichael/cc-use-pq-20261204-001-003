
import {check,find,sorted} from '../domain/input.js';
import type {Device,State} from '../domain/model.js';
import {reservations} from '../program/capacity.js';
import {deviceIssue,openTurns,pendingCues} from './readiness.js';

function supported(d:Device,state:State) {
  return d.stages.map(id=>{
    const reference=find(state.stages,id,'舞台');
    return {
      id,name:reference.name,usable:reference.supported.includes(d.kind),
      entrance:reference.entrance,
    };
  });
}

export function equipmentBoard(state:State,lower:number,upper:number) {
  check(lower<upper&&upper-lower<=86400*7,'range','设备查询须在一周内且非空',400);
  const active=openTurns(state);
  const programme=state.programmes.at(-1)!;
  const assignments=programme.slots.flatMap(v=>reservations(state,v).filter(r=>
    r.kind==='device'&&r.start<upper&&r.end>lower));
  const devices=state.devices.map(d=>{
    const issue=deviceIssue(state,d.id);
    const ongoing=active.flatMap(turn=>{
      const cues=turn.slot.equipment.filter(e=>e.device===d.id).map(x=>x.cue);
      if (!cues.length) return [];
      const pending=pendingCues(turn).filter(c=>cues.includes(c.id));
      return [{
        slot:turn.id,status:turn.status,
        stage:turn.slot.stage,used:cues.filter(c=>turn.execution.some(e=>e.cue===c&&e.action==='run')),
        pending:pending.map(p=>p.id),critical:pending.filter(p=>p.critical).map(p=>p.id),
      }];
    });
    const promised=assignments.filter(a=>a.resource===d.id).sort((a,b)=>a.start-b.start);
    return {
      id:d.id,name:d.name,kind:d.kind,allowed:supported(d,state),
      status:issue?'fault':ongoing.length?'occupied':'available',
      issue:issue?.id??null,ongoing,promised,
      usedSlots:sorted([...ongoing.map(v=>v.slot),...promised.map(v=>v.subject)]),
    };
  });
  return {
    range:[lower,upper],programme:programme.revision,devices,
    count:{
      total:devices.length,
      faults:devices.filter(v=>v.status==='fault').length,
      occupied:devices.filter(v=>v.status==='occupied').length,
      available:devices.filter(v=>v.status==='available').length,
    },
  };
}

export function equipmentQuestion(state:State,slot:string,device:string) {
  const plan=state.programmes.at(-1)!;
  const row=find(plan.slots,slot,'场次');
  const d=find(state.devices,device,'设备');
  const stage=find(state.stages,row.stage,'舞台');
  const edition=state.editions.find(v=>v.production===row.production&&v.version===row.version)!;
  const scope=edition.cues.filter(c=>c.kind===d.kind).map(c=>({id:c.id,critical:c.critical}));
  const fault=deviceIssue(state,d.id);
  const occupying=openTurns(state).find(t=>t.slot.id!==slot&&t.slot.equipment.some(r=>r.device===device));
  return {
    programme:plan.revision,slot,device,typed:d.stages.includes(stage.id)&&stage.supported.includes(d.kind),
    covers:scope,alreadyAssigned:row.equipment.filter(v=>v.device===device).map(v=>v.cue),fault:fault?.id??null,
    occupiedBy:occupying?.id??null,
  };
}
