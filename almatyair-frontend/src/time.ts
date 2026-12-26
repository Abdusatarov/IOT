export const TIME_ZONE='Asia/Almaty'
export function formatDateTime(value:number|string){
 const time=typeof value==='number'?value:Date.parse(value)
 return Number.isFinite(time)?new Intl.DateTimeFormat('ru-RU',{timeZone:TIME_ZONE,day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit',hour12:false}).format(time):'—'
}
export function chartTime(value:number,daily:boolean){return new Intl.DateTimeFormat('ru-RU',daily?{timeZone:TIME_ZONE,hour:'2-digit',minute:'2-digit',hour12:false}:{timeZone:TIME_ZONE,day:'2-digit',month:'2-digit'}).format(value)}
export function formatValue(value:number|null){return value===null||!Number.isFinite(value)?'—':value.toLocaleString('ru-RU',{maximumFractionDigits:1})}

export function formatPointTime(value:number){return Number.isFinite(value)?new Intl.DateTimeFormat('ru-RU',{timeZone:TIME_ZONE,day:'2-digit',month:'short',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false}).format(value):'—'}
export function pointAxisTime(value:number,span:number){return new Intl.DateTimeFormat('ru-RU',{timeZone:TIME_ZONE,...(span>48*3600000?{day:'2-digit' as const,month:'2-digit' as const}:{}),hour:'2-digit',minute:'2-digit',...(span<=600000?{second:'2-digit' as const}:{}),hour12:false}).format(value)}
