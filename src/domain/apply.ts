
import {check,find,shape} from './input.js';
import {note,type Context,type State,type Turn,type WorkerRole} from './model.js';
import {acknowledge} from '../bulletin/feed.js';
import {activate,propose} from '../program/decide.js';
import {
  admission,clearStage,dispatch,endShow,openAdmission,pauseShow,reopenAdmission,resumeShow,startShow,
} from '../show/actions.js';
import {clearTrouble,markReady,reportTrouble} from '../show/readiness.js';
import {attestPack,withdrawPack} from '../show/pack.js';
import {offerHandover,acceptHandover} from '../show/handover.js';
import {
  cancelTransfer,checkInPeople,departPeople,expireTransfer,promiseTransfer,returnPeople,
} from '../show/transfer.js';
import type {Command} from '../store/store.js';

const targets={
  handoff:offerHandover,
  receive:acceptHandover,
  attest:attestPack,
  withdraw:withdrawPack,
  check:(s:State,c:Context,t:Turn,p:unknown)=>markReady(s,c,t,p),
  headcount:admission,
  reopen:(s:State,c:Context,t:Turn,p:unknown)=>{shape(p,[]);return reopenAdmission(s,c,t);},
  relay:promiseTransfer,
  depart:departPeople,
  checkin:checkInPeople,
  'transfer-return':returnPeople,
  'transfer-cancel':cancelTransfer,
  'transfer-expire':expireTransfer,
  start:(s:State,c:Context,t:Turn,p:unknown)=>{shape(p,[]);return startShow(s,c,t);},
  cue:dispatch,
  hold:pauseShow,
  resume:(s:State,c:Context,t:Turn,p:unknown)=>{shape(p,[]);return resumeShow(s,c,t);},
  end:endShow,
  clear:clearStage,
};

const actions={propose,activate,open:openAdmission,trouble:reportTrouble,repair:clearTrouble,ack:acknowledge};

const grants:Record<keyof typeof targets|keyof typeof actions,readonly WorkerRole[]>={
  propose:['planner'],
  activate:['manager'],
  open:['manager'],
  reopen:['manager'],
  handoff:['manager'],
  receive:['desk','operator'],
  attest:['manager','operator'],
  withdraw:['manager'],
  check:['manager','operator','desk'],
  headcount:['desk'],
  relay:['desk'],
  depart:['desk'],
  checkin:['desk'],
  'transfer-return':['desk'],
  'transfer-cancel':['desk'],
  'transfer-expire':['desk'],
  start:['manager'],
  cue:['operator'],
  hold:['manager'],
  resume:['manager'],
  end:['manager'],
  clear:['manager'],
  trouble:['manager','operator'],
  repair:['manager'],
  ack:['observer','desk'],
};

export function apply(s:State,c:Context,command:Command) {
  const type=command.type;
  check(Object.hasOwn(grants,type),'operation','场务动作不存在',404);
  const operation=type as keyof typeof grants;
  check(grants[operation].includes(c.actor.role),'role','该职务无权办理此操作',403);
  if (Object.hasOwn(targets,type)) {
    check(command.target,'target','场次号不能为空',400);
    const t=find(s.turns,command.target,'进行中的场次');
    const run=targets[type as keyof typeof targets];
    const output=run(s,c,t,command.args);
    if (!c.changes.length) note(c,'noop',t.id,{action:type});
    return output;
  }
  check(command.target===null,'target','此操作不需要场次号',400);
  return actions[type as keyof typeof actions](s,c,command.args);
}
