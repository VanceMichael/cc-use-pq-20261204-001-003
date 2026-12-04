
import {readFile,mkdir} from 'node:fs/promises';
import {resolve,dirname} from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {application} from './api.js';
import {parseAccess} from './transport.js';
import {check} from '../domain/input.js';
import {Store} from '../store/store.js';

export async function listen(env:NodeJS.ProcessEnv) {
  const host=env.HOST??'127.0.0.1';
  const port=Number(env.PORT??'4000');
  check(Number.isSafeInteger(port)&&port>=0&&port<=65535,'port','端口格式无效',500);
  const access=parseAccess(env.STAGE_KEYS_JSON);
  const file=env.STAGE_DB??resolve('var/stage.sqlite3');
  const fallback=fileURLToPath(new URL('../../../examples/registry.json',import.meta.url));
  const source=env.STAGE_REGISTRY??fallback;
  const registry=JSON.parse(await readFile(source,'utf8'));
  if (file!==':memory:') await mkdir(dirname(file),{recursive:true});
  const store=new Store(file);
  try {
    store.initialize(registry);
    const server=application({store,access,now:()=>Math.floor(Date.now()/1000)});
    await new Promise<void>((accept,reject)=>{
      server.once('error',reject);
      server.listen(port,host,()=>{
        server.off('error',reject);
        accept();
      });
    });
    server.once('close',()=>store.close());
    return server;
  } catch (error) {
    store.close();
    throw error;
  }
}

if (process.argv[1]&&pathToFileURL(resolve(process.argv[1])).href===import.meta.url) {
  try {
    const server=await listen(process.env);
    console.log('场务服务已监听',server.address());
    for (const signal of ['SIGINT','SIGTERM'] as const) {
      process.once(signal,()=>server.close());
    }
  } catch (error) {
    console.error(error);
    process.exitCode=1;
  }
}
