
export class Rejection extends Error {
  constructor(readonly code: string, message: string, readonly status = 409) {
    super(message);
  }
}

export function check(test: unknown, code: string, message: string, status = 409): asserts test {
  if (!test) throw new Rejection(code,message,status);
}

export function shape(raw:unknown, required:readonly string[], optional:readonly string[]=[]):Record<string,unknown> {
  check(raw && typeof raw==='object' && !Array.isArray(raw),'shape','对象格式无效',400);
  const row=raw as Record<string,unknown>;
  for (const k of required) {
    check(Object.hasOwn(row,k),'required','缺少字段：'+k,400);
  }
  for (const k of Object.keys(row)) {
    check(required.includes(k)||optional.includes(k),'field','未知字段：'+k,400);
  }
  return row;
}

export function string(raw:unknown,name:string,max=180):string {
  check(typeof raw==='string' && raw.trim().length>0 && raw.length<=max &&
    !/[\u0000-\u001f\u007f]/u.test(raw),'string',name+'长度或字符无效',400);
  return raw.trim();
}

export function key(raw:unknown,name='编号'):string {
  const val=string(raw,name,60);
  check(/^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/u.test(val),'key',name+'格式无效',400);
  return val;
}

export function count(raw:unknown,name:string,min:number,max:number):number {
  check(typeof raw==='number' && Number.isSafeInteger(raw) && raw>=min && raw<=max,
    'number',name+'超出整数范围',400);
  return raw;
}

export function choice<const T extends string>(raw:unknown,values:readonly T[],name:string):T {
  check(typeof raw==='string' && (values as readonly string[]).includes(raw),'choice',name+'取值无效',400);
  return raw as T;
}

export function flag(raw:unknown,name:string):boolean {
  check(typeof raw==='boolean','bool',name+'须为布尔值',400);
  return raw;
}

export function list<T>(raw:unknown,label:string,min:number,max:number,fn:(x:unknown,i:number)=>T):T[] {
  check(Array.isArray(raw)&&raw.length>=min&&raw.length<=max,'list',label+'数量无效',400);
  return raw.map(fn);
}

export function distinct<T>(values:T[],index:(v:T)=>string,type:string):T[] {
  const keys=new Set<string>();
  for (const v of values) {
    const id=index(v);
    check(!keys.has(id),'duplicate',type+'重复：'+id,400);
    keys.add(id);
  }
  return values;
}

export function keys(raw:unknown,label:string,min=0,max=50):string[] {
  return distinct(list(raw,label,min,max,v=>key(v,label)),v=>v,label);
}

export function sorted(numbers:Iterable<string>):string[] {
  return [...new Set(numbers)].sort();
}

export function find<T extends {id:string}>(rows:readonly T[],id:string,kind:string):T {
  const entry=rows.find(v=>v.id===id);
  check(entry,'unknown',kind+'不存在：'+id,404);
  return entry;
}

export const time = (raw:unknown,name='时刻')=>count(raw,name,0,4102444800);
