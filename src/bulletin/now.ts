
import {recent,type State} from '../domain/model.js';

export function nowShowing(s:State,at:number) {
  const programme=recent(s);
  const current=new Map(s.turns.map(t=>[t.slot.id,t]));
  const titles=new Map(s.editions.map(e=>[e.production+':'+e.version,e.label]));
  const stages=new Map(s.stages.map(v=>[v.id,v.name]));
  const next=programme.slots.flatMap(slot=>{
    const run=current.get(slot.id);
    if (run?.status==='closed'||run?.status==='cancelled') return [];
    if (!run&&slot.starts+1200<at) return [];
    const state=run?.status??'scheduled';
    const latest=s.notices.filter(v=>v.slot===slot.id).at(-1);
    return [{
      id:slot.id,title:titles.get(slot.production+':'+slot.version),stage:stages.get(slot.stage),
      starts:slot.starts,admission:slot.admission,state,
      canEnter:state==='admission'&&!run?.admissionClosed,
      notice:latest?{sequence:latest.sequence,text:latest.body}:null,
    }];
  });
  return {
    programme:programme.revision,at,
    slots:next.sort((a,b)=>a.starts-b.starts||a.id.localeCompare(b.id,'en')),
  };
}
