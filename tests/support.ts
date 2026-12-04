
import {strict as a} from 'node:assert';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {readFileSync} from 'node:fs';
import {randomBytes} from 'node:crypto';
import type {AddressInfo} from 'node:net';
import {application} from '../src/http/api.js';
import {Access} from '../src/http/transport.js';
import {Store} from '../src/store/store.js';
import {apply} from '../src/domain/apply.js';
import {Rejection} from '../src/domain/input.js';

export function registry() {
  return JSON.parse(readFileSync(new URL('../../examples/registry.json',import.meta.url),'utf8'));
}

export function slot(id='first',starts=120,stage='hall',crew=['aud','tech'],version=1) {
  return {id,production:'puppet',version,stage,starts,admission:starts-20,capacity:30,crew,
    equipment:[{cue:'lamp',device:stage==='annex'?'other-light':'light'},
      {cue:'screen',device:version===1?'projector':'amp'}]};
}

export function setUp(file=':memory:') {
  const store=new Store(file);
  store.initialize(registry());
  let next=0;
  const run=(actor:string,at:number,type:string,args:unknown={},target?:string)=>
    store.execute(actor,{request:'auto-'+(++next),expected:store.state().revision,type,args,target},at,apply).result as any;
  const fails=(operation:()=>unknown,reason:string)=>{
    a.throws(operation,(error:unknown)=>error instanceof Rejection&&error.code===reason);
  };
  const plan=(slots=[slot(),slot('second',300)])=>{
    run('sched',10,'propose',{id:'initial',base:0,title:'首版',slots});
    run('chief',11,'activate',{id:'initial'});
  };
  const open=(id='first',at=100,programme=1)=>run('chief',at,'open',{slot:id,programme});
  const ready=(id='first',at=100)=>{
    const marked=(actor:string,kind:string,key:string)=>run(actor,at,'check',{kind,key},id);
    marked('aud','crew','aud');
    marked('tech','crew','tech');
    marked('aud','audience',id);
    marked('chief','stage','hall');
    marked('tech','device','light');
    marked('tech','device','projector');
    run('chief',at,'attest',{phase:'content',pack:'pack-1',edition:1,description:'清点并核对节目素材'},id);
    run('tech',at,'attest',{phase:'technician',pack:'pack-1',edition:1,description:'执行空台验证'},id);
  };
  return {store,run,fails,plan,open,ready};
}

export async function apiFixture(file=':memory:',reopen=false) {
  const store=new Store(file);
  store.initialize(registry());
  const options=registry() as {workers:{id:string}[]};
  const keys=Object.fromEntries(options.workers.map(v=>[v.id,randomBytes(24).toString('hex')]));
  let at=1;
  const server=application({store,access:new Access(keys),now:()=>at});
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const base='http://127.0.0.1:'+(server.address() as AddressInfo).port;
  let latest=store.state().revision;
  let next=reopen?500:0;
  const headers=(actor:string)=>({'X-Stage-Actor':actor,Authorization:'Bearer '+keys[actor]});
  const get=async(path:string,actor?:string)=>fetch(base+path,{headers:actor?headers(actor):{}});
  const post=async(path:string,actor:string,input:unknown)=>fetch(base+path,{
    method:'POST',headers:{...headers(actor),'Content-Type':'application/json'},body:JSON.stringify(input),
  });
  const command=async(actor:string,happens:number,type:string,args:unknown={},target?:string,expectedStatus=200)=>{
    at=happens;
    const envelope={request:'case-'+(++next),expected:latest,type,args,target};
    const response=await post('/ops/commands',actor,envelope);
    const result=await response.json();
    a.equal(response.status,expectedStatus,JSON.stringify(result));
    if (response.status===200) latest=result.revision;
    return {envelope,result};
  };
  const close=async()=>{
    server.closeAllConnections();
    await new Promise<void>((accept,reject)=>server.close(e=>e?reject(e):accept()));
    store.close();
  };
  return {store,command,get,post,close,setTime:(x:number)=>{at=x;},base};
}
