
import {check,count,key,shape,string} from '../domain/input.js';
import {note,recent,type Context,type Notice,type State} from '../domain/model.js';

export function notify(
  state:State,
  ctx:Context,
  notice:Omit<Notice,'sequence'|'at'>,
):Notice {
  const item={...notice,sequence:(state.notices.at(-1)?.sequence??0)+1,at:ctx.at};
  state.notices.push(item);
  note(ctx,'notice',item.slot,{sequence:item.sequence,kind:item.kind});
  return item;
}

export function acknowledge(state:State,ctx:Context,raw:unknown) {
  const d=shape(raw,['consumer','sequence']);
  const consumer=key(d.consumer,'接收方');
  check(ctx.actor.role!=='observer'||consumer===ctx.actor.id,'receipt-owner','观察员仅能确认自己的接收进度',403);
  const seq=count(d.sequence,'公开序号',1,Number.MAX_SAFE_INTEGER);
  check(state.notices.some(n=>n.sequence===seq),'notice','公开序号不存在',404);
  const receipt=state.receipts.find(r=>r.consumer===consumer);
  check(!receipt||seq>=receipt.sequence,'receipt-backward','接收方不能倒退已确认游标');
  if (receipt?.sequence===seq) return receipt;
  const current={consumer,sequence:seq,at:ctx.at};
  if (receipt) state.receipts[state.receipts.indexOf(receipt)]=current;
  else state.receipts.push(current);
  note(ctx,'receipt',consumer,{sequence:seq});
  return current;
}

export function feed(state:State,after:number,limit:number) {
  const page=state.notices.filter(n=>n.sequence>after).slice(0,limit);
  const newest=state.notices.at(-1)?.sequence??0;
  const cursor=page.at(-1)?.sequence??after;
  return {after,cursor,hasMore:cursor<newest,newest,items:page};
}

export function publicProgramme(state:State,revision?:number) {
  const current=revision===undefined?recent(state):state.programmes.find(p=>p.revision===revision);
  check(current,'programme','发布版本不存在',404);
  const stages=new Map(state.stages.map(x=>[x.id,x.name]));
  return {
    revision:current.revision,
    title:current.title,
    publishedAt:current.publishedAt,
    slots:current.slots.map(s=>({
      id:s.id,
      name:state.editions.find(e=>e.production===s.production&&e.version===s.version)!.label,
      stage:stages.get(s.stage),
      starts:s.starts,
      admission:s.admission,
      capacity:s.capacity,
    })),
  };
}

export function receiptCoverage(state:State,consumers:string[]) {
  const newest=state.notices.at(-1)?.sequence??0;
  return consumers.map(consumer=>{
    const r=state.receipts.find(x=>x.consumer===consumer);
    return {consumer,confirmed:r?.sequence??0,newest,pending:newest-(r?.sequence??0),at:r?.at??null};
  });
}

export function optionalBody(value:unknown,label:string):string|null {
  return value===null||value===undefined?null:string(value,label,360);
}
