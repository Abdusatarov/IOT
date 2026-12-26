import {useId,useMemo,useState} from 'react'
import {Brush,CartesianGrid,Line,LineChart,ReferenceArea,ResponsiveContainer,Tooltip,XAxis,YAxis} from 'recharts'
import type {Reading} from './live'
import {analysisSeries,alignComparison} from './analysisSeries'
import type {ChartPoint} from './analysisSeries'
import {formatDateTime,formatValue,chartTime,formatPointTime,pointAxisTime} from './time'
import {Button,EmptyState} from './components/UI'
import {metricScale} from './chartScale'
import {HOUR} from './analysisClient'
import {individualSeries,shiftIndividualSeries,pointTickStep} from './individualSeries'
type PreviousKey='previousRaw'|'previousTemperature'|'previousHumidity'|'previousGps'
const airMetrics=[{key:'mq135_raw' as const,label:'MQ-135 raw',unit:'raw',color:'var(--a-raw)',previous:'previousRaw'},{key:'temperature_c' as const,label:'Температура',unit:'°C',color:'var(--a-temp)',previous:'previousTemperature'},{key:'humidity_pct' as const,label:'Влажность',unit:'%',color:'var(--a-humidity)',previous:'previousHumidity'}]
const gpsMetrics=[{key:'gps_accuracy_m' as const,label:'Точность GPS',unit:'м',color:'var(--a-accent)',previous:'previousGps'}]
export default function AnalysisCharts({rows,previous,from,to,gpsOnly=false,withBrush=false,individual=false}:{rows:Reading[];previous:Reading[];from:number;to:number;gpsOnly?:boolean;withBrush?:boolean;individual?:boolean}){
 const metrics=gpsOnly?gpsMetrics:airMetrics
 const id=useId(),[zoom,setZoom]=useState<[number,number]|null>(null),[selection,setSelection]=useState<[number,number]|null>(null),[hover,setHover]=useState(gpsOnly?'gps_accuracy_m':'mq135_raw')
 const start=from||rows.reduce((min,row)=>Math.min(min,Date.parse(row.measured_at)),Infinity),duration=to-start
 const data=useMemo(()=>individual?individualSeries(rows,start,to):alignComparison(analysisSeries(rows,from,to),previous.length?analysisSeries(previous,start-duration,start):[],duration),[rows,previous,from,to,start,duration,individual])
 const precisePrevious=useMemo(()=>individual&&previous.length?shiftIndividualSeries(individualSeries(previous,start-duration,start),duration):[],[individual,previous,start,duration])
 const previousByTime=useMemo(()=>new Map(precisePrevious.map(point=>[point.time,point])),[precisePrevious])
 const bounds=zoom??[start,to],shown=data.filter(p=>p.time>=bounds[0]&&p.time<=bounds[1]),shownPrevious=individual?precisePrevious.filter(p=>p.time>=bounds[0]&&p.time<=bounds[1]):data.filter(p=>p.time>=bounds[0]&&p.time<=bounds[1])
 const pointCount=data.filter(point=>metrics.some(metric=>typeof point[metric.key]==='number'&&Number.isFinite(point[metric.key]))).length
 const brushStart=Math.max(0,data.findIndex(point=>point.time>=bounds[0])),afterEnd=data.findIndex(point=>point.time>bounds[1]),brushEnd=afterEnd<0?data.length-1:Math.max(brushStart,afterEnd-1)
 const tickStep=individual?pointTickStep(bounds[1]-bounds[0]):Math.max(HOUR,Math.ceil((bounds[1]-bounds[0])/(6*HOUR))*HOUR)
 const ticks:number[]=[];for(let time=Math.ceil(bounds[0]/tickStep)*tickStep;time<=bounds[1];time+=tickStep)ticks.push(time)
 const onTime=(event:React.PointerEvent<HTMLDivElement>)=>{const rect=event.currentTarget.getBoundingClientRect();return bounds[0]+Math.max(0,Math.min(1,(event.clientX-rect.left-56)/Math.max(1,rect.width-76)))*(bounds[1]-bounds[0])}
 if(!rows.length)return <EmptyState title="Нет показаний за этот период" description="Выберите другое устройство или более длинный период."/>
 const tooltip=(point:ChartPoint)=><div className="a-tooltip"><strong>{individual?formatPointTime(point.time):formatDateTime(point.time)}</strong>{metrics.map(m=><div key={m.key}><i style={{background:m.color}}/><span>{m.label}</span><b>{formatValue(point[m.key]??null)} {m.unit}</b>{previous.length>0&&<small>Пред. в это время: {formatValue(point[m.previous as PreviousKey]??null)} {m.unit}</small>}</div>)}<small>Отсчётов: {point.count??'—'} · Алматы, UTC+5</small>{individual&&point.hour_start&&<small>Сохранённое среднее за час</small>}</div>
 return <>
  <div className="a-chart-toolbar"><span>{formatDateTime(bounds[0])} — {formatDateTime(bounds[1])} · UTC+5</span><Button variant="ghost" disabled={!zoom} onClick={()=>setZoom(null)}>Сбросить</Button></div>
  {pointCount<3&&<p className="a-muted" role="status">Пока мало данных</p>}
  <div className="a-panels">{metrics.map((m,index)=>{
   const vals=[...shown.map(p=>p[m.key]),...shownPrevious.map(p=>p[m.previous as PreviousKey]??null)].filter((v):v is number=>typeof v==='number'&&Number.isFinite(v))
   const scale=metricScale(m.key,vals)
   const visibleCount=shown.filter(point=>typeof point[m.key]==='number').length,previousCount=shownPrevious.filter(point=>typeof point[m.previous as PreviousKey]==='number').length
   return <section className="a-panel" key={m.key} aria-label={`График: ${m.label}`}><div className="a-panel-label"><i style={{background:m.color}}/>{m.label}<span>{m.unit}</span></div><div className="a-plot" onMouseEnter={()=>setHover(m.key)} onTouchStart={()=>setHover(m.key)} onPointerDown={e=>{if(e.button!==0||(e.target instanceof Element&&e.target.closest('.recharts-brush')))return;const time=onTime(e);setSelection([time,time]);e.currentTarget.setPointerCapture(e.pointerId)}} onPointerMove={e=>{if(selection)setSelection([selection[0],onTime(e)])}} onPointerUp={e=>{if(selection&&Math.abs(selection[0]-onTime(e))>(bounds[1]-bounds[0])*.015)setZoom([Math.min(selection[0],onTime(e)),Math.max(selection[0],onTime(e))]);setSelection(null)}} onPointerCancel={()=>setSelection(null)}>
    <ResponsiveContainer width="100%" height="100%"><LineChart data={withBrush?data:shown} syncId={id} syncMethod="value" margin={{top:8,right:20,bottom:8,left:0}}>
     <CartesianGrid stroke="var(--a-border)" vertical={false}/><XAxis dataKey="time" type="number" domain={bounds} ticks={ticks} allowDataOverflow tickFormatter={t=>individual?pointAxisTime(Number(t),bounds[1]-bounds[0]):chartTime(Number(t),duration<=48*HOUR)} minTickGap={48} tick={{fill:'var(--a-muted)',fontSize:13}} axisLine={false} tickLine={false} hide={index<metrics.length-1}/>
     <YAxis width={56} domain={scale.domain} ticks={scale.ticks} interval={0} allowDataOverflow tickFormatter={formatValue} tick={{fill:'var(--a-muted)',fontSize:13}} axisLine={false} tickLine={false}/>
     <Tooltip content={props=>{const point=(props.payload?.find(item=>item.dataKey===m.key)?.payload as ChartPoint|undefined)??data.find(item=>item.time===Number(props.label));if(!point||hover!==m.key||!props.active)return null;const other=individual?previousByTime.get(point.time):undefined;return tooltip(individual?{...point,previousRaw:other?.previousRaw??null,previousTemperature:other?.previousTemperature??null,previousHumidity:other?.previousHumidity??null}:point)}} cursor={{stroke:'var(--a-muted)',strokeDasharray:'3 3'}}/>
     {previous.length>0&&<Line type="linear" data={individual?shownPrevious:undefined} dataKey={m.previous} stroke={m.color} strokeWidth={1.5} strokeDasharray="5 4" dot={previousCount<=24?{r:2.5,strokeWidth:1}:false} connectNulls={false} isAnimationActive={false}/>}
     <Line type="linear" dataKey={m.key} stroke={m.color} strokeWidth={2} dot={visibleCount<=24?{r:3,strokeWidth:1}:false} activeDot={{r:4}} connectNulls={false} isAnimationActive={false}/>
     {withBrush&&pointCount>24&&index===metrics.length-1&&<Brush dataKey="time" ariaLabel="Границы видимого периода: стрелки влево и вправо" height={24} startIndex={brushStart} endIndex={brushEnd} tickFormatter={time=>chartTime(Number(time),duration<=48*HOUR)} travellerWidth={8} stroke="var(--a-border)" fill="var(--a-surface)" onChange={range=>{if(range.startIndex!==undefined&&range.endIndex!==undefined&&range.endIndex>range.startIndex)setZoom([data[range.startIndex].time,data[range.endIndex].time])}}/>}
     {selection&&<ReferenceArea x1={Math.min(...selection)} x2={Math.max(...selection)} fill={m.color} fillOpacity={.12} strokeOpacity={0}/>}
    </LineChart></ResponsiveContainer>
   </div></section>
  })}</div>
  <p className="a-muted">{individual?'Каждая сохранённая запись показана на своём времени, без дополнительного усреднения. Выделите участок, чтобы приблизить. Полные пропущенные часы разрывают линию.':'Выделите участок по горизонтали, чтобы приблизить. На графике средние записей по часовым интервалам; длинная история укрупняется. Пропуски показаны разрывами.'}</p>
 </>
}
