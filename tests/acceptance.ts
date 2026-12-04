
import {strict as a} from 'node:assert';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {apiFixture,slot} from './support.js';

export async function acceptance() {
  const root=await mkdtemp(join(tmpdir(),'stage-run-'));
  const file=join(root,'state.sqlite');
  let service=await apiFixture(file);
  try {
    a.equal((await service.get('/health')).status,200);
    const d=service.command;
    const turn='first';
    const rooms=[slot(),slot('second',300)];
    await d('sched',10,'propose',{id:'go',base:0,title:'合成展演',slots:rooms});
    await d('chief',11,'activate',{id:'go'});
    const provisional=await (await service.get('/programme')).json();
    a.equal(provisional.slots.length,2);
    a.equal('crew' in provisional.slots[0],false);

    await d('chief',100,'open',{slot:turn,programme:1});
    await d('aud',101,'headcount',{kind:'in',quantity:18},turn);
    const late=await d('chief',120,'start',{},turn,409);
    a.equal(late.result.error,'not-ready');

    for (const [actor,kind,key] of [
      ['aud','crew','aud'],['tech','crew','tech'],['aud','audience',turn],['chief','stage','hall'],
      ['tech','device','light'],['tech','device','projector'],
    ]) await d(actor,120,'check',{kind,key},turn);
    await d('chief',120,'attest',{phase:'content',pack:'pack-1',edition:1,description:'已核实际素材'},turn);
    await d('tech',120,'attest',{phase:'technician',pack:'pack-1',edition:1,description:'空台播放正常'},turn);
    await d('chief',120,'start',{},turn);
    await d('tech',120,'cue',{cue:'lamp',action:'run'},turn);
    const incident=await d('tech',124,'trouble',{id:'jam',device:'projector',basis:'现场无画面'});
    a.deepEqual(incident.result.result.held,[turn]);
    a.equal((await d('tech',135,'cue',{cue:'screen',action:'run'},turn,409)).result.error,'run-state');
    await d('chief',140,'repair',{id:'jam',resolution:'空台输出已检查'});
    a.equal((await d('chief',140,'resume',{},turn,409)).result.error,'not-ready');
    await d('tech',140,'check',{kind:'device',key:'projector'},turn);
    await d('chief',146,'resume',{},turn);
    const executed=await d('tech',150,'cue',{cue:'screen',action:'run'},turn);
    const repeat=await service.post('/ops/commands','tech',executed.envelope);
    a.equal(repeat.status,200);
    a.deepEqual(await repeat.json(),executed.result);
    await d('chief',260,'end',{kind:'complete'},turn);
    const stillInside=await d('chief',280,'open',{slot:'second',programme:1},undefined,409);
    a.equal(stillInside.result.error,'stage-occupied');
    await d('aud',281,'headcount',{kind:'out',quantity:18},turn);
    await d('chief',285,'clear',{basis:'场内零人，场务合签'},turn);
    a.equal((await d('chief',290,'open',{slot:'second',programme:1},undefined,409)).result.error,'device-reset');
    await d('chief',295,'open',{slot:'second',programme:1});

    const first=await (await service.get('/notices?limit=3')).json();
    a.equal(first.items.length,3);
    const rest=await (await service.get('/notices?after='+first.cursor)).json();
    const full=[...first.items,...rest.items];
    a.equal(full.length,rest.newest);
    a.deepEqual(full.filter(n=>n.slot===turn).map(n=>n.kind),
      ['schedule-change','admission','live','held','resumed','completed']);
    a.equal(JSON.stringify(full).includes('现场无画面'),false);
    await d('screen',295,'ack',{consumer:'screen',sequence:rest.newest});
    const beforeRestart=service.store.state().revision;
    await service.close();
    service=await apiFixture(file,true);
    service.setTime(295);
    a.equal(service.store.state().revision,beforeRestart);
    const report=await (await service.get('/ops/reconcile?slot=first','chief')).json();
    a.equal(report.timing.heldSeconds,22);
    a.equal(report.timing.playingSeconds,118);
    a.equal(report.known.cleared,true);
    a.deepEqual(report.known.missingCritical,[]);
    const receipts=await (await service.get('/ops/receipts?consumers=screen','chief')).json();
    a.equal(receipts.receipt[0].confirmed,rest.newest);
    return {revision:beforeRestart,noticeCount:rest.newest,heldSeconds:report.timing.heldSeconds,reopened:true};
  } finally {
    await service.close();
    await rm(root,{recursive:true,force:true});
  }
}

if (process.argv[1]===fileURLToPath(import.meta.url)) console.log(JSON.stringify(await acceptance()));
