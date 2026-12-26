import type {Reading} from './live'
export type Resolution='hour'|'detail'
export const HOUR=3600000,DAY=24*HOUR
const windows=new Map<string,{from:number;to:number;rows:Reading[]}>()
const slice=(rows:Reading[],from:number,to:number)=>rows.filter(r=>{const t=Date.parse(r.measured_at);return t>=from&&t<=to})
export async function loadAnalysis(device:string,from:number,to:number,signal:AbortSignal,refresh=false,onProgress?:(rows:Reading[])=>void,resolution:Resolution='hour'):Promise<Reading[]>{
 signal.throwIfAborted()
 const today=Math.floor(Date.now()/DAY)*DAY
 const cacheKey=`${resolution}:${device}`,old=windows.get(cacheKey),overlap=old&&from<=old.to&&to>=old.from
 const ranges:[number,number][]=[]
 if(!overlap)ranges.push([from,to])
 else{
  if(from<old.from)ranges.push([from,old.from])
  if(to>old.to)ranges.push([old.to,to])
  if(refresh&&to>=today)ranges.push([Math.max(from,today),to])
 }
 if(!ranges.length)return slice(old!.rows,from,to)
 const merged:[number,number][]=[]
 for(const range of ranges.sort((a,b)=>a[0]-b[0])){const last=merged[merged.length-1];if(last&&range[0]<=last[1])last[1]=Math.max(last[1],range[1]);else merged.push([...range])}
 let result=overlap?[...old.rows]:[]
 for(const [start,finish] of merged){
  const q=new URLSearchParams({to:new Date(finish).toISOString()});if(resolution==='detail')q.set('resolution','detailed');if(device)q.set('device_id',device);if(start)q.set('from',new Date(start).toISOString())
  const rows:Reading[]=[]
  for(let offset=0;;offset+=1000){
   const response=await fetch(`/api/v1/measurements?${q}&limit=1000&offset=${offset}`,{signal})
   if(!response.ok)throw Error(`HTTP ${response.status}`)
   const body=await response.json()
   if(resolution==='detail'&&body.resolution!=='detailed')throw Error('Сервер не подтвердил подробные данные')
   if(!Array.isArray(body.measurements)||!Number.isFinite(body.total))throw Error('Некорректный ответ API')
   rows.push(...body.measurements)
   onProgress?.(slice([...result.filter(r=>{const t=Date.parse(r.measured_at);return t<start||t>finish}),...rows],from,to))
   if(rows.length>=body.total||!body.measurements.length)break
  }
  result=[...result.filter(r=>{const t=Date.parse(r.measured_at);return t<start||t>finish}),...rows]
 }
 signal.throwIfAborted()
 const concurrent=windows.get(cacheKey),join=concurrent&&from<=concurrent.to&&to>=concurrent.from
 const unique=new Map([...(join?concurrent.rows:[]),...result].map(r=>[r.measurement_id,r]))
 result=[...unique.values()].sort((a,b)=>Date.parse(a.measured_at)-Date.parse(b.measured_at))
 windows.set(cacheKey,{from:Math.min(from,overlap?old.from:from,join?concurrent.from:from),to:Math.max(to,overlap?old.to:to,join?concurrent.to:to),rows:result})
 return slice(result,from,to)
}

export function metricStats(rows:Reading[],field:'mq135_raw'|'temperature_c'|'humidity_pct'|'gps_accuracy_m'){
 const values=rows.flatMap(r=>typeof r[field]==='number'&&Number.isFinite(r[field])?[r[field] as number]:[])
 return values.length?{min:values.reduce((min,value)=>Math.min(min,value),Infinity),avg:values.reduce((a,b)=>a+b,0)/values.length,max:values.reduce((max,value)=>Math.max(max,value),-Infinity)}:null
}

export function clearAnalysisCache(){windows.clear()}
