
import {strict as a} from 'node:assert';
import test from 'node:test';
import {reconcile,reconcileStage} from '../src/show/reconcile.js';
import {nowShowing} from '../src/bulletin/now.js';
import {bulletinAudit} from '../src/bulletin/review.js';
import {setUp} from './support.js';

test('同秒暂停和恢复都有单独凭据，终止时仍保留遗留提示',t=>{
  const f=setUp();
  t.after(()=>f.store.close());
  f.plan();
  f.open();
  f.ready();
  f.run('chief',120,'start',{},'first');
  f.run('tech',120,'cue',{cue:'lamp',action:'run'},'first');
  f.run('chief',123,'hold',{reason:'等一次现场指令'},'first');
  f.run('chief',123,'resume',{},'first');
  f.run('chief',125,'hold',{reason:'通道临时调整'},'first');
  f.run('chief',128,'resume',{},'first');
  f.run('chief',134,'end',{kind:'abort',reason:'进入人工退场'},'first');
  const actual=reconcile(f.store.state(),'first',145);
  a.equal(actual.timing.heldSeconds,3);
  a.equal(actual.timing.playingSeconds,11);
  a.equal(actual.timing.exitSeconds,11);
  a.deepEqual(actual.known.missingCritical,['screen']);
  a.equal(actual.known.completion,'abort');
  a.equal(actual.known.cleared,false);
  const shorter=reconcile(f.store.state(),'first',127);
  a.equal(shorter.known.ended,false);
  a.equal(shorter.known.completion,null);
  a.equal(shorter.known.currentHeadcount,null);
  a.equal(shorter.timing.heldSeconds,2);
  const view=nowShowing(f.store.state(),145);
  a.equal(view.slots[0].state,'clearance');
  a.equal(view.slots[0].canEnter,false);
  a.equal(bulletinAudit(f.store.state(),1).consistent,true);
  f.run('chief',146,'clear',{basis:'确认零人且已复位'},'first');
  a.equal(nowShowing(f.store.state(),146).slots.some(x=>x.id==='first'),false);
  const rollup=reconcileStage(f.store.state(),'hall',121,131,150);
  a.equal(rollup.active.length,1);
  a.equal(rollup.seconds,10);
  a.equal(rollup.heldSeconds,3);
});

test('请求使用从前的现场时刻时，失败不能推进版本或事件',t=>{
  const f=setUp();
  t.after(()=>f.store.close());
  f.plan();
  f.open();
  const rev=f.store.state().revision;
  const before=f.store.events(0,50);
  f.fails(()=>f.run('aud',99,'headcount',{kind:'in',quantity:1},'first'),'clock');
  a.equal(f.store.state().revision,rev);
  a.equal(f.store.state().turns[0].ticketedIn,0);
  a.deepEqual(f.store.events(0,50),before);
});
