import type {Reading} from './live'
import type {ChartPoint} from './analysisSeries'
import {HOUR} from './analysisClient'
const number=(value:unknown)=>typeof value==='number'&&Number.isFinite(value)?value:null
export function individualSeries(rows:Reading[],from:number,to:number):ChartPoint[]{
 const sorted=rows.filter(row=>{const time=Date.parse(row.measured_at);return Number.isFinite(time)&&time>=from&&time<=to}).sort((a,b)=>Date.parse(a.measured_at)-Date.parse(b.measured_at))
 const intervals=sorted.slice(1).map((row,index)=>Date.parse(row.measured_at)-Date.parse(sorted[index].measured_at)).filter(span=>span>0).sort((a,b)=>a-b)
 const typical=intervals.length?intervals[Math.floor(intervals.length/2)]:HOUR,gap=Math.min(1.5*HOUR,Math.max(60000,typical*3))
 const points:ChartPoint[]=[];let previous:number|undefined
 for(const row of sorted){
  const time=Date.parse(row.measured_at)
  // A missing full hour or a pause well above observed cadence remains a break; no fabricated readings or averaging.
  if(previous!==undefined&&(time-previous>gap||Math.floor(time/HOUR)-Math.floor(previous/HOUR)>1))points.push({time:(previous+time)/2,mq135_raw:null,temperature_c:null,humidity_pct:null,gps_accuracy_m:null,count:null})
  points.push({time,measurement_id:row.measurement_id,hour_start:row.hour_start??null,mq135_raw:number(row.mq135_raw),temperature_c:number(row.temperature_c),humidity_pct:number(row.humidity_pct),gps_accuracy_m:number(row.gps_accuracy_m),count:number(row.sample_count)})
  previous=time
 }
 return points
}
export function shiftIndividualSeries(points:ChartPoint[],duration:number):ChartPoint[]{return points.map(point=>({...point,time:point.time+duration,previousRaw:point.mq135_raw,previousTemperature:point.temperature_c,previousHumidity:point.humidity_pct,previousGps:point.gps_accuracy_m,mq135_raw:null,temperature_c:null,humidity_pct:null,gps_accuracy_m:null}))}
export function pointTickStep(span:number){const target=Math.max(1000,span/6);return [1000,5000,10000,30000,60000,300000,600000,1800000,HOUR,2*HOUR,4*HOUR,6*HOUR,12*HOUR].find(value=>value>=target)??Math.ceil(target/HOUR)*HOUR}
