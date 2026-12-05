
import {check,choice,count,find,key,shape,string} from '../domain/input.js';
import {note,recent,type Context,type State,type Turn} from '../domain/model.js';
import {programmeEdition} from '../domain/registry.js';
import {selectSlot} from '../program/decide.js';
import {verifySlot} from '../program/capacity.js';
import {notify,optionalBody} from '../bulletin/feed.js';
import {deviceIssue,gate,inside,openTurns,pendingCues} from './readiness.js';
import {settlePromisesOnEnd,spareCommitted,transferSummary} from './transfer.js';

function publicEvent(s:State,ctx:Context,t:Turn,kind:Parameters<typeof notify>[2]['kind'],body:string) {
  notify(s,ctx,{kind,slot:t.slot.id,title:t.edition.label,body,programme:t.programme});
}

export function openAdmission(s:State,ctx:Context,raw:unknown) {
  const d=shape(raw,['slot','programme']);
  const slot=selectSlot(s,key(d.slot,'场次'));
  const current=recent(s);
  check(d.programme===current.revision,'programme-changed','需按当前版本开门');
  check(ctx.at>=slot.admission&&ctx.at<slot.starts+1800,'time','当前时刻不能开放本场入场');
  check(!s.turns.some(v=>v.slot.id===slot.id),'opened','场次已开始办理');
  const setup=verifySlot(s,slot);
  for (const other of openTurns(s)) {
    const stage=find(s.stages,other.slot.stage,'舞台');
    check(other.slot.stage!==slot.stage,'stage-occupied','上场尚未真实清场');
    check(!other.slot.crew.some(c=>slot.crew.includes(c)),'crew-occupied','工作人员在另一场仍未释放');
    if (other.status==='admission'&&!other.admissionClosed) {
      check(stage.entrance!==setup.stage.entrance,'entry-occupied','入口仍服务另一场观众');
    }
    check(!other.slot.equipment.some(e=>setup.devices.some(v=>v.id===e.device)),
      'device-occupied','设备仍由另一场使用');
  }
  for (const previous of s.turns) {
    if (previous.status!=='closed') continue;
    for (const device of setup.devices) {
      if (!previous.slot.equipment.some(x=>x.device===device.id)) continue;
      check(ctx.at>=previous.changedAt+device.removeSeconds+device.setupSeconds,
        'device-reset','上场实际释放后仍需设备撤换与布置：'+device.id);
    }
  }
  const v:Turn={
    id:slot.id,programme:current.revision,slot,
    edition:programmeEdition(s,slot.production,slot.version),
    status:'admission',createdAt:ctx.at,changedAt:ctx.at,
    actualStart:null,actualEnd:null,ticketedIn:0,ticketedOut:0,
    admissionClosed:false,packLog:{proofs:[],withdrawals:[]},resumptions:[],checks:[],execution:[],interruptions:[],messages:[],denied:[],
  };
  s.turns.push(v);
  publicEvent(s,ctx,v,'admission','可以按指定入口入场');
  note(ctx,'open',v.id,{programme:v.programme});
  return v;
}

export function admission(s:State,ctx:Context,t:Turn,raw:unknown) {
  check(t.slot.crew.includes(ctx.actor.id),'staff','入口人员不在本场计划');
  const d=shape(raw,['kind','quantity']);
  const kind=choice(d.kind,['in','out'],'观众动向');
  const n=count(d.quantity,'人数',1,t.slot.capacity);
  check(t.status!=='closed'&&t.status!=='cancelled','run-state','本场已结束');
  if (kind==='out') {
    check(n<=inside(t),'underflow','退场数不能超过在场人数');
    t.ticketedOut+=n;
  } else {
    // 已答应留给转场观众的位置不能发给新观众：按承诺口径核容量。
    if (t.status!=='admission'||t.admissionClosed||spareCommitted(s,t.id)<n) {
      const reason=t.admissionClosed||t.status!=='admission'?'doors-closed':'capacity';
      t.denied.push({at:ctx.at,code:reason,quantity:n});
      note(ctx,'admission-denied',t.id,{reason,requested:n});
      return {accepted:false,reason,inside:inside(t)};
    }
    t.ticketedIn+=n;
  }
  note(ctx,'headcount',t.id,{kind,quantity:n,inside:inside(t)});
  return {accepted:true,inside:inside(t)};
}

// 暂停恢复后由负责人重新开放入口：仅开门准备中的场次可重新接纳新观众。
export function reopenAdmission(s:State,ctx:Context,t:Turn) {
  check(t.status==='admission','run-state','仅进场准备中的场次可重开入口');
  check(t.admissionClosed,'doors-open','入口当前处于开放状态');
  t.admissionClosed=false;
  t.changedAt=ctx.at;
  note(ctx,'admission-reopen',t.id,{spare:spareCommitted(s,t.id)});
  return {accepted:true,admissionClosed:t.admissionClosed,spare:spareCommitted(s,t.id)};
}

export function startShow(s:State,ctx:Context,t:Turn) {
  check(t.status==='admission','run-state','本场未处于开演准备');
  check(ctx.at>=t.slot.starts,'time','不早于已公布的开演时刻');
  const readiness=gate(s,t);
  check(readiness.ready,'not-ready','开演条件不足：'+readiness.lacking.join(', '));
  t.status='live';
  t.actualStart=ctx.at;
  t.admissionClosed=true;
  t.changedAt=ctx.at;
  publicEvent(s,ctx,t,'live','本场已开演');
  note(ctx,'start',t.id,{inside:inside(t),pack:t.edition.pack});
  return {status:t.status,inside:inside(t)};
}

export function dispatch(s:State,ctx:Context,t:Turn,raw:unknown) {
  const d=shape(raw,['cue','action'],['note']);
  const cue=find(t.edition.cues,key(d.cue,'提示'),'提示');
  const action=choice(d.action,['run','skip'],'提示动作');
  check(t.slot.crew.includes(ctx.actor.id),'staff','操作员不在本场计划');
  check(t.status==='live'&&t.actualStart!==null,'run-state','仅正在演出的场次可执行提示');
  check(!t.execution.some(v=>v.cue===cue.id),'cue-repeat','提示已处理');
  const known=new Map(t.execution.map(v=>[v.cue,v]));
  check(cue.after.every(id=>known.get(id)?.action==='run'),'cue-prerequisite','前置提示尚未执行');
  check(ctx.at-t.actualStart>=cue.at,'cue-early','未到提示时点');
  const reason=optionalBody(d.note,'说明');
  if (action==='skip') check(!cue.critical&&reason,'critical','关键提示不可略过，略过需原因');
  const device=t.slot.equipment.find(v=>v.cue===cue.id)?.device??null;
  if (action==='run'&&device) check(!deviceIssue(s,device),'device','当前设备不可用');
  const row={cue:cue.id,action,at:ctx.at,operator:ctx.actor.id,note:reason,device};
  t.execution.push(row);
  t.changedAt=ctx.at;
  note(ctx,'cue',t.id,row);
  return row;
}

export function pauseShow(s:State,ctx:Context,t:Turn,raw:unknown) {
  const d=shape(raw,['reason']);
  check(t.status==='live','run-state','仅已开演的场次可暂停');
  t.status='held';
  t.changedAt=ctx.at;
  const info={at:ctx.at,code:'manual',trouble:null,reason:string(d.reason,'暂停原因',400)};
  t.interruptions.push(info);
  publicEvent(s,ctx,t,'held','现场暂停，请听从场务安排');
  note(ctx,'hold',t.id,info);
  return {status:t.status};
}

export function resumeShow(s:State,ctx:Context,t:Turn) {
  check(t.status==='held','run-state','仅暂停场次可以恢复');
  const detail=gate(s,t);
  check(detail.ready,'not-ready','恢复条件不足：'+detail.lacking.join(', '));
  t.status='live';
  t.changedAt=ctx.at;
  t.resumptions.push({at:ctx.at,after:t.interruptions.length-1});
  publicEvent(s,ctx,t,'resumed','本场恢复演出');
  note(ctx,'resume',t.id,{pending:pendingCues(t).map(c=>c.id)});
  return {status:t.status};
}

export function endShow(s:State,ctx:Context,t:Turn,raw:unknown) {
  const d=shape(raw,['kind'],['reason']);
  const kind=choice(d.kind,['complete','abort'],'结束类型');
  check(['admission','live','held'].includes(t.status),'run-state','场次已经结束演出');
  if (kind==='complete') {
    check(t.status==='live','run-state','暂停或未开演不可正常结束');
    check(!pendingCues(t).some(c=>c.critical),'unfinished','还有未执行的关键提示');
  }
  const why=optionalBody(d.reason,'结束说明');
  check(kind==='complete'||why,'reason','终止前需要记录原因');
  t.status='clearance';
  t.changedAt=ctx.at;
  t.actualEnd=ctx.at;
  t.admissionClosed=true;
  settlePromisesOnEnd(s,ctx,t);
  t.messages.push({at:ctx.at,kind,body:why??'全部关键提示已办结',actor:ctx.actor.id});
  publicEvent(s,ctx,t,kind==='complete'?'completed':'cancelled',
    kind==='complete'?'本场结束，请依次离场':'本场终止，请依次离场');
  note(ctx,'end',t.id,{kind,inside:inside(t),reason:why});
  return {status:t.status,inside:inside(t)};
}

export function clearStage(s:State,ctx:Context,t:Turn,raw:unknown) {
  const d=shape(raw,['basis']);
  check(t.status==='clearance','run-state','仅进入清场后可确认');
  check(inside(t)===0,'occupants','现场仍有登记未离场人员');
  // 原场仍承诺接人时，即使一时没人也只能暂时关门，不能把舞台交给下一场。
  const pending=transferSummary(s,t.id).active;
  check(pending.length===0,'transfer-open','仍有未办结的转场/返回承诺，舞台不能释放');
  const justification=string(d.basis,'清场回执',400);
  const stage=find(s.stages,t.slot.stage,'舞台');
  check(ctx.at>=t.actualEnd!+stage.turnSeconds,'turn-time','尚在最低清场时间内');
  t.status='closed';
  t.changedAt=ctx.at;
  note(ctx,'clearance',t.id,{stage:stage.id,justification});
  return {status:t.status,releasedAt:t.changedAt};
}
