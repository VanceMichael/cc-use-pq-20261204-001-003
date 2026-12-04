
import {check,find} from '../domain/input.js';
import type {State,Turn} from '../domain/model.js';
import {inside} from './readiness.js';

interface StageInterval {
  start:number;
  end:number;
  phase:'before'|'playing'|'held'|'exit';
}

function phaseIntervals(turn:Turn,stop:number) {
  const parts:StageInterval[]=[];
  const play=turn.actualStart;
  const end=Math.min(stop,turn.actualEnd??stop);
  const add=(start:number,end:number,phase:StageInterval['phase'])=>{
    if (start<end) parts.push({start,end,phase});
  };
  add(turn.createdAt,Math.min(end,play??end),'before');
  if (play!==null&&play<end) {
    let current=play;
    for (const [i,interruption] of turn.interruptions.entries()) {
      if (interruption.at>=end) break;
      if (interruption.at<current) continue;
      add(current,interruption.at,'playing');
      const resume=turn.resumptions.find(r=>r.after===i);
      const attempted=resume?.at??end;
      const boundary=Math.min(end,attempted);
      add(interruption.at,boundary,'held');
      current=boundary;
    }
    add(current,end,'playing');
  }
  if (turn.actualEnd!==null) {
    const released=turn.status==='closed'?turn.changedAt:stop;
    add(turn.actualEnd,Math.min(released,stop),'exit');
  }
  return parts;
}

export function reconcile(state:State,slot:string,through:number) {
  const turn=find(state.turns,slot,'场次');
  check(through>=turn.createdAt,'range','截止时刻早于场次登记',400);
  const slices=phaseIntervals(turn,through);
  const limited=turn.execution.filter(e=>e.at<=through);
  const completed=new Set(limited.filter(e=>e.action==='run').map(v=>v.cue));
  const without=turn.edition.cues.filter(c=>c.critical&&!completed.has(c.id)).map(c=>c.id);
  const stage=state.stages.find(s=>s.id===turn.slot.stage)!;
  let occupied=0;
  let duration=0;
  let held=0;
  let exit=0;
  for (const item of slices) {
    const length=item.end-item.start;
    occupied+=length;
    if (item.phase==='playing') duration+=length;
    if (item.phase==='held') held+=length;
    if (item.phase==='exit') exit+=length;
  }
  const ended=turn.actualEnd!==null&&turn.actualEnd<=through;
  const historical=through<turn.changedAt;
  return {
    slot,programme:turn.programme,edition:turn.edition.version,
    through,stage:stage.id,
    timing:{
      plannedStart:turn.slot.starts,
      delayed:turn.actualStart!==null&&turn.actualStart<=through?turn.actualStart-turn.slot.starts:null,
      occupiedSeconds:occupied,playingSeconds:duration,heldSeconds:held,exitSeconds:exit,
      exceedsDuration:duration>turn.edition.duration,overrun:Math.max(0,duration-turn.edition.duration),
    },
    segments:slices,
    known:{
      ended,
      cleared:turn.status==='closed'&&turn.changedAt<=through,
      currentHeadcount:historical?null:inside(turn),
      missingCritical:without,
      completion:ended?(turn.messages.at(-1)?.kind??null):null,
    },
    cues:limited,
  };
}

export function reconcileStage(state:State,id:string,start:number,end:number,through:number) {
  check(start<end&&end-start<=86400*31&&end<=through,'range','统计区间不合法',400);
  const stage=find(state.stages,id,'舞台');
  const turns=state.turns.filter(t=>t.slot.stage===id&&t.createdAt<end);
  const active=turns.map(t=>reconcile(state,t.id,end)).map(brief=>({
    slot:brief.slot,programme:brief.programme,
    seconds:brief.segments.reduce((n,v)=>n+Math.max(0,v.end-Math.max(v.start,start)),0),
    held:brief.segments.filter(s=>s.phase==='held').reduce((n,v)=>n+Math.max(0,v.end-Math.max(v.start,start)),0),
    ended:brief.known.ended,completion:brief.known.completion,
  })).filter(t=>t.seconds>0);
  return {
    stage:{id:stage.id,name:stage.name},
    range:[start,end],active,
    seconds:active.reduce((n,t)=>n+t.seconds,0),
    heldSeconds:active.reduce((n,t)=>n+t.held,0),
  };
}
