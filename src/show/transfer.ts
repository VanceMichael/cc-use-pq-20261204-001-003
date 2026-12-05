
import {check,count,find,key,shape,string,time} from '../domain/input.js';
import {note,type Context,type State,type Turn} from '../domain/model.js';
import {inside} from './readiness.js';

// 一场观众临时转往另一场等候、并保留返回名额的凭据。
// 两侧入口分别确认“真正离开”（depart）与“真正到达”（checkin），
// 在确认到达之前，接收端只保留位置，场内人数仍按真正到达计算。
export type TransferState='promised'|'in-transit'|'settled'|'returned'|'cancelled'|'expired';

export interface Transfer {
  id:string;
  from:string;
  to:string;
  state:TransferState;
  quantity:number;          // 本次答应接待的总人数
  holdUntil:number;         // 返回名额保留到此时刻（或原场明确终止）
  reason:string;
  createdAt:number;
  createdBy:string;
  departed:number;          // 原场已确认真正离开的人数
  arrived:number;           // 接收场已确认真正到达的人数（同一批重复到达只入账一次）
  returned:number;          // 已返回原场的人数
  departedAt:number|null;
  arrivedAt:number|null;
  returnedAt:number|null;
  closedAt:number|null;     // 取消或过期的落定时刻
  closedBy:string|null;
}

// promised/in-transit/settled 均为仍可能返回或过期的活动态；
// 只有 returned/cancelled/expired 为落定终态。
const ended:ReadonlySet<TransferState>=new Set(['returned','cancelled','expired']);

function turn(state:State,id:string):Turn {
  return find(state.turns,id,'场次');
}

function crewOf(t:Turn,actor:string) {
  check(t.slot.crew.includes(actor),'staff','入口人员不在本场计划');
}

function openForPeople(t:Turn) {
  check(t.status!=='closed'&&t.status!=='cancelled','run-state','本场已结束，不再接待观众');
}

export function transferOf(state:State,id:string):Transfer {
  return find(state.transfers,id,'转场凭据');
}

// 针对某一场，汇总所有把该场作为原场或接收场的转场凭据。
export function transferSummary(state:State,slot:string) {
  const rows=state.transfers.filter(x=>x.from===slot||x.to===slot);
  const active=rows.filter(x=>!ended.has(x.state));
  // 在路上：已从原场确认离开、但尚未在接收场确认到达的人。
  const inTransit=active.reduce((n,x)=>n+(x.from===slot?Math.max(0,x.departed-x.arrived):0),0);
  // 仍可返回原场：已到达接收场、承诺仍有效，且人确实还在接收场（已按接收场规则离开的不能再返回）。
  const returnable=active.reduce((n,x)=>{
    if(x.from!==slot) return n;
    const remainingAtDestination=inside(turn(state,x.to));
    // 该凭据已到达而尚未返回的人数，不能超过接收场当前实际滞留人数。
    return n+Math.max(0,Math.min(x.arrived-x.returned,remainingAtDestination-x.returned));
  },0);
  // 接收端为已答应接待、但尚未真正到达的人保留的位置（含尚未出发与在路上）。
  const heldForArrival=active.reduce((n,x)=>n+(x.to===slot?x.quantity-x.arrived:0),0);
  // 原场为仍可返回的人保留的位置（与实际可返回人数一致）。
  const heldForReturn=returnable;
  return {rows,active,inTransit,returnable,heldForArrival,heldForReturn};
}

// 现场实际在场人数：真正进入、且未通过本入口登记离开的人。
// 在路上的人已从原场 ticketedOut，故不再计入原场；未确认到达前也不计入接收场。
export function present(state:State,slot:string):number {
  return inside(turn(state,slot));
}

// 按“现场实际在场”口径的可入场余量（原场清场、入口放新观众均使用此口径）。
export function sparePresent(state:State,slot:string):number {
  const t=turn(state,slot);
  return t.slot.capacity-inside(t);
}

// 按“承诺口径”的可再承诺余量：已预留的名额也要占容量，
// 避免把答应留给转场观众的座位发给新观众。
export function spareCommitted(state:State,slot:string):number {
  const t=turn(state,slot);
  const held=transferSummary(state,slot).heldForArrival;
  return t.slot.capacity-inside(t)-held;
}

function refreshState(x:Transfer) {
  if (ended.has(x.state)) return;
  if (x.returned>0&&x.returned>=x.arrived&&x.arrived>=x.quantity) x.state='returned';
  else if (x.arrived>=x.quantity) x.state='settled';
}

// 原场入口登记一笔转场承诺：接收端此时只留位置，人数不变化。
export function promiseTransfer(state:State,ctx:Context,t:Turn,raw:unknown) {
  crewOf(t,ctx.actor.id);
  openForPeople(t);
  const d=shape(raw,['id','to','quantity','holdUntil','reason']);
  const id=key(d.id,'转场编号');
  const to=key(d.to,'接收场次');
  check(!state.transfers.some(x=>x.id===id),'transfer','转场编号已经使用');
  const destination=turn(state,to);
  check(destination.id!==t.id,'transfer-route','不能转场到本场');
  openForPeople(destination);
  const n=count(d.quantity,'转场人数',1,t.slot.capacity);
  const holdUntil=time(d.holdUntil,'名额保留时刻');
  check(holdUntil>=ctx.at,'hold-time','保留时刻不能早于当前时刻');
  check(n<=inside(t),'underflow','转场人数不能超过现场实际在场人数');
  // 接收端按承诺口径预留：已在场人数加本次预留不能超过容量。
  check(spareCommitted(state,to)>=n,'capacity','接收场可用余量不足，无法保留名额');
  const entry:Transfer={
    id,from:t.id,to,state:'promised',quantity:n,holdUntil,
    reason:string(d.reason,'转场说明',380),
    createdAt:ctx.at,createdBy:ctx.actor.id,
    departed:0,arrived:0,returned:0,
    departedAt:null,arrivedAt:null,returnedAt:null,closedAt:null,closedBy:null,
  };
  state.transfers.push(entry);
  note(ctx,'transfer-promise',t.id,{id,to:entry.to,quantity:n,holdUntil});
  return {entry,board:transferBoard(state,t.id,ctx.at)};
}

// 原场入口确认真正离开：直到此刻才把人算作已清出。
export function departPeople(state:State,ctx:Context,t:Turn,raw:unknown) {
  crewOf(t,ctx.actor.id);
  const d=shape(raw,['id','quantity']);
  const x=transferOf(state,key(d.id,'转场编号'));
  check(x.from===t.id,'transfer-slot','该凭据不属于本场');
  check(x.state==='promised'||x.state==='in-transit','transfer-state','该转场已不能登记离开');
  check(ctx.at<=x.holdUntil,'hold-expired','返回名额保留时刻已过，请先办理过期或改道');
  const n=count(d.quantity,'离开人数',1,Number.MAX_SAFE_INTEGER);
  check(x.departed+n<=x.quantity,'transfer-quantity','离开人数超过转场名额');
  check(n<=inside(t),'underflow','离开人数不能超过现场实际在场人数');
  t.ticketedOut+=n;
  x.departed+=n;
  x.departedAt=ctx.at;
  x.state='in-transit';
  note(ctx,'transfer-depart',t.id,{id:x.id,quantity:n,inside:inside(t)});
  return {entry:x,board:transferBoard(state,t.id,ctx.at)};
}

// 接收场入口确认真正到达：只入账一次，重复到达不再增加人数。
export function checkInPeople(state:State,ctx:Context,t:Turn,raw:unknown) {
  crewOf(t,ctx.actor.id);
  openForPeople(t);
  const d=shape(raw,['id','quantity']);
  const x=transferOf(state,key(d.id,'转场编号'));
  check(x.to===t.id,'transfer-slot','该凭据不指向本场');
  check(x.state==='in-transit','transfer-state','该转场当前没有可确认到达的人');
  const n=count(d.quantity,'到达人数',1,Number.MAX_SAFE_INTEGER);
  check(x.arrived+n<=x.departed,'transfer-order','到达人数不能超过已从原场离开的人数');
  check(x.arrived+n<=x.quantity,'transfer-quantity','到达人数超过转场名额');
  check(inside(t)+n<=t.slot.capacity,'capacity','接收场现场人数将超过容量');
  t.ticketedIn+=n;
  x.arrived+=n;
  x.arrivedAt=ctx.at;
  refreshState(x);
  note(ctx,'transfer-checkin',t.id,{id:x.id,quantity:n,inside:inside(t)});
  return {entry:x,board:transferBoard(state,t.id,ctx.at)};
}

// 已到达接收场的人分批返回原场；原场入口确认重新进入，承诺名额逐次核减。
export function returnPeople(state:State,ctx:Context,t:Turn,raw:unknown) {
  crewOf(t,ctx.actor.id);
  openForPeople(t);
  const d=shape(raw,['id','quantity']);
  const x=transferOf(state,key(d.id,'转场编号'));
  check(x.from===t.id,'transfer-slot','该凭据的原场不是本场');
  check(!ended.has(x.state),'transfer-state','该转场已办结，不能返回');
  check(ctx.at<=x.holdUntil,'hold-expired','返回名额保留时刻已过');
  // 凭据名额与接收场实际仍在的人数取小：已按接收场规则离开的人不能再返回。
  const destination=turn(state,x.to);
  const remaining=inside(destination)-x.returned;
  const returnable=Math.max(0,Math.min(x.arrived-x.returned,remaining));
  check(returnable>0,'transfer-return','没有仍可返回的人');
  const n=count(d.quantity,'返回人数',1,Number.MAX_SAFE_INTEGER);
  check(n<=returnable,'transfer-quantity','返回人数超过仍可返回名额');
  check(inside(t)+n<=t.slot.capacity,'capacity','原场现场人数将超过容量');
  t.ticketedIn+=n;
  x.returned+=n;
  x.returnedAt=ctx.at;
  refreshState(x);
  note(ctx,'transfer-return',t.id,{id:x.id,quantity:n,inside:inside(t)});
  return {entry:x,board:transferBoard(state,t.id,ctx.at)};
}

// 一人（或一批）改主意：尚未离开则直接取消承诺；已在路上则按放弃返回处理。
export function cancelTransfer(state:State,ctx:Context,t:Turn,raw:unknown) {
  crewOf(t,ctx.actor.id);
  const d=shape(raw,['id']);
  const x=transferOf(state,key(d.id,'转场编号'));
  check(x.from===t.id,'transfer-slot','该凭据不属于本场');
  check(!ended.has(x.state),'transfer-state','该转场已办结');
  if (x.state==='promised') {
    x.state='cancelled';
  } else {
    check(ctx.at>x.holdUntil,'hold-expired','承诺仍在有效期内，不能作废弃销；可登记返回或等待过期');
    x.state='expired';
  }
  x.closedAt=ctx.at;
  x.closedBy=ctx.actor.id;
  note(ctx,'transfer-cancel',t.id,{id:x.id,state:x.state});
  return {entry:x,board:transferBoard(state,t.id,ctx.at)};
}

// 名额只保留到告知的时刻；过期后未到达/未返回的承诺全部失效。
export function expireTransfer(state:State,ctx:Context,t:Turn,raw:unknown) {
  crewOf(t,ctx.actor.id);
  const d=shape(raw,['id']);
  const x=transferOf(state,key(d.id,'转场编号'));
  check(x.from===t.id,'transfer-slot','该凭据不属于本场');
  check(!ended.has(x.state),'transfer-state','该转场已办结');
  check(ctx.at>x.holdUntil,'hold-time','尚未到告知的保留时刻');
  x.state='expired';
  x.closedAt=ctx.at;
  x.closedBy=ctx.actor.id;
  note(ctx,'transfer-expire',t.id,{id:x.id,holdUntil:x.holdUntil});
  return {entry:x,board:transferBoard(state,t.id,ctx.at)};
}

// 原场明确终止时，其所有仍有效的返回承诺即刻失效（舞台此后才能交给下一场）。
export function settlePromisesOnEnd(state:State,ctx:Context,t:Turn) {
  for (const x of state.transfers) {
    if (x.from!==t.id||ended.has(x.state)) continue;
    x.state='expired';
    x.closedAt=ctx.at;
    x.closedBy=ctx.actor.id;
    note(ctx,'transfer-expire',t.id,{id:x.id,reason:'原场终止'});
  }
}

export function transferBoard(state:State,slot:string,at:number) {
  const t=turn(state,slot);
  const summary=transferSummary(state,slot);
  const detail=state.transfers
    .filter(x=>x.from===slot||x.to===slot)
    .map(x=>({
      id:x.id,role:x.from===slot?'origin':'destination',counterpart:x.from===slot?x.to:x.from,
      state:x.state,quantity:x.quantity,holdUntil:x.holdUntil,
      departed:x.departed,arrived:x.arrived,returned:x.returned,
      expired:at>x.holdUntil&&!ended.has(x.state),
    }));
  return {
    slot,status:t.status,capacity:t.slot.capacity,
    present:inside(t),
    inTransit:summary.inTransit,
    returnable:summary.returnable,
    heldForArrival:summary.heldForArrival,
    heldForReturn:summary.heldForReturn,
    sparePresent:sparePresent(state,slot),
    spareCommitted:spareCommitted(state,slot),
    transfers:detail,
  };
}
