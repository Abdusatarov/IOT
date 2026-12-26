import type {Reading} from './live'
export const DAY_MS=86400000
export function validCalendarDate(value:string|null):value is string{
 if(!value||!/^\d{4}-\d{2}-\d{2}$/.test(value))return false
 const time=Date.parse(value+'T00:00:00Z')
 return Number.isFinite(time)&&new Date(time).toISOString().slice(0,10)===value&&Number(value.slice(0,4))>=2000&&Number(value.slice(0,4))<=2100
}
export function localDayWindow(date:string){
 if(!validCalendarDate(date))throw Error('Некорректная дата')
 const from=Date.parse(date+'T00:00:00+05:00')
 return {from,to:from+DAY_MS}
}
export function inDay(rows:Reading[],from:number,to:number){return rows.filter(row=>{const time=Date.parse(row.measured_at);return time>=from&&time<to})}
export function dayCoverage(rows:Reading[],from:number,to:number){
 const valid=inDay(rows,from,to)
 return {records:valid.length,devices:new Set(valid.map(row=>row.device_id)).size,hours:new Set(valid.map(row=>Math.floor((Date.parse(row.measured_at)-from)/3600000))).size}
}
export function monthDates(year:number,month:number){
 const start=Date.UTC(year,month-1,1),length=new Date(Date.UTC(year,month,0)).getUTCDate(),offset=(new Date(start).getUTCDay()+6)%7
 return {offset,dates:Array.from({length},(_,i)=>new Date(start+i*DAY_MS).toISOString().slice(0,10))}
}
export function analysisDayHref(device:string,date:string){if(!validCalendarDate(date))throw Error('Некорректная дата');return '#/analytics?'+new URLSearchParams({device,hours:'24',day:date})}

export function calendarKeyDate(date:string,key:string){
 if(!validCalendarDate(date))return null
 const year=Number(date.slice(0,4)),first=Date.UTC(year,0,1),last=Date.UTC(year,11,31),current=Date.parse(date+'T00:00:00Z')
 const step=key==='ArrowLeft'?-1:key==='ArrowRight'?1:key==='ArrowUp'?-7:key==='ArrowDown'?7:null
 const target=key==='Home'?first:key==='End'?last:step!==null?Math.min(last,Math.max(first,current+step*DAY_MS)):null
 return target===null?null:new Date(target).toISOString().slice(0,10)
}
