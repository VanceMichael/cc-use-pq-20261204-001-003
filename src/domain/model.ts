
import type {PackLog} from '../show/pack.js';

import type {Handover} from '../show/handover.js';
import type {Transfer} from '../show/transfer.js';

export type StageKind = 'platform'|'floor'|'street';
export type CueKind = 'lighting'|'sound'|'projection'|'movement'|'narration';
export type WorkerRole = 'planner'|'manager'|'desk'|'operator'|'observer';
export type RunState = 'admission'|'live'|'held'|'clearance'|'closed'|'cancelled';

export interface Worker {
  id:string;
  role:WorkerRole;
}

export interface Stage {
  id:string;
  name:string;
  kind:StageKind;
  audienceCap:number;
  turnSeconds:number;
  supported:CueKind[];
  entrance:string;
}

export interface Device {
  id:string;
  kind:CueKind;
  name:string;
  stages:string[];
  setupSeconds:number;
  removeSeconds:number;
}

export interface Cue {
  id:string;
  kind:CueKind;
  title:string;
  at:number;
  after:string[];
  critical:boolean;
}

export interface Edition {
  production:string;
  version:number;
  label:string;
  duration:number;
  stageKind:StageKind;
  minimumCrew:number;
  pack:string;
  cues:Cue[];
}

export interface Slot {
  id:string;
  production:string;
  version:number;
  stage:string;
  starts:number;
  admission:number;
  capacity:number;
  crew:string[];
  equipment: {cue:string;device:string}[];
}

export interface Proposal {
  id:string;
  base:number;
  title:string;
  slots:Slot[];
  submittedBy:string;
  state:'candidate'|'adopted'|'outdated';
  observedRevision:number|null;
}

export interface Programme {
  revision:number;
  title:string;
  slots:Slot[];
  publishedAt:number;
  publishedBy:string;
}

export interface Trouble {
  id:string;
  device:string;
  observedAt:number;
  basis:string;
  reportedBy:string;
  resolvedAt:number|null;
  resolution:string|null;
}

export interface Check {
  who:string;
  at:number;
  kind:'crew'|'stage'|'audience'|'device';
  key:string;
}

export interface CueExecution {
  cue:string;
  action:'run'|'skip';
  at:number;
  operator:string;
  note:string|null;
  device:string|null;
}

export interface Turn {
  id:string;
  programme:number;
  slot:Slot;
  edition:Edition;
  status:RunState;
  createdAt:number;
  changedAt:number;
  actualStart:number|null;
  actualEnd:number|null;
  ticketedIn:number;
  ticketedOut:number;
  admissionClosed:boolean;
  packLog:PackLog;
  resumptions:{at:number;after:number}[];
  checks:Check[];
  execution:CueExecution[];
  interruptions:{at:number;code:string;trouble:string|null;reason:string}[];
  messages:{at:number;kind:string;body:string;actor:string}[];
  denied:{at:number;code:string;quantity:number}[];
}

export interface Notice {
  sequence:number;
  kind:'programme'|'admission'|'live'|'held'|'resumed'|'completed'|'cancelled'|'schedule-change';
  slot:string;
  title:string;
  body:string;
  programme:number;
  at:number;
}

export interface Receipt {
  consumer:string;
  sequence:number;
  at:number;
}

export interface State {
  revision:number;
  workers:Worker[];
  stages:Stage[];
  devices:Device[];
  editions:Edition[];
  proposals:Proposal[];
  programmes:Programme[];
  troubles:Trouble[];
  turns:Turn[];
  notices:Notice[];
  receipts:Receipt[];
  handovers:Handover[];
  transfers:Transfer[];
}

export type Change = {type:string;subject:string;data:unknown};

export interface Context {
  actor:Worker;
  at:number;
  changes:Change[];
}

export function note(ctx:Context,type:string,subject:string,data:unknown) {
  ctx.changes.push({type,subject,data});
}

export function recent(s:State):Programme {
  return s.programmes.at(-1)!;
}
