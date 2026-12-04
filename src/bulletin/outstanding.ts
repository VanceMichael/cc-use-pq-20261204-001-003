
import {check,keys,shape} from '../domain/input.js';
import type {State,Notice} from '../domain/model.js';

export function outstanding(state:State,raw:unknown) {
  const d=shape(raw,['consumers'],['slots']);
  const labels=keys(d.consumers,'接收方',1,50);
  const slots=keys(d.slots??[],'场次',0,50);
  if (slots.length) {
    check(slots.every(id=>state.programmes.some(p=>p.slots.some(s=>s.id===id))),'slot','查找包含未知场次',404);
  }
  const messages=state.notices.filter(n=>!slots.length||slots.includes(n.slot));
  const confirmations=new Map(state.receipts.map(r=>[r.consumer,r.sequence]));
  const empty=():Record<Notice['kind'],number>=>({
    programme:0,admission:0,live:0,held:0,resumed:0,completed:0,cancelled:0,'schedule-change':0,
  });
  return {
    current:state.notices.at(-1)?.sequence??0,
    scope:slots,
    consumers:labels.map(name=>{
      const last=confirmations.get(name)??0;
      const pending=messages.filter(n=>n.sequence>last);
      const byKind=empty();
      for (const item of pending) byKind[item.kind]++;
      return {
        name,last,byKind,
        count:pending.length,first:pending[0]?.sequence??null,newest:pending.at(-1)?.sequence??null,
      };
    }),
  };
}
