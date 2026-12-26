type Metric='mq135_raw'|'temperature_c'|'humidity_pct'|'gps_accuracy_m'
export function metricScale(metric:Metric,values:(number|null)[]):{domain:[number,number];ticks:number[]}{
 if(metric==='humidity_pct')return {domain:[0,100],ticks:[0,25,50,75,100]}
 const finite=values.filter((v):v is number=>typeof v==='number'&&Number.isFinite(v))
 let min=finite.length?finite.reduce((min,value)=>Math.min(min,value),Infinity):0,max=finite.length?finite.reduce((max,value)=>Math.max(max,value),-Infinity):1
 const span=Math.max(metric==='temperature_c'?5:1,max-min),middle=(min+max)/2
 min=middle-span*.6;max=middle+span*.6
 const rough=(max-min)/4,power=10**Math.floor(Math.log10(rough)),fraction=rough/power
 const step=Math.max(1,(fraction<=1?1:fraction<=2?2:fraction<=5?5:10)*power)
 const low=(metric==='mq135_raw'||metric==='gps_accuracy_m')?Math.max(0,Math.floor(min/step)*step):Math.floor(min/step)*step
 const high=Math.max(low+step,Math.ceil(max/step)*step)
 const ticks:number[]=[];for(let n=low;n<=high;n+=step)ticks.push(n)
 return {domain:[low,high],ticks}
}
