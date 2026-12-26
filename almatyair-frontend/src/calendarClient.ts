import type {CalendarDay} from './calendarData'
const cache=new Map<string,CalendarDay[]>()
export function cachedCalendar(year:number,device:string){return cache.get(`${year}:${device}`)}
export async function loadCalendarYear(year:number,device:string,signal:AbortSignal,refresh=false){
 signal.throwIfAborted()
 const key=`${year}:${device}`,old=cache.get(key)
 if(old&&!refresh)return old
 const query=new URLSearchParams({year:String(year)});if(device!=='Весь город')query.set('device_id',device)
 const response=await fetch('/api/v1/calendar?'+query,{signal})
 if(!response.ok)throw Error('HTTP '+response.status)
 const body=await response.json();signal.throwIfAborted()
 if(body.timezone!=='UTC'||!Array.isArray(body.days)||body.days.some((d:CalendarDay)=>typeof d.date!=='string'||!d.date.startsWith(year+'-')||!Number.isInteger(d.count)||d.count<0||[d.avg,d.min,d.max].some(v=>v!==null&&(typeof v!=='number'||!Number.isFinite(v)))))throw Error('Некорректная сводка календаря')
 cache.set(key,body.days)
 return body.days as CalendarDay[]
}
