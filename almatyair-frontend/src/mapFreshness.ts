import type {Reading} from './live'
export const STALE_AFTER_MS=2*60*60*1000
export const hasCoordinates=(r:Reading)=>r.latitude!==null&&r.longitude!==null&&Number.isFinite(r.latitude)&&Number.isFinite(r.longitude)&&Math.abs(r.latitude)<=90&&Math.abs(r.longitude)<=180
export const isStale=(r:Reading,reference:number)=>reference-Date.parse(r.measured_at)>STALE_AFTER_MS
