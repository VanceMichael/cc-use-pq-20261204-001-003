
import {check,choice,find,key,shape,string} from '../domain/input.js';
import {note,type Context,type State,type Turn} from '../domain/model.js';

export type PackRole='content'|'technician';
export interface PackProof {
  phase:PackRole;
  inspector:string;
  at:number;
  edition:number;
  ordinal:number;
  pack:string;
  description:string;
}

export interface PackWithdrawal {
  inspector:string;
  phase:PackRole;
  at:number;
  reason:string;
  ordinal:number;
}

export interface PackLog {
  proofs:PackProof[];
  withdrawals:PackWithdrawal[];
}

function log(turn:Turn):PackLog {
  return turn.packLog;
}

function activeProof(turn:Turn,phase:PackRole) {
  const recent=log(turn).proofs.filter(v=>v.phase===phase).at(-1);
  const withdrawal=log(turn).withdrawals.filter(v=>v.phase===phase).at(-1);
  if (!recent|| (withdrawal&&withdrawal.ordinal>=recent.ordinal)) return null;
  return recent;
}

export function clearanceForPack(turn:Turn) {
  const production=turn.edition.production;
  const content=activeProof(turn,'content');
  const technical=activeProof(turn,'technician');
  const initialized=[content,technical].every(v=>v?.pack===turn.edition.pack&&v?.edition===turn.edition.version);
  const responsible=content!==null&&technical!==null&&content.inspector!==technical.inspector;
  return {
    production,edition:turn.edition.version,pack:turn.edition.pack,
    content,technical,clear:initialized&&responsible,
    prior:log(turn).proofs.length,withdrawals:log(turn).withdrawals.length,
  };
}

export function attestPack(_s:State,ctx:Context,t:Turn,raw:unknown) {
  const d=shape(raw,['phase','pack','edition','description']);
  const phase=choice(d.phase,['content','technician'],'素材复核类型');
  const claimed=key(d.pack,'素材包');
  check(t.status==='admission'||t.status==='held','run-state','只能进场准备或暂停时检查素材');
  check(t.edition.pack===claimed&&t.edition.version===d.edition,'pack-version','应核对实际场次冻结的素材版本');
  check((phase==='content'&&ctx.actor.role==='manager')||
    (phase==='technician'&&ctx.actor.role==='operator'&&t.slot.crew.includes(ctx.actor.id)),
    'pack-role','当前人员不能核定这类素材');
  const proof={
    phase,pack:claimed,edition:t.edition.version,inspector:ctx.actor.id,at:ctx.at,
    description:string(d.description,'核定说明',360),
    ordinal:log(t).proofs.length+log(t).withdrawals.length+1,
  };
  log(t).proofs.push(proof);
  note(ctx,'pack-attestation',t.id,proof);
  return clearanceForPack(t);
}

export function withdrawPack(_s:State,ctx:Context,t:Turn,raw:unknown) {
  const d=shape(raw,['phase','reason']);
  const phase=choice(d.phase,['content','technician'],'素材复核类型');
  check(t.status==='admission'||t.status==='held','run-state','只有进场准备和暂停期间可撤回核定');
  check(ctx.actor.role==='manager','pack-role','只有负责人可撤回核定');
  check(activeProof(t,phase),'pack-open','无有效核定可撤回');
  const row={
    phase,inspector:ctx.actor.id,at:ctx.at,reason:string(d.reason,'撤回原因',360),
    ordinal:log(t).proofs.length+log(t).withdrawals.length+1,
  };
  log(t).withdrawals.push(row);
  note(ctx,'withdraw-pack',t.id,row);
  return clearanceForPack(t);
}

export function evidenceForPack(s:State,slot:string) {
  const turn=find(s.turns,slot,'场次');
  const current=clearanceForPack(turn);
  return {
    ...current,
    proofs:turn.packLog.proofs,
    revocations:turn.packLog.withdrawals,
    started:turn.actualStart,
  };
}
