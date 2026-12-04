
import {check,find} from '../domain/input.js';
import {recent,type Edition,type State} from '../domain/model.js';
import {fingerprint} from '../store/json.js';

function fields(a:Edition,b:Edition) {
  const keys=['label','duration','stageKind','minimumCrew','pack'] as const;
  return keys.filter(k=>a[k]!==b[k]);
}

export function editionImpact(s:State,production:string,oldVersion:number,newVersion:number) {
  check(newVersion>oldVersion,'edition-order','比较时新版须大于旧版',400);
  const items=s.editions.filter(e=>e.production===production);
  const old=items.find(v=>v.version===oldVersion);
  const current=items.find(v=>v.version===newVersion);
  check(old&&current,'edition','找不到所选版本',404);
  const byKey=new Map(old.cues.map(c=>[c.id,c]));
  const byNew=new Map(current.cues.map(c=>[c.id,c]));
  const cues=[...new Set([...byKey.keys(),...byNew.keys()])].sort().map(id=>{
    const first=byKey.get(id);
    const second=byNew.get(id);
    return {
      id,
      from:first?{time:first.at,kind:first.kind,critical:first.critical}:null,
      to:second?{time:second.at,kind:second.kind,critical:second.critical}:null,
      state:!first?'new':!second?'removed':fingerprint(first)===fingerprint(second)?'same':'changed',
    };
  });
  return {
    production,oldVersion,newVersion,fields:fields(old,current),cues,
    adopted:recent(s).slots.filter(x=>x.production===production&&x.version===old.version).map(slot=>({
      id:slot.id,stage:slot.stage,compatible:find(s.stages,slot.stage,'舞台').kind===current.stageKind,
      crewSufficient:slot.crew.length>=current.minimumCrew,
      frozen:s.turns.some(t=>t.id===slot.id),
      lostBindings:slot.equipment.filter(b=>!byNew.has(b.cue)||byNew.get(b.cue)?.kind!==byKey.get(b.cue)?.kind).map(b=>b.cue),
    })),
  };
}
