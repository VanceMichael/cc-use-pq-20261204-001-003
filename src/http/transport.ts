
import {createHash,timingSafeEqual} from 'node:crypto';
import type {IncomingMessage,ServerResponse} from 'node:http';
import {check, key,shape,string} from '../domain/input.js';

const bodyLimit=256*1024;

export async function jsonBody(req:IncomingMessage):Promise<unknown> {
  check(req.headers['content-type']?.split(';')[0].trim().toLowerCase()==='application/json',
    'media','请求应使用 application/json',415);
  const parts:Buffer[]=[];
  let size=0;
  for await (const chunk of req) {
    const data=Buffer.isBuffer(chunk)?chunk:Buffer.from(chunk);
    size+=data.length;
    if (size<=bodyLimit) parts.push(data);
  }
  check(size<=bodyLimit,'size','请求超过 256 KiB',413);
  check(size>0,'body','请求体为空',400);
  try {
    return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(parts,size)));
  } catch {
    check(false,'json','不能解析 UTF-8 JSON',400);
  }
}

export function send(res:ServerResponse,status:number,data:unknown,cache='no-store') {
  const body=Buffer.from(JSON.stringify(data)+'\n');
  res.writeHead(status,{
    'Content-Type':'application/json; charset=utf-8',
    'Content-Length':body.length,
    'Cache-Control':cache,
    'X-Content-Type-Options':'nosniff',
  });
  res.end(body);
}

function digest(value:string) {
  return createHash('sha256').update(value).digest();
}

export class Access {
  private readonly actors=new Map<string,Buffer>();
  constructor(raw:unknown) {
    check(raw&&typeof raw==='object'&&!Array.isArray(raw),'access','值守密钥配置须为对象',500);
    const seen=new Set<string>();
    for (const [name,value] of Object.entries(raw)) {
      const actor=key(name,'密钥对应的值守编号');
      const token=string(value,'值守密钥',200);
      check(token.length>=24 && !/\s/.test(token),'access','值守密钥须至少 24 个无空格字符',500);
      const mark=digest(token);
      const hex=mark.toString('hex');
      check(!seen.has(hex),'access','不能给两个值守编号配置相同密钥',500);
      this.actors.set(actor,mark);
      seen.add(hex);
    }
  }

  verify(req:IncomingMessage) {
    const actor=req.headers['x-stage-actor'];
    const secret=req.headers.authorization;
    check(typeof actor==='string'&&typeof secret==='string'&&/^Bearer [^\s]+$/.test(secret),
      'unauthorized','需要值守身份',401);
    const expected=this.actors.get(actor);
    check(expected&&timingSafeEqual(expected,digest(secret.slice(7))),
      'unauthorized','值守身份无效',401);
    return actor;
  }
}

export function parseAccess(raw:string|undefined):Access {
  return new Access(raw===undefined ? {} : JSON.parse(raw));
}

export function query(url:URL,fields:string[]) {
  const out=Object.create(null) as Record<string,unknown>;
  for (const [key,value] of url.searchParams.entries()) {
    check(!Object.hasOwn(out,key),'query','查询参数重复',400);
    out[key]=value;
  }
  return shape(out,[],fields);
}

export function decimal(raw:unknown,otherwise:number,min:number,max:number) {
  if (raw===undefined) return otherwise;
  check(typeof raw==='string' && /^\d{1,16}$/.test(raw),'query-number','查询数字格式无效',400);
  const n=Number(raw);
  check(Number.isSafeInteger(n)&&n>=min&&n<=max,'query-number','查询数字超出范围',400);
  return n;
}
