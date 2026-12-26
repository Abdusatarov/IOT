import type {Reading} from './live'
import {HOUR} from './analysisClient'
export type ChartPoint={time:number;measurement_id?:string;hour_start?:string|null;mq135_raw:number|null;temperature_c:number|null;humidity_pct:number|null;count:number|null;gps_accuracy_m?:number|null;previousRaw?:number|null;previousTemperature?:number|null;previousHumidity?:number|null;previousGps?:number|null}
export function analysisSeries(rows:Reading[],from:number,to:number):ChartPoint[]{
 if(!rows.length)return []
 const sorted=[...rows].sort((a,b)=>Date.parse(a.measured_at)-Date.parse(b.measured_at))
 const start=from||Date.parse(sorted[0].measured_at),step=Math.max(HOUR,Math.ceil((to-start)/(1200*HOUR))*HOUR)
 const groups=new Map<number,Reading[]>()
 for(const r of sorted){const t=Date.parse(r.measured_at);if(t<start||t>to)continue;const key=Math.floor(t/step)*step;const bucket=groups.get(key)??[];bucket.push(r);groups.set(key,bucket)}
 const points:ChartPoint[]=[]
 const avg=(rs:Reading[],f:'mq135_raw'|'temperature_c'|'humidity_pct'|'gps_accuracy_m')=>{const v=rs.flatMap(r=>r[f]===null?[]:[r[f] as number]);return v.length?v.reduce((a,b)=>a+b,0)/v.length:null}
 for(let hour=Math.floor(start/step)*step;hour<=to;hour+=step){
  const group=groups.get(hour)
  if(!group){points.push({time:Math.max(start,Math.min(to,hour+step/2)),mq135_raw:null,temperature_c:null,humidity_pct:null,gps_accuracy_m:null,count:null});continue}
  points.push({time:Math.max(start,Math.min(to,hour+step/2)),mq135_raw:avg(group,'mq135_raw'),temperature_c:avg(group,'temperature_c'),humidity_pct:avg(group,'humidity_pct'),gps_accuracy_m:avg(group,'gps_accuracy_m'),count:group.every(r=>typeof r.sample_count==='number'&&Number.isFinite(r.sample_count))?group.reduce((n,r)=>n+r.sample_count!,0):null})
 }
 return points.sort((a,b)=>a.time-b.time)
}
export function alignComparison(current:ChartPoint[],previous:ChartPoint[],duration:number){
 const result=new Map(current.map(p=>[p.time,{...p}]))
 for(const p of previous){const time=p.time+duration;const row=result.get(time)??{time,mq135_raw:null,temperature_c:null,humidity_pct:null,count:null};result.set(time,{...row,previousRaw:p.mq135_raw,previousTemperature:p.temperature_c,previousHumidity:p.humidity_pct})}
 return [...result.values()].sort((a,b)=>a.time-b.time)
}
