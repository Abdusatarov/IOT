import {lazy,Suspense,useEffect,useMemo,useState} from 'react'
import {ArrowUpRight,CalendarDays,Clock,Droplets,MapPin,Radio,Thermometer} from 'lucide-react'
import type {Reading} from './live'
import {MapCanvas} from './AirMap'
import {useAnalysis} from './useAnalysis'
import {HOUR} from './analysisClient'
import {hasCoordinates,isStale} from './mapFreshness'
import {latestMetric} from './overviewModel'
import {Button,DeviceCombobox,EmptyState,ErrorState,SegmentedControl,Skeleton} from './components/UI'
import type {Page} from './navigation'
import {formatDateTime,formatValue} from './time'
import './analysis-v2.css'
import './overview-v2.css'
const Charts=lazy(()=>import('./AnalysisCharts'))
const Pulse=lazy(()=>import('./components/AirSummary'))
type Props={rows:Reading[];latest:Reading[];devices:string[];district:string;onDevice:(value:string)=>void;hours:number;onPeriodChange:(hours:number)=>void;error:string;loading:boolean;onRetry:()=>void;palette:string[];min:number;max:number;onNavigate:(page:Page,device?:string)=>void}
const metrics=[{key:'mq135_raw' as const,label:'MQ-135 raw',unit:'raw',icon:Radio},{key:'temperature_c' as const,label:'Температура',unit:'°C',icon:Thermometer},{key:'humidity_pct' as const,label:'Влажность',unit:'%',icon:Droplets}]
export default function Overview({rows,latest,devices,district,onDevice,hours,onPeriodChange,error,loading,onRetry,palette,min,max,onNavigate}:Props){
 const [clock,setClock]=useState(Date.now),[compare,setCompare]=useState(false),[pulse,setPulse]=useState(true)
 useEffect(()=>{const timer=setInterval(()=>setClock(Date.now()),30000);return()=>clearInterval(timer)},[])
 const end=latest.reduce((time,row)=>Math.max(time,Date.parse(row.measured_at)||0),0),start=end-hours*HOUR,device=district==='Весь город'?'':district
 const history=useAnalysis(device,start,end,!!end),previous=useAnalysis(device,start-hours*HOUR,start,compare&&!!end)
 const cards=useMemo(()=>metrics.map(metric=>({...metric,...latestMetric(latest,metric.key,clock)})),[latest,clock])
 const stale=latest.filter(row=>isStale(row,clock)).length,openHour=latest.some(row=>row.hour_start&&clock>=Date.parse(row.hour_start)&&clock<Date.parse(row.hour_start)+HOUR)
 const chartWindow=history.loadedWindow??{device,from:start,to:end},chartDevice=chartWindow.device||'Все устройства',chartHours=Math.round((chartWindow.to-chartWindow.from)/HOUR)
 const chartRows=history.rows.length?history.rows:history.partial,comparisonReady=compare&&history.matches&&previous.matches&&!previous.busy&&!previous.error,noComparison=comparisonReady&&!previous.rows.length
 const participating=new Set(history.rows.map(row=>row.device_id)).size
 const oldGraph=!!history.rows.length&&(history.busy||!history.matches&&!!history.error)
 function period(value:number){setCompare(false);onPeriodChange(value)}
 return <div className="overview-v2 analysis-v2">
  <header className="o-heading"><div><h1>Обзор</h1><p><Clock size={14} aria-hidden="true"/>{end?`Обновлено: ${formatDateTime(end)}`:loading?'Обновляем показания…':error?'Обновление недоступно':'Измерений пока нет'}<span>Алматы · UTC+5</span></p></div><DeviceCombobox devices={devices} value={district} onChange={onDevice}/></header>
  <details className="o-pulse" open={pulse} onToggle={event=>setPulse(event.currentTarget.open)}><summary>Пульс наблюдений <span>Недельная сводка и персонаж</span></summary>{pulse&&<Suspense fallback={<Skeleton style={{height:240}}/>}><Pulse latest={latest} device={district} onAnalyze={()=>onNavigate('analytics')}/></Suspense>}</details>
  {(error||history.error)&&<><ErrorState onRetry={()=>{onRetry();history.reload()}}/>{rows.length>0&&<p className="o-muted" role="status">Показаны ранее загруженные данные. Обновление не удалось.</p>}</>}
  {latest.length>0&&<div className="o-status"><span>{latest.length} устройств в выборке</span>{stale>0&&<span>{stale} давно не обновлялись (&gt; 2 ч)</span>}{openHour&&<span>Текущий час ещё дополняется</span>}{latest.some(row=>row.is_synthetic===true)&&<span>Есть демоданные</span>}</div>}
  <div className="o-primary">
   <section className="o-metrics" aria-label="Последние показания">{cards.map(({key,label,unit,icon:Icon,value,count,stale:old})=><article className="o-card" key={key} data-metric={key}><div className="o-card-label"><span>{label}</span><Icon size={18} strokeWidth={1.5} aria-hidden="true"/></div>{loading&&!rows.length?<Skeleton style={{height:40,width:'55%'}}/>:<div className="o-value"><strong>{formatValue(value)}</strong><span>{unit}</span></div>}<p>{district==='Весь город'?`Среднее последних показаний · ${count} устройств`:count?'Последнее показание устройства':'Нет значения у устройства'}</p>{old>0&&<small>{old===count?'Давно не обновлялось':`${old} из ${count} записей старше 2 ч`}</small>}</article>)}</section>
   <section className="o-map o-card"><div className="o-section-heading"><div><h2>Устройства на карте</h2><p><MapPin size={14} aria-hidden="true"/>Алматы · {district==='Весь город'?'все устройства':district}</p></div><Button onClick={()=>onNavigate('map')}>Карта<ArrowUpRight size={16}/></Button></div><div className="o-mini-map">{loading&&!rows.length?<Skeleton style={{height:'100%'}}/>:error&&!rows.length?<EmptyState title="Карта временно недоступна" description="Повторите загрузку измерений кнопкой выше."/>:!latest.some(hasCoordinates)?<EmptyState title="Нет точек с координатами" description="Измерения остаются в истории. Выберите другое устройство."/>:<MapCanvas stations={latest} compact palette={palette} min={min} max={max} referenceTime={clock} onSelect={row=>onNavigate('map',row.device_id)}/>}</div><p className="o-map-note">Цвет — относительный сигнал raw. Серые точки давно не обновлялись.</p></section>
  </div>
  <section className="o-history o-card"><div className="o-section-heading"><div><h2>История показаний</h2><p>{chartDevice} · средние сохранённых записей по часам</p></div><SegmentedControl label="Период обзора" value={String(hours)} onChange={value=>period(Number(value))} options={[{value:'24',label:'24 часа'},{value:'168',label:'7 дней'},{value:'720',label:'30 дней'}]}/></div><div className="o-history-actions"><span>{history.busy?'Загружаем выбранный период…':history.error||error?'Не удалось обновить выбранный период':history.matches?`${history.rows.length.toLocaleString('ru-RU')} записей · ${participating} устройств`:'Нет загруженных записей'}</span><Button aria-pressed={compare} disabled={!end||noComparison} onClick={()=>setCompare(value=>!value)}>{noComparison?'Нет данных за предыдущий период':compare?'Убрать сравнение':'Сравнить с предыдущим периодом'}</Button></div>
   {previous.error&&compare&&<ErrorState onRetry={previous.reload}/>}{compare&&previous.busy&&<p className="o-muted" role="status">Загружаем сравнение…</p>}{history.busy&&<p className="o-muted" role="status">{history.rows.length?'Обновляем данные. Прежний график показан бледнее.':'Загружаем историю…'}</p>}
   <div className={oldGraph?'a-stale-chart':''} aria-busy={history.busy}>{chartRows.length?<Suspense fallback={<GraphSkeleton/>}><Charts key={`${chartWindow.device}:${chartHours}`} rows={chartRows} previous={comparisonReady?previous.rows:[]} from={chartWindow.from} to={chartWindow.to} withBrush/></Suspense>:loading||history.busy?<GraphSkeleton/>:error||history.error?<EmptyState title="История временно недоступна" description="Повторите загрузку кнопкой выше. Данные не подменяются."/>:<EmptyState title="За этот период нет показаний" description="Выберите другое устройство или период."/>}</div>
   <p className="a-calibration">Относительный сигнал датчика, не AQI и не ppm.</p>
  </section>

  <footer className="o-footer"><span>Карточки показывают последние доступные записи, в том числе старые; графики — выбранный интервал.</span><Button variant="ghost" onClick={()=>onNavigate('calendar')}><CalendarDays size={18}/>Календарь<ArrowUpRight size={16}/></Button><Button variant="ghost" onClick={()=>onNavigate('analytics')}>Подробный анализ<ArrowUpRight size={16}/></Button></footer>
 </div>
}
function GraphSkeleton(){return <div className="a-panels" role="status" aria-label="Загрузка трёх графиков">{[0,1,2].map(key=><Skeleton key={key} className="a-plot"/>)}</div>}
