
import {createHash} from 'node:crypto';

type Json = string|number|boolean|null|Json[]|{[key:string]:Json};

function normalize(v:unknown):Json {
  if (v===null||typeof v==='string'||typeof v==='boolean') return v;
  if (typeof v==='number'&&Number.isFinite(v)) return v;
  if (Array.isArray(v)) return v.map(normalize);
  if (v&&typeof v==='object' && (Object.getPrototypeOf(v)===Object.prototype||Object.getPrototypeOf(v)===null)) {
    const result=Object.create(null) as Record<string,Json>;
    for (const name of Object.keys(v).sort()) {
      result[name]=normalize((v as Record<string,unknown>)[name]);
    }
    return result;
  }
  throw new TypeError('无法保存非 JSON 值');
}

export function ordered(v:unknown):string {
  return JSON.stringify(normalize(v));
}

export function fingerprint(v:unknown) {
  return createHash('sha256').update(ordered(v),'utf8').digest('hex');
}

export function parsed<T>(v:unknown):T {
  if (typeof v!=='string') throw new TypeError('存储字段不是文本');
  return JSON.parse(v) as T;
}
