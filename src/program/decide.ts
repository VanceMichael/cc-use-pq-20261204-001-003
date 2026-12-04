
import {check,count,distinct,find,key,list,shape,string} from '../domain/input.js';
import {note,recent,type Context,type Proposal,type Slot,type State} from '../domain/model.js';
import {evaluateSchedule,readSlot} from './capacity.js';
import {notify} from '../bulletin/feed.js';

import {fingerprint} from '../store/json.js';

const sameSlot=(a:Slot,b:Slot)=>fingerprint(a)===fingerprint(b);

function lockedChanges(state:State,slots:Slot[]) {
  const planned=new Map(slots.map(s=>[s.id,s]));
  const reasons:string[]=[];
  for (const turn of state.turns) {
    const replacement=planned.get(turn.slot.id);
    if (!replacement||!sameSlot(turn.slot,replacement)) reasons.push(turn.slot.id);
  }
  return reasons;
}

export function reviewPlan(state:State,proposal:Proposal) {
  const active=recent(state);
  const pinned=lockedChanges(state,proposal.slots);
  const plan=evaluateSchedule(state,proposal.slots);
  return {
    proposal:proposal.id,
    base:proposal.base,
    current:active.revision,
    stale:proposal.base!==active.revision,
    pinned,
    clashes:plan.clashes,
    deficits:plan.deficits,
    bookings:plan.bookings,
    eligible:!pinned.length&&!plan.clashes.length&&!plan.deficits.length&&proposal.base===active.revision,
  };
}

export function propose(state:State,ctx:Context,raw:unknown) {
  const d=shape(raw,['id','title','base','slots']);
  const id=key(d.id,'候选日程');
  const slots=distinct(list(d.slots,'场次',1,160,readSlot),s=>s.id,'场次');
  check(!state.proposals.some(p=>p.id===id),'proposal-duplicate','候选日程已存在');
  const base=count(d.base,'现行日程版本',0,Number.MAX_SAFE_INTEGER);
  check(base===recent(state).revision,'programme-changed','当前日程已更新');
  const candidate:Proposal={
    id,base,slots,title:string(d.title,'日程名称'),
    submittedBy:ctx.actor.id,state:'candidate',observedRevision:null,
  };
  const review=reviewPlan(state,candidate);
  state.proposals.push(candidate);
  note(ctx,'proposal',id,{base,slotCount:slots.length,observed:review.eligible});
  return {candidate,review};
}

function delta(old:Slot[],current:Slot[]) {
  const ids=new Set([...old.map(s=>s.id),...current.map(s=>s.id)]);
  return [...ids].sort().flatMap(id=>{
    const before=old.find(s=>s.id===id);
    const after=current.find(s=>s.id===id);
    if (before&&after&&sameSlot(before,after)) return [];
    return [{id,before,after}];
  });
}

export function activate(state:State,ctx:Context,raw:unknown) {
  const d=shape(raw,['id']);
  const draft=find(state.proposals,key(d.id,'待发日程'),'候选日程');
  check(draft.state==='candidate','proposal-state','只可处理待生效候选');
  check(draft.submittedBy!==ctx.actor.id,'independent-review','拟定者不能自己确认');
  const gate=reviewPlan(state,draft);
  check(!gate.stale,'programme-changed','当前日程已换版');
  check(!gate.pinned.length,'run-pinned','已开门或已发生场次不可改写：'+gate.pinned.join(', '));
  check(!gate.clashes.length,'collision','共享资源冲突：'+gate.clashes.map(c=>c.resource).join(', '));
  check(!gate.deficits.length,'contract','日程和资源说明不匹配：'+gate.deficits.map(v=>v.id).join(', '));
  const previous=recent(state);
  const revision=previous.revision+1;
  const changes=delta(previous.slots,draft.slots);
  const item={
    revision,title:draft.title,slots:draft.slots,
    publishedAt:ctx.at,publishedBy:ctx.actor.id,
  };
  state.programmes.push(item);
  draft.state='adopted';
  draft.observedRevision=revision;
  for (const other of state.proposals) {
    if (other.state==='candidate'&&other.base!==revision) other.state='outdated';
  }
  note(ctx,'adopt',draft.id,{revision,changes:changes.map(v=>v.id)});
  notify(state,ctx,{kind:'programme',slot:'all',title:item.title,body:'新一期节目安排已生效',programme:revision});
  for (const change of changes) {
    const action=change.before?(change.after?'时间或安排更新':'场次取消'):'新场次可查询';
    notify(state,ctx,{kind:'schedule-change',slot:change.id,title:item.title,body:action,programme:revision});
  }
  return {revision,changes:changes.map(v=>v.id)};
}

export function selectSlot(state:State,id:string):Slot {
  return find(recent(state).slots,id,'当前场次');
}
