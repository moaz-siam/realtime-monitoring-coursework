import type {Update} from '../contracts/events.js';
import type {ChartConstructor} from './chart.js';

export type PanelProps={
  updates:Update[];
  acknowledged:string[];
  chart:ChartConstructor|null;
  assetSource:string;
  acknowledge:(id:string)=>Promise<void>;
};
export const time=(stamp:number)=>new Date(stamp).toISOString().slice(11,23);
