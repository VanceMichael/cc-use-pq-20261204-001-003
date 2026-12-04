
import {strict as a} from 'node:assert';
import test from 'node:test';
import {alternatives} from '../src/program/options.js';
import {programmeEdition,readRegistry} from '../src/domain/registry.js';
import {publicProgramme} from '../src/bulletin/feed.js';
import {editionImpact} from '../src/program/edition-impact.js';
import {compareProgramme,plannedResources} from '../src/program/audit.js';
import {releaseForecast} from '../src/show/overview.js';
import {registry,setUp,slot} from './support.js';

test('日程批准与候选分离，错误作者和过期候选会得到独立结果',t=>{
  const f=setUp();
  t.after(()=>f.store.close());
  f.run('sched',10,'propose',{id:'one',title:'甲',base:0,slots:[slot()]});
  f.run('sched',11,'propose',{id:'two',title:'乙',base:0,slots:[slot('first',180)]});
  a.equal(publicProgramme(f.store.state()).slots.length,0);
  f.fails(()=>f.run('sched',12,'activate',{id:'one'}),'role');
  f.run('chief',12,'activate',{id:'one'});
  a.equal(publicProgramme(f.store.state()).slots[0].starts,120);
  a.equal(f.store.state().proposals.find(x=>x.id==='two')?.state,'outdated');
  f.fails(()=>f.run('chief',13,'activate',{id:'two'}),'proposal-state');
  a.deepEqual(publicProgramme(f.store.state(),0).slots,[]);
  a.equal(f.store.state().programmes.length,2);
});

test('不同舞台共用入口时仍不能在同一秒接待两队，设备也独立占用',t=>{
  const f=setUp();
  t.after(()=>f.store.close());
  const one=slot();
  const two=slot('second',119,'side',['aud2','tech2']);
  const result=f.run('sched',10,'propose',{id:'bad',base:0,title:'冲突日程',slots:[one,two]});
  a.equal(result.review.eligible,false);
  a.ok(result.review.clashes.some((x:any)=>x.resource==='entry:foyer'));
  a.ok(result.review.clashes.some((x:any)=>x.resource==='device:light'));
  a.ok(!result.review.clashes.some((x:any)=>x.resource==='stage:hall'));
  const rev=f.store.state().revision;
  f.fails(()=>f.run('chief',11,'activate',{id:'bad'}),'collision');
  a.equal(f.store.state().revision,rev);
  a.equal(f.store.state().notices.length,0);
});

test('不可用设备或上错台型时只有候选意见，现行日程未变',t=>{
  const f=setUp();
  t.after(()=>f.store.close());
  const edited=slot('first',120,'annex');
  edited.equipment[0].device='light';
  const x=f.run('sched',10,'propose',{id:'wrong',base:0,title:'候选',slots:[edited]});
  a.ok(x.review.deficits[0].detail.includes('设备'));
  a.equal(x.review.eligible,false);
  f.fails(()=>f.run('chief',11,'activate',{id:'wrong'}),'contract');
  a.equal(f.store.state().programmes.length,1);
});

test('已进场的版本冻结，其他场次可重排并逐次回查公告',t=>{
  const f=setUp();
  t.after(()=>f.store.close());
  f.plan();
  f.open();
  const same=f.run('sched',101,'propose',{id:'same',base:1,title:'换下一场',slots:[slot(),slot('second',310)]});
  a.equal(same.review.eligible,true);
  f.run('chief',102,'activate',{id:'same'});
  const current=publicProgramme(f.store.state());
  a.equal(current.revision,2);
  a.equal(current.slots[1].starts,310);
  a.equal(publicProgramme(f.store.state(),1).slots[1].starts,300);
  const info=compareProgramme(f.store.state(),1,2);
  a.equal(info.same,1);
  a.equal(info.changes[0].id,'second');
  a.deepEqual(info.changes[0].fields,['admission','starts']);
  a.equal(info.changes[0].notice.length,1);
  const enforced=f.run('sched',103,'propose',{id:'new',base:2,title:'不可接管',
    slots:[slot('first',120,'hall',['aud','tech'],2),slot('second',310)]});
  a.deepEqual(enforced.review.pinned,['first']);
  f.fails(()=>f.run('chief',104,'activate',{id:'new'}),'run-pinned');
  a.equal(f.store.state().turns[0].edition.version,1);
  const variants=editionImpact(f.store.state(),'puppet',1,2);
  a.deepEqual(variants.adopted[0].lostBindings,['screen']);
  a.equal(variants.adopted[0].frozen,true);
});

test('候选换位同时间仍可能占用已开演资源，查询不落库',t=>{
  const f=setUp();
  t.after(()=>f.store.close());
  f.plan();
  f.open();
  const state=f.store.state();
  const report=alternatives(state,{slot:slot('second',300,'annex',['aud2','tech2']),
    stages:['annex','hall'],windows:[{starts:300,admission:280}],
    requireStable:true});
  a.equal(report.eligible,0);
  a.ok(report.rejected.some(v=>v.reason.includes('device-release:first')));
  a.equal(f.store.state().revision,state.revision);
  const next=releaseForecast(state,'second');
  a.equal(next.canOccupy,false);
  a.ok(next.blockers.some(v=>v.resource==='stage:hall'));
  const plan=plannedResources(state,1,90,400);
  a.equal(plan.isCurrent,true);
  a.deepEqual(plan.visibleSlots,['first','second']);
  a.ok(plan.resources.find(t=>t.type==='device')!.resources.find(d=>d.id==='projector')!.assignments.length===2);
});

test('节目版本、前置环、台型和名录引用边界',()=>{
  const original=registry();
  const root=readRegistry(original);
  a.equal(root.editions.length,2);
  a.equal(programmeEdition({...root} as any,'puppet',2).pack,'pack-2');
  original.editions[0].cues[0].after=['screen'];
  a.throws(()=>readRegistry(original),/前置提示/);
  const incomplete=registry();
  incomplete.devices[0].stages.push('absent');
  a.throws(()=>readRegistry(incomplete),/未知舞台/);
  const unsupported=registry();
  unsupported.stages[0].audienceCap='50';
  a.throws(()=>readRegistry(unsupported),/整数范围/);
  const shared=registry();
  shared.editions.push(shared.editions[0]);
  a.throws(()=>readRegistry(shared),/重复/);
});
