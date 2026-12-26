import type {Reading} from './live'
import {isStale} from './mapFreshness'
export type Metric='mq135_raw'|'temperature_c'|'humidity_pct'
export function latestPerDevice(rows:Reading[]){
 const latest=new Map<string,Reading>()
 for(const row of rows){const time=Date.parse(row.measured_at);if(!Number.isFinite(time))continue;const old=latest.get(row.device_id);if(!old||time>Date.parse(old.measured_at))latest.set(row.device_id,row)}
 return [...latest.values()]
}
export function latestMetric(rows:Reading[],metric:Metric,reference:number){
 const valid=latestPerDevice(rows).filter(row=>typeof row[metric]==='number'&&Number.isFinite(row[metric]))
 return {value:valid.length?Math.round(valid.reduce((sum,row)=>sum+row[metric]!,0)/valid.length*10)/10:null,count:valid.length,stale:valid.filter(row=>isStale(row,reference)).length}
}
