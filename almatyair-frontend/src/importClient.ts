import {clearAnalysisCache} from './analysisClient'
export type ImportHour={device_id:string;hour_start:string;complete:boolean;status?:string;missing:number;reason:string}
export type ImportProgress={sent:number;total:number;accepted:number;duplicates:number;rejected:number;issues:{index:number;message:string}[];storage?:{detailedSaved:number;rebuiltHours:number;incompleteHours:ImportHour[]}}
export function parseImportText(text:string):unknown[]{
 const value=JSON.parse(text.replace(/^\uFEFF/,'')) as unknown
 const items=Array.isArray(value)?value:value&&typeof value==='object'&&'measurements' in value?(value as {measurements:unknown}).measurements:null
 if(!Array.isArray(items)||!items.length)throw Error('Нужен непустой массив измерений или объект с массивом measurements.')
 return items
}
export async function importMeasurements(items:unknown[],key:string,signal:AbortSignal,onProgress:(value:ImportProgress)=>void):Promise<ImportProgress>{
 const hourStates=new Map<string,ImportHour>()
 const progress:ImportProgress={sent:0,total:items.length,accepted:0,duplicates:0,rejected:0,issues:[]}
 for(let offset=0;offset<items.length;offset+=1000){
  signal.throwIfAborted();const batch=items.slice(offset,offset+1000)
  const response=await fetch('/api/v1/import',{method:'POST',signal,headers:{'Content-Type':'application/json',...(key?{'X-API-Key':key}:{})},body:JSON.stringify({measurements:batch})})
  if(!response.ok)throw Error(response.status===401?'Нужен правильный ключ доступа.':response.status===403?'Импорт недоступен по этому адресу. Используйте разрешённый сервер.':`Не удалось отправить измерения (HTTP ${response.status}).`)
  const result=await response.json()
  signal.throwIfAborted()
  const counts=[result.accepted,result.duplicates,result.rejected]
  if(!counts.every(n=>Number.isInteger(n)&&n>=0)||counts.reduce((a,b)=>a+b,0)!==batch.length)throw Error('Сервер вернул неполный результат импорта.')
  clearAnalysisCache()
  if(result.storage&&Number.isInteger(result.storage.detailed_saved)&&result.storage.detailed_saved>=0){
   const previousSaved=progress.storage?.detailedSaved??0
   if(Array.isArray(result.storage.hours))for(const hour of result.storage.hours){if(typeof hour.device_id==='string'&&typeof hour.hour_start==='string'&&typeof hour.complete==='boolean')hourStates.set(hour.device_id+'@'+hour.hour_start,hour)}
   progress.storage={detailedSaved:previousSaved+result.storage.detailed_saved,rebuiltHours:[...hourStates.values()].filter(hour=>hour.complete&&hour.status==='rebuilt').length,incompleteHours:[...hourStates.values()].filter(hour=>!hour.complete)}
  }
  progress.sent+=batch.length;progress.accepted+=result.accepted;progress.duplicates+=result.duplicates;progress.rejected+=result.rejected
  if(Array.isArray(result.results))for(const item of result.results){if(item.status==='rejected'&&progress.issues.length<5)progress.issues.push({index:offset+(Number.isInteger(item.index)?item.index:0),message:JSON.stringify(item.details??[]).slice(0,500)})}
  onProgress({...progress,issues:[...progress.issues]})
 }
 return progress
}
