
import {strict as a} from 'node:assert';
import test from 'node:test';
import {audienceReport,bulletinAudit} from '../src/bulletin/review.js';
import {deviceIssue,gate} from '../src/show/readiness.js';
import {equipmentBoard,equipmentQuestion} from '../src/show/equipment.js';
import {incidentReport,compareIncidents} from '../src/show/incident.js';
import {handoverBoard} from '../src/show/handover.js';
import {evidenceForPack} from '../src/show/pack.js';
import {workload} from '../src/show/workload.js';
import {setUp} from './support.js';

test('入场拒绝可追查，计数与同场身份保护实际进出',t=>{
  const f=setUp();
  t.after(()=>f.store.close());
  f.plan();
  f.open();
  a.equal(f.run('aud',101,'headcount',{kind:'in',quantity:29},'first').inside,29);
  const denied=f.run('aud',102,'headcount',{kind:'in',quantity:2},'first');
  a.equal(denied.accepted,false);
  a.equal(denied.reason,'capacity');
  f.fails(()=>f.run('aud2',103,'headcount',{kind:'out',quantity:1},'first'),'staff');
  f.fails(()=>f.run('aud',104,'headcount',{kind:'out',quantity:30},'first'),'underflow');
  a.equal(f.run('aud',105,'headcount',{kind:'out',quantity:2},'first').inside,27);
  const report=audienceReport(f.store.state(),'first');
  a.deepEqual(report.counts,{in:29,out:2,stillInside:27,denied:2,fullyClear:false});
});

test('素材确认必须基于当前场次，撤回后需要真实重新确认',t=>{
  const f=setUp();
  t.after(()=>f.store.close());
  f.plan();
  f.open();
  f.ready();
  const s=f.store.state();
  a.equal(gate(s,s.turns[0]).ready,true);
  f.run('chief',101,'withdraw',{phase:'content',reason:'馆方要求重核'},'first');
  a.equal(evidenceForPack(f.store.state(),'first').clear,false);
  f.fails(()=>f.run('chief',120,'start',{},'first'),'not-ready');
  f.fails(()=>f.run('chief',121,'attest',{phase:'content',edition:2,pack:'pack-2',description:'另版'},'first'),'pack-version');
  f.fails(()=>f.run('tech',122,'attest',{phase:'content',edition:1,pack:'pack-1',description:'仅技术试放'},'first'),'pack-role');
  f.run('chief',123,'attest',{phase:'content',edition:1,pack:'pack-1',description:'根据现行素材再确认'},'first');
  a.equal(evidenceForPack(f.store.state(),'first').prior,3);
  a.equal(evidenceForPack(f.store.state(),'first').withdrawals,1);
  f.run('chief',124,'start',{},'first');
  a.equal(f.store.state().turns[0].actualStart,124);
});

test('前置与时点、略过和正常结束分别拒绝不合法操作',t=>{
  const f=setUp();
  t.after(()=>f.store.close());
  f.plan();
  f.open();
  f.ready();
  f.run('chief',120,'start',{},'first');
  f.fails(()=>f.run('tech',121,'cue',{cue:'screen',action:'run'},'first'),'cue-prerequisite');
  f.run('tech',121,'cue',{cue:'lamp',action:'run'},'first');
  f.fails(()=>f.run('tech',122,'cue',{cue:'screen',action:'run'},'first'),'cue-early');
  f.fails(()=>f.run('tech',135,'cue',{cue:'screen',action:'skip',note:'不要'},'first'),'critical');
  f.fails(()=>f.run('chief',135,'end',{kind:'complete'},'first'),'unfinished');
  f.run('tech',135,'cue',{cue:'voice',action:'skip',note:'现场由场务口述'},'first');
  f.run('tech',135,'cue',{cue:'screen',action:'run'},'first');
  f.fails(()=>f.run('tech',135,'cue',{cue:'screen',action:'run'},'first'),'cue-repeat');
  f.run('chief',145,'end',{kind:'complete'},'first');
  f.fails(()=>f.run('chief',150,'clear',{basis:'已经扫场'},'first'),'turn-time');
  f.run('chief',157,'clear',{basis:'重复巡视，确认空台'},'first');
  a.equal(bulletinAudit(f.store.state(),1).consistent,true);
});

test('仅影响有未办必需提示的场次，修复前后可看真实故障区间',t=>{
  const f=setUp();
  t.after(()=>f.store.close());
  f.plan();
  f.open();
  f.ready();
  f.run('chief',120,'start',{},'first');
  f.run('tech',120,'cue',{cue:'lamp',action:'run'},'first');
  const optional=f.run('tech',122,'trouble',{id:'old-lamp',device:'light',basis:'灯已使用后异常'});
  a.deepEqual(optional.held,[]);
  const critical=f.run('tech',123,'trouble',{id:'projector-fault',device:'projector',basis:'提示还未办'});
  a.deepEqual(critical.held,['first']);
  a.equal(deviceIssue(f.store.state(),'projector')?.id,'projector-fault');
  f.run('chief',130,'repair',{id:'projector-fault',resolution:'已复测'});
  f.fails(()=>f.run('chief',131,'resume',{},'first'),'not-ready');
  f.run('tech',132,'check',{kind:'device',key:'projector'},'first');
  f.run('chief',132,'resume',{},'first');
  const facts=incidentReport(f.store.state(),'projector-fault',133);
  a.equal(facts.observedDuration,7);
  a.equal(facts.affected[0].atPause,true);
  a.deepEqual(facts.affected[0].stillPending,['screen']);
  a.equal(compareIncidents(f.store.state(),'projector',125,140,140).unavailableSeconds,5);
  const board=equipmentBoard(f.store.state(),100,350);
  a.equal(board.devices.find(d=>d.id==='light')?.status,'fault');
  const question=equipmentQuestion(f.store.state(),'second','projector');
  a.equal(question.typed,true);
  a.equal(question.occupiedBy,'first');
});

test('旧交接在实际人数变化后不能继续确认，工时按实际签到口径回读',t=>{
  const f=setUp();
  t.after(()=>f.store.close());
  f.plan();
  f.open();
  f.ready();
  f.run('chief',103,'handoff',{id:'early',next:'second',reason:'准备留交接备注'},'first');
  f.run('aud',104,'headcount',{kind:'in',quantity:2},'first');
  f.fails(()=>f.run('tech',104,'receive',{id:'early',confirmation:'observed'},'first'),'handover-stale');
  const note=f.run('chief',105,'handoff',{id:'late',next:'second',reason:'调整交接数字'},'first');
  a.equal(note.current.inside,2);
  f.run('tech',106,'receive',{id:'late',confirmation:'observed'},'first');
  const board=handoverBoard(f.store.state(),'first');
  a.equal(board.confirmed,1);
  a.equal(board.stale,1);
  const labor=workload(f.store.state(),'aud',90,150,107);
  a.equal(labor.bookings[0].checkedAt,100);
  a.equal(labor.observedSeconds,7);
  a.ok(labor.plannedSeconds>labor.observedSeconds);
});
