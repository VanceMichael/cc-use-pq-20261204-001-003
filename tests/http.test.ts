
import {strict as a} from 'node:assert';
import test from 'node:test';
import {apiFixture,slot} from './support.js';
import {acceptance} from './acceptance.js';

test('实际 HTTP 长链经重启恢复待办、公告确认和真实时间',async()=>{
  const result=await acceptance();
  a.equal(result.heldSeconds,22);
  a.ok(result.revision>=20);
  a.equal(result.reopened,true);
  a.ok(result.noticeCount>=7);
});

test('同一修订的两个并发候选只写一份，重放不再消耗版本',async t=>{
  const service=await apiFixture();
  t.after(service.close);
  service.setTime(10);
  const plans=['left','right'].map(request=>({request,expected:0,type:'propose',
    args:{id:request,title:'演出候选',base:0,slots:[slot()]}}));
  const results=await Promise.all(plans.map(v=>service.post('/ops/commands','sched',v)));
  a.deepEqual(results.map(r=>r.status).sort(),[200,409]);
  const at=results.findIndex(v=>v.status===200);
  const received=await results[at].json();
  a.equal(received.revision,1);
  a.equal(service.store.state().proposals.length,1);
  a.equal(service.store.events(0,10).items.length,1);
  service.setTime(15);
  const repeat=await service.post('/ops/commands','sched',plans[at]);
  a.equal(repeat.status,200);
  a.deepEqual(await repeat.json(),received);
  const reused=await service.post('/ops/commands','sched',{...plans[at],args:{...plans[at].args,title:'不同输入'}});
  a.equal(reused.status,409);
  a.equal((await reused.json()).error,'request-reused');
  a.equal(service.store.state().revision,1);
});

test('公开读本仅交付对外字段，观察员只能确认自己，查询和输入错误不会落账',async t=>{
  const service=await apiFixture();
  t.after(service.close);
  a.equal((await service.get('/ops/overview')).status,401);
  a.equal((await service.get('/ops/overview','screen')).status,403);
  a.equal((await service.get('/notices?after=0&after=1')).status,400);
  a.equal((await service.get('/programme?revision=19')).status,404);
  await service.command('sched',100,'propose',{id:'draft',title:'当日演出',base:0,slots:[slot()]});
  await service.command('chief',101,'activate',{id:'draft'});
  const publicView=await (await service.get('/programme')).json();
  a.equal(publicView.slots[0].stage,'小舞台');
  a.equal('crew' in publicView.slots[0],false);
  a.equal('equipment' in publicView.slots[0],false);
  const refused=await service.command('screen',102,'ack',{consumer:'aud',sequence:1},undefined,403);
  a.equal(refused.result.error,'receipt-owner');
  a.equal(service.store.state().receipts.length,0);
  await service.command('screen',103,'ack',{consumer:'screen',sequence:1});
  const waiting=await (await service.get('/ops/outstanding?consumers=screen','chief')).json();
  a.equal(waiting.consumers[0].count,1);
  a.equal(waiting.consumers[0].byKind['schedule-change'],1);
  const current=await (await service.get('/now')).json();
  a.equal(current.programme,1);
  a.equal(current.slots[0].state,'scheduled');
  a.equal(current.slots[0].canEnter,false);
});

test('历史分页稳定，已保存的名录不能用另一个版本悄悄覆盖',async t=>{
  const service=await apiFixture();
  t.after(service.close);
  await service.command('sched',10,'propose',{id:'draft',title:'新排期',base:0,slots:[slot()]});
  await service.command('chief',11,'activate',{id:'draft'});
  await service.command('chief',100,'open',{slot:'first',programme:1});
  const r=await (await service.get('/ops/events?subject=first&limit=1','chief')).json();
  a.equal(r.items.length,1);
  a.equal(r.more,true);
  const remain=await (await service.get('/ops/events?subject=first&after='+r.cursor,'chief')).json();
  a.ok(remain.items.length>=1);
  a.ok(remain.items.every((x:any)=>x.seq>r.cursor));
  a.ok(remain.items.some((x:any)=>x.type==='open'));
  const revision=service.store.state().revision;
  a.throws(()=>service.store.initialize({...service.store.state(),workers:[]}));
  a.equal(service.store.state().revision,revision);
});
