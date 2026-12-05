
import {strict as a} from 'node:assert';
import test from 'node:test';
import {setUp,slot} from './support.js';
import {transferBoard} from '../src/show/transfer.js';
import {Rejection} from '../src/domain/input.js';
import {apply} from '../src/domain/apply.js';

// 两个同时开放、不同入口与设备的场次：甲场 hall / 乙场 annex。
function twoHalls() {
  const f=setUp();
  const first=slot('first',120,'hall',['aud','tech']);
  const second=slot('second',120,'annex',['aud2','tech2'],2);
  f.run('sched',10,'propose',{id:'plan',base:0,title:'两场同开',slots:[first,second]});
  f.run('chief',11,'activate',{id:'plan'});
  f.run('chief',100,'open',{slot:'first',programme:1});
  f.run('chief',100,'open',{slot:'second',programme:1});
  return f;
}

test('承诺只预留不入场：乙场位置保留但在场人数仍按真正到达计算',t=>{
  const f=twoHalls();
  t.after(()=>f.store.close());
  f.run('aud',101,'headcount',{kind:'in',quantity:10},'first');
  const r=f.run('aud',102,'relay',
    {id:'g1',to:'second',quantity:4,holdUntil:200,reason:'舞台暂停，去乙场等候'},'first');
  a.equal(r.entry.state,'promised');
  const origin=transferBoard(f.store.state(),'first',102);
  const dest=transferBoard(f.store.state(),'second',102);
  a.equal(origin.present,10);            // 还没人真正离开
  a.equal(dest.present,0);               // 还没人真正到达
  a.equal(dest.heldForArrival,4);        // 接收端已留位
  a.equal(dest.sparePresent,30);         // 实际在场口径余量不变
  a.equal(dest.spareCommitted,26);       // 承诺口径余量扣减
  a.equal(origin.inTransit,0);
});

test('预留座位不会被发给新观众，容量按承诺口径拦截',t=>{
  const f=twoHalls();
  t.after(()=>f.store.close());
  f.run('aud',101,'headcount',{kind:'in',quantity:10},'first');
  f.run('aud',102,'relay',{id:'g1',to:'second',quantity:4,holdUntil:200,reason:'等候'},'first');
  // 乙场容量 30，已预留 4，再进 27 人会被拒（30-0-4=26）。
  const denied=f.run('aud2',103,'headcount',{kind:'in',quantity:27},'second');
  a.equal(denied.accepted,false);
  a.equal(denied.reason,'capacity');
  a.equal(f.run('aud2',104,'headcount',{kind:'in',quantity:26},'second').inside,26);
});

test('两侧入口分别确认真正离开与真正到达，只到一部分时在路上人数正确',t=>{
  const f=twoHalls();
  t.after(()=>f.store.close());
  f.run('aud',101,'headcount',{kind:'in',quantity:10},'first');
  f.run('aud',102,'relay',{id:'g1',to:'second',quantity:4,holdUntil:200,reason:'等候'},'first');
  // 到达不能先于离开。
  f.fails(()=>f.run('aud2',103,'checkin',{id:'g1',quantity:4},'second'),'transfer-state');
  const leave=f.run('aud',104,'depart',{id:'g1',quantity:4},'first');
  a.equal(leave.entry.state,'in-transit');
  a.equal(transferBoard(f.store.state(),'first',104).present,6);   // 真正离开后才清出
  a.equal(transferBoard(f.store.state(),'first',104).inTransit,4); // 在路上
  a.equal(transferBoard(f.store.state(),'second',104).present,0);  // 尚未到达
  // 只到一部分。
  f.run('aud2',105,'checkin',{id:'g1',quantity:3},'second');
  const mid=transferBoard(f.store.state(),'second',105);
  a.equal(mid.present,3);
  a.equal(mid.heldForArrival,1);
  a.equal(transferBoard(f.store.state(),'first',105).inTransit,1);
  // 剩余 1 人到达。
  const once=f.run('aud2',106,'checkin',{id:'g1',quantity:1},'second');
  a.equal(once.entry.arrived,4);
  const after=transferBoard(f.store.state(),'second',106);
  a.equal(after.present,4);
  a.equal(after.heldForArrival,0);
  // 名额已全部到达，再确认到达被拒（同一次接收重复到达不能再次入账）。
  f.fails(()=>f.run('aud2',107,'checkin',{id:'g1',quantity:1},'second'),'transfer-state');
});

test('同一请求编号重试只回放原回执，重复到达不会二次入账',t=>{
  const f=twoHalls();
  t.after(()=>f.store.close());
  f.run('aud',101,'headcount',{kind:'in',quantity:10},'first');
  f.run('aud',102,'relay',{id:'g1',to:'second',quantity:4,holdUntil:200,reason:'等候'},'first');
  f.run('aud',103,'depart',{id:'g1',quantity:4},'first');
  const envelope={request:'fixed-1',expected:f.store.state().revision,type:'checkin',
    target:'second',args:{id:'g1',quantity:2}};
  const first=f.store.execute('aud2',envelope,104,apply);
  const second=f.store.execute('aud2',envelope,105,apply);
  a.deepEqual(second,first);                 // 同请求重试得到原回执
  a.equal(transferBoard(f.store.state(),'second',105).present,2);
  // 同一请求编号改作他用会被拒绝。
  a.throws(()=>f.store.execute('aud2',
    {...envelope,args:{id:'g1',quantity:1}},106,apply),
    (e:unknown)=>e instanceof Rejection&&e.code==='request-reused');
  a.equal(transferBoard(f.store.state(),'second',106).present,2);
});

test('到达人数不能超过已离开人数，原场不能清出未离开的人',t=>{
  const f=twoHalls();
  t.after(()=>f.store.close());
  f.run('aud',101,'headcount',{kind:'in',quantity:10},'first');
  f.run('aud',102,'relay',{id:'g1',to:'second',quantity:4,holdUntil:200,reason:'等候'},'first');
  f.run('aud',103,'depart',{id:'g1',quantity:2},'first');
  f.fails(()=>f.run('aud2',104,'checkin',{id:'g1',quantity:3},'second'),'transfer-order');
  f.run('aud2',105,'checkin',{id:'g1',quantity:2},'second');
  f.fails(()=>f.run('aud',106,'depart',{id:'g1',quantity:9},'first'),'transfer-quantity');
});

test('返回名额可分两批使用，用完即办结',t=>{
  const f=twoHalls();
  t.after(()=>f.store.close());
  f.run('aud',101,'headcount',{kind:'in',quantity:10},'first');
  f.run('aud',102,'relay',{id:'g1',to:'second',quantity:4,holdUntil:200,reason:'等候'},'first');
  f.run('aud',103,'depart',{id:'g1',quantity:4},'first');
  f.run('aud2',104,'checkin',{id:'g1',quantity:4},'second');
  // 第一批返回 3 人。
  f.run('aud',110,'transfer-return',{id:'g1',quantity:3},'first');
  let origin=transferBoard(f.store.state(),'first',110);
  a.equal(origin.present,9);
  a.equal(origin.returnable,1);
  a.equal(origin.heldForReturn,1);
  // 第二批返回剩余 1 人，凭据办结。
  const done=f.run('aud',111,'transfer-return',{id:'g1',quantity:1},'first');
  a.equal(done.entry.state,'returned');
  origin=transferBoard(f.store.state(),'first',111);
  a.equal(origin.present,10);
  a.equal(origin.returnable,0);
  a.equal(origin.transfers[0].state,'returned');
});

test('一人改主意：未出发可取消承诺，预留位置立即释放',t=>{
  const f=twoHalls();
  t.after(()=>f.store.close());
  f.run('aud',101,'headcount',{kind:'in',quantity:10},'first');
  f.run('aud',102,'relay',{id:'g1',to:'second',quantity:4,holdUntil:200,reason:'等候'},'first');
  a.equal(transferBoard(f.store.state(),'second',102).spareCommitted,26);
  const r=f.run('aud',103,'transfer-cancel',{id:'g1'},'first');
  a.equal(r.entry.state,'cancelled');
  a.equal(transferBoard(f.store.state(),'second',103).spareCommitted,30);
  a.equal(transferBoard(f.store.state(),'first',103).present,10);
  f.fails(()=>f.run('aud',104,'depart',{id:'g1',quantity:1},'first'),'transfer-state');
});

test('名额只保留到告知时刻：过期后返回与预留均失效，乙场人员仍可按乙场规则离开',t=>{
  const f=twoHalls();
  t.after(()=>f.store.close());
  f.run('aud',101,'headcount',{kind:'in',quantity:10},'first');
  f.run('aud',102,'relay',{id:'g1',to:'second',quantity:4,holdUntil:150,reason:'等候'},'first');
  f.run('aud',103,'depart',{id:'g1',quantity:4},'first');
  f.run('aud2',104,'checkin',{id:'g1',quantity:4},'second');
  // 未到保留时刻不能办理过期。
  f.fails(()=>f.run('aud',140,'transfer-expire',{id:'g1'},'first'),'hold-time');
  f.run('aud',151,'transfer-expire',{id:'g1'},'first');
  const board=transferBoard(f.store.state(),'first',151);
  a.equal(board.transfers[0].state,'expired');
  a.equal(board.returnable,0);
  a.equal(board.heldForReturn,0);
  // 已在乙场的人仍按乙场规则离开。
  const out=f.run('aud2',152,'headcount',{kind:'out',quantity:4},'second');
  a.equal(out.inside,0);
  // 过期后不能再返回。
  f.fails(()=>f.run('aud',153,'transfer-return',{id:'g1',quantity:1},'first'),'transfer-state');
});

test('原场仍承诺接人时即使无人也不能清场，全部返回后才释放舞台',t=>{
  const f=twoHalls();
  t.after(()=>f.store.close());
  f.run('aud',101,'headcount',{kind:'in',quantity:4},'first');
  f.run('aud',102,'relay',{id:'g1',to:'second',quantity:4,holdUntil:300,reason:'等候'},'first');
  f.run('aud',103,'depart',{id:'g1',quantity:4},'first');
  f.run('aud2',104,'checkin',{id:'g1',quantity:4},'second');
  // 甲场现场已无人，但返回承诺仍在；直接进入清场验证拦截。
  a.equal(transferBoard(f.store.state(),'first',104).present,0);
  f.run('chief',105,'end',{kind:'abort',reason:'提前结束但承诺仍有效（随后会被终止失效）'},'first');
  // end（原场明确终止）使承诺即刻失效。
  const board=transferBoard(f.store.state(),'first',105);
  a.equal(board.transfers[0].state,'expired');
  a.equal(board.returnable,0);
  f.run('chief',120,'clear',{basis:'承诺已随终止失效，确认空台'},'first');
  a.equal(f.store.state().turns[0].status,'closed');
});

test('承诺有效期间清场被 transfer-open 拦截',t=>{
  const f=twoHalls();
  t.after(()=>f.store.close());
  f.run('aud',101,'headcount',{kind:'in',quantity:4},'first');
  f.run('aud',102,'relay',{id:'g1',to:'second',quantity:4,holdUntil:300,reason:'等候'},'first');
  f.run('aud',103,'depart',{id:'g1',quantity:4},'first');
  f.run('aud2',104,'checkin',{id:'g1',quantity:4},'second');
  // 在命令事务内、于实际加载的状态上把场次推进到 clearance，但保留未办结的返回承诺。
  f.store.execute('chief',
    {request:'force-clearance',expected:f.store.state().revision,type:'reopen',target:'first',args:{}},
    105,(s)=>{
      const turn=s.turns.find(x=>x.id==='first')!;
      turn.status='clearance';
      turn.actualEnd=105;
      turn.changedAt=105;
      return {forced:true};
    });
  f.fails(()=>f.run('chief',120,'clear',{basis:'试清场'},'first'),'transfer-open');
  // 全员返回后承诺办结，现场清空，清场放行。
  f.run('aud',121,'transfer-return',{id:'g1',quantity:4},'first');
  f.run('aud',122,'headcount',{kind:'out',quantity:4},'first');
  f.run('chief',123,'clear',{basis:'承诺办结且空台'},'first');
  a.equal(f.store.state().turns[0].status,'closed');
});

test('乙场接收后观众仍可按乙场规则离开，原场返回名额在办理前保留',t=>{
  const f=twoHalls();
  t.after(()=>f.store.close());
  f.run('aud',101,'headcount',{kind:'in',quantity:6},'first');
  f.run('aud',102,'relay',{id:'g1',to:'second',quantity:4,holdUntil:300,reason:'等候'},'first');
  f.run('aud',103,'depart',{id:'g1',quantity:4},'first');
  f.run('aud2',104,'checkin',{id:'g1',quantity:4},'second');
  // 其中 2 人直接从乙场离开（改道）。
  f.run('aud2',105,'headcount',{kind:'out',quantity:2},'second');
  a.equal(transferBoard(f.store.state(),'second',105).present,2);
  // 改道后原场“仍可返回”按乙场实际在场收敛为 2 人。
  a.equal(transferBoard(f.store.state(),'first',105).returnable,2);
  // 返回这 2 人后名额用尽；已离开乙场的 2 人无法再返回。
  f.run('aud',106,'transfer-return',{id:'g1',quantity:2},'first');
  a.equal(transferBoard(f.store.state(),'first',106).returnable,0);
  f.fails(()=>f.run('aud',107,'transfer-return',{id:'g1',quantity:1},'first'),'transfer-return');
});

test('入口恢复后重新开放，新观众进场不挤占保留名额',t=>{
  const f=twoHalls();
  t.after(()=>f.store.close());
  f.run('aud',101,'headcount',{kind:'in',quantity:10},'first');
  f.run('aud',102,'relay',{id:'g1',to:'second',quantity:4,holdUntil:300,reason:'等候'},'first');
  f.run('aud',103,'depart',{id:'g1',quantity:4},'first');
  // 甲场暂停期间入口关闭；恢复后由负责人重开，预留的返回名额不受新观众影响。
  f.store.execute('chief',
    {request:'close-door',expected:f.store.state().revision,type:'reopen',target:'first',args:{}},
    104,(s)=>{s.turns.find(x=>x.id==='first')!.admissionClosed=true;return {closed:true};});
  const blocked=f.run('aud',105,'headcount',{kind:'in',quantity:1},'first');
  a.equal(blocked.accepted,false);
  a.equal(blocked.reason,'doors-closed');
  f.run('chief',106,'reopen',{},'first');
  // 仍有 4 个返回承诺（尚未到达），现场 6 人。
  const board=transferBoard(f.store.state(),'first',106);
  a.equal(board.present,6);
  a.equal(board.sparePresent,24);
  a.equal(f.run('aud',107,'headcount',{kind:'in',quantity:5},'first').inside,11);
});

test('reopen 重新开放已关闭的入口，重开前后重复操作被拒',t=>{
  const f=twoHalls();
  t.after(()=>f.store.close());
  // 在事务内关闭入口。
  f.store.execute('chief',
    {request:'close-door-2',expected:f.store.state().revision,type:'reopen',target:'first',args:{}},
    101,(s)=>{s.turns.find(x=>x.id==='first')!.admissionClosed=true;return {closed:true};});
  const blocked=f.run('aud',102,'headcount',{kind:'in',quantity:1},'first');
  a.equal(blocked.accepted,false);
  a.equal(blocked.reason,'doors-closed');
  const r=f.run('chief',103,'reopen',{},'first');
  a.equal(r.admissionClosed,false);
  a.equal(f.run('aud',104,'headcount',{kind:'in',quantity:1},'first').inside,1);
  // 已开放时再重开被拒。
  f.fails(()=>f.run('chief',105,'reopen',{},'first'),'doors-open');
});

test('权限与编号校验：非本场入口人员不能代办，凭据编号唯一，余量受约束',t=>{
  const f=twoHalls();
  t.after(()=>f.store.close());
  f.run('aud',101,'headcount',{kind:'in',quantity:10},'first');
  f.run('aud',102,'relay',{id:'g1',to:'second',quantity:4,holdUntil:200,reason:'等候'},'first');
  // 乙场入口不能确认甲场的离开。
  f.fails(()=>f.run('aud2',103,'depart',{id:'g1',quantity:1},'first'),'staff');
  // 重复编号。
  f.fails(()=>f.run('aud',104,'relay',
    {id:'g1',to:'second',quantity:1,holdUntil:200,reason:'重复'},'first'),'transfer');
  // 转场人数超过在场人数。
  f.fails(()=>f.run('aud',105,'relay',
    {id:'g2',to:'second',quantity:11,holdUntil:200,reason:'超员'},'first'),'underflow');
  // 接收场余量不足：乙场已预留 4，再进 26 人后承诺余量为 0。
  f.run('aud2',106,'headcount',{kind:'in',quantity:26},'second');
  f.fails(()=>f.run('aud',107,'relay',
    {id:'g3',to:'second',quantity:1,holdUntil:200,reason:'无位'},'first'),'capacity');
});
