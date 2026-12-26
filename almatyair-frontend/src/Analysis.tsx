import {lazy,Suspense,useEffect,useMemo,useRef,useState,useSyncExternalStore} from 'react'
import {ZoomIn} from 'lucide-react'
import type {Reading} from './live'
import {Button,EmptyState,ErrorState,SegmentedControl,Skeleton} from './components/UI'
import {formatDateTime,formatValue} from './time'
import {navigateHash,readPreference,savePreference} from './navigation'
import {isStale} from './mapFreshness'
import {HOUR,metricStats} from './analysisClient'
import {useAnalysis} from './useAnalysis'
import {inDay,localDayWindow,validCalendarDate} from './calendarWindow'
import {calendarDate} from './calendarData'
import './analysis-v2.css'
const Charts=lazy(()=>import('./AnalysisCharts'))
const subscribe=(cb:()=>void)=>{window.addEventListener('hashchange',cb);return()=>window.removeEventListener('hashchange',cb)}
const metrics=[{key:'mq135_raw' as const,label:'MQ-135 raw',unit:'raw'},{key:'temperature_c' as const,label:'Температура',unit:'°C'},{key:'humidity_pct' as const,label:'Влажность',unit:'%'}]
export default function Analysis({devices,end,initialDevice,onDevice,loading,error,onRetry}:{devices:Reading[];end:string|null;initialDevice?:string;onDevice:(id:string)=>void;loading:boolean;error:string;onRetry:()=>void}){
 const hash=useSyncExternalStore(subscribe,()=>window.location.hash),params=new URLSearchParams(hash.split('?')[1]??'')
 const sortedDevices=useMemo(()=>[...devices].sort((a,b)=>Date.parse(b.measured_at)-Date.parse(a.measured_at)),[devices])
 const preferred=readPreference('analysis-device',''),device=params.get('device')??initialDevice??(devices.some(r=>r.device_id===preferred)?preferred:sortedDevices[0]?.device_id??'')
 const requested=Number(params.get('hours')??24),period=[24,168,720,0].includes(requested)?requested:24
 const selectedEnd=devices.find(r=>r.device_id===device)?.measured_at??end
 const requestedDay=params.get('day'),day=validCalendarDate(requestedDay)?requestedDay:null,dayWindow=day?localDayWindow(day):null
 const to=dayWindow?.to??(selectedEnd?Date.parse(selectedEnd):0),from=dayWindow?.from??(period?to-period*HOUR:0),apiDevice=device==='Весь город'?'':device
 const detailAllowed=!!device&&device!=='Весь город',detailRequested=['points','detailed'].includes(params.get('detail')??'hour'),individual=detailAllowed&&detailRequested
 const resolution=individual?'detail' as const:'hour' as const
 const data=useAnalysis(apiDevice,from,to,!!device&&!!to,resolution)
 function changeDetail(points:boolean){const value=points?'detailed':'hour';const query=new URLSearchParams(params);query.set('device',device);query.set('hours',String(period));query.set('detail',value);navigateHash('/analytics?'+query)}
 const [compare,setCompare]=useState(false),[full,setFull]=useState(false),[page,setPage]=useState(0),[gpsOpen,setGpsOpen]=useState(false)
 const [clock,setClock]=useState(Date.now)
 useEffect(()=>{const timer=setInterval(()=>setClock(Date.now()),30000);return()=>clearInterval(timer)},[])
 const chart=useRef<HTMLElement>(null)
 const previous=useAnalysis(apiDevice,from-(to-from),from,compare&&period>0&&!!device&&!!to,resolution)
 const viewRows=useMemo(()=>{const source=data.matches?data.rows:[...data.partial].sort((a,b)=>Date.parse(a.measured_at)-Date.parse(b.measured_at));return day?inDay(source,from,to):source},[data.matches,data.rows,data.partial,day,from,to])
 const latest=viewRows[viewRows.length-1]??devices.find(r=>r.device_id===device&&Date.parse(r.measured_at)>=from&&(day?Date.parse(r.measured_at)<to:Date.parse(r.measured_at)<=to))
 const cards=useMemo(()=>metrics.map(m=>({...m,stats:metricStats(viewRows,m.key)})),[viewRows])
 const delta=viewRows.length>=2&&viewRows[0].mq135_raw!==null&&viewRows[viewRows.length-1].mq135_raw!==null?viewRows[viewRows.length-1].mq135_raw!-viewRows[0].mq135_raw!:null
 const gps=metricStats(data.matches?viewRows:[],'gps_accuracy_m')
 const compareReady=compare&&data.matches&&previous.matches&&!previous.error&&!previous.busy
 const comparisonRows=compareReady?(day?inDay(previous.rows,from-(to-from),from):previous.rows):[]
 const compareEmpty=compareReady&&!comparisonRows.length
 function change(id:string,hours:number,keepDay=false){savePreference('analysis-device',id);savePreference('analysis-hours',String(hours));savePreference('analysis-day',keepDay&&day?day:'');onDevice(id);setPage(0);setCompare(false);const q=new URLSearchParams({device:id,hours:String(hours)});if(keepDay&&day)q.set('day',day);if(detailRequested)q.set('detail','detailed');window.location.hash='/analytics?'+q}
 useEffect(()=>{
  if(!full)return
  const overflow=document.body.style.overflow,previous=document.activeElement as HTMLElement|null;document.body.style.overflow='hidden';chart.current?.querySelector<HTMLButtonElement>('button')?.focus()
  function key(e:KeyboardEvent){if(e.key==='Escape'){e.preventDefault();setFull(false)}if(e.key==='Tab'){const nodes=Array.from(chart.current?.querySelectorAll<HTMLButtonElement>('button:not([disabled])')??[]);if(e.shiftKey&&document.activeElement===nodes[0]){e.preventDefault();nodes[nodes.length-1]?.focus()}else if(!e.shiftKey&&document.activeElement===nodes[nodes.length-1]){e.preventDefault();nodes[0]?.focus()}}}
  document.addEventListener('keydown',key);return()=>{document.body.style.overflow=overflow;document.removeEventListener('keydown',key);previous?.focus()}
 },[full])
 const chartWindow=data.rows.length&&data.loadedWindow?data.loadedWindow:{device:apiDevice,from,to,resolution}
 const chartRows=data.rows.length?(day?inDay(data.rows,chartWindow.from,chartWindow.to):data.rows):viewRows
 const chartPeriod=chartWindow.from===0?'all':String(Math.round((chartWindow.to-chartWindow.from)/HOUR))
 const rows=[...(day?inDay(data.rows,chartWindow.from,chartWindow.to):data.rows)].reverse(),maxPage=Math.max(0,Math.ceil(rows.length/25)-1),currentPage=Math.min(page,maxPage)
 const stale=latest&&isStale(latest,clock)
 return <div className="analysis-v2">
  <header className="a-heading"><h1>Анализ</h1><label className="a-device"><span>Устройство</span><select aria-label="Устройство анализа" value={device} onChange={e=>change(e.target.value,period,true)}>{!devices.length&&<option value="">{loading?'Загрузка устройств…':error?'Нет соединения':'Нет устройств'}</option>}{(day||device==='Весь город')&&<option value="Весь город">Все устройства</option>}{sortedDevices.map(r=><option key={r.device_id} value={r.device_id}>{r.device_id} · {formatDateTime(r.measured_at)}</option>)}</select></label><SegmentedControl label="Период анализа" value={day?'day':String(period)} onChange={v=>{if(v!=='day')change(device,Number(v))}} options={[{value:'24',label:'Сутки'},{value:'168',label:'Неделя'},{value:'720',label:'Месяц'},{value:'0',label:'Всё'},...(day?[{value:'day',label:calendarDate(day)}]:[])]}/></header>
  {day&&<p className="a-muted a-day-caption">Выбранный день: {calendarDate(day)} · 00:00–24:00 Алматы. Записи следующих суток в этот день не включены.</p>}{(error||data.error)&&<><ErrorState onRetry={()=>{onRetry();data.reload()}}/>{data.rows.length>0&&<p className="a-muted" role="status">Показаны ранее загруженные данные. Обновление не удалось.</p>}</>}
  <div className="a-cards">{cards.map(m=><section className="a-card" key={m.key} data-metric={m.key}><span className="a-label">{m.label}</span>{loading&&!latest?<Skeleton style={{height:44}}/>:<div className="a-value">{formatValue(latest?.[m.key]??null)}<small>{m.unit}</small></div>}<dl className="a-stats">{[['Мин.',m.stats?.min],['Среднее',m.stats?.avg],['Макс.',m.stats?.max]].map(([name,value])=><div key={name}><dt>{name}</dt><dd>{data.busy&&!viewRows.length?'…':formatValue(typeof value==='number'?value:null)}</dd></div>)}</dl><time>{latest?formatDateTime(latest.measured_at):'Нет записи за период'}</time>{m.key==='mq135_raw'&&<small className="a-delta">Δ raw: {delta!==null&&delta>0?'+':''}{formatValue(delta)}</small>}{latest?.hour_start&&clock>=Date.parse(latest.hour_start)&&clock<Date.parse(latest.hour_start)+HOUR&&<small className="a-hour">Час не завершён</small>}{stale&&<small className="a-hour">Давно не обновлялось</small>}</section>)}</div>
  <section className={`a-chart-block ${full?'a-fullscreen':''}`} ref={chart} role={full?'dialog':undefined} aria-modal={full||undefined} aria-label="Графики измерений">
   <div className="a-section-heading"><div><h2>{chartWindow.device||'Все устройства'}</h2><span className="a-muted">{day&&data.matches?calendarDate(day):chartPeriod==='all'?'Вся сохранённая история':`${Number(chartPeriod)/24} дн.`} · Алматы, UTC+5</span></div><div className="a-actions"><Button aria-pressed={compare} disabled={!period||compareEmpty} onClick={()=>setCompare(v=>!v)}>{compareEmpty?'Нет данных за предыдущий период':compare?'Убрать сравнение':'Сравнить с предыдущим'}</Button><Button onClick={()=>setFull(v=>!v)}>{full?'Закрыть полный экран':'Во весь экран'}</Button></div></div>
   <div className="a-detail-control"><label><input type="checkbox" checked={individual} disabled={!detailAllowed} aria-describedby="analysis-detail-hint" onChange={event=>changeDetail(event.target.checked)}/><ZoomIn size={18} aria-hidden="true"/><span>Подробно</span></label><p id="analysis-detail-hint">{!detailAllowed?'Выберите одно устройство, чтобы увидеть его подробные измерения.':individual?`${data.matches?viewRows.length.toLocaleString('ru-RU'):'…'} подробных записей за выбранный период. Исходные значения и время, без объединения по часам.`:'Сначала показаны часовые средние. Подробные измерения загружаются только после включения этого режима.'}</p></div>
   <p className="a-muted">Источник графика: {chartWindow.resolution==='detail'?'подробные измерения':'часовые средние'}{!data.matches?' · предыдущие данные, обновляем выбор':''}.</p>
   {previous.error&&compare&&<ErrorState onRetry={previous.reload}/>}
   {data.busy&&<p className="a-loading" role="status">{data.rows.length?'Обновляем период… Старый график временно показан бледнее.':'Загружаем показания…'}</p>}
   {compare&&previous.busy&&<p className="a-loading" role="status">Загружаем предыдущий период…</p>}
   <div className={(data.busy||!data.matches&&!!data.error)&&data.rows.length?'a-stale-chart':''} aria-busy={data.busy}>{chartRows.length?<Suspense fallback={<ChartSkeleton/>}><Charts key={`${chartWindow.device}:${chartPeriod}:${day?chartWindow.from:''}:${chartWindow.resolution}`}  individual={chartWindow.resolution==='detail'} rows={chartRows} previous={comparisonRows} from={chartWindow.from} to={chartWindow.to}/></Suspense>:data.busy||loading?<ChartSkeleton/>:<EmptyState title="Нет измерений за выбранный период" description="Попробуйте другое устройство, неделю, месяц или всю историю."/>}</div>
   <p className="a-calibration">Относительный сигнал датчика, не AQI и не ppm. Статистика — по сохранённым записям.</p>
  </section>
  <details className="a-table-block"><summary>Таблица значений <span>{data.matches?rows.length.toLocaleString('ru-RU'):'…'} записей</span></summary><table><thead><tr><th>Время</th><th>raw</th><th>°C</th><th>%</th><th>Отсчёты</th></tr></thead><tbody>{rows.slice(currentPage*25,(currentPage+1)*25).map(r=><tr key={r.measurement_id}><td>{formatDateTime(r.measured_at)}</td><td>{formatValue(r.mq135_raw)}</td><td>{formatValue(r.temperature_c)}</td><td>{formatValue(r.humidity_pct)}</td><td>{r.sample_count??'—'}</td></tr>)}</tbody></table><div className="a-pagination"><Button disabled={!currentPage} onClick={()=>setPage(p=>p-1)}>Назад</Button><span>{currentPage+1} / {maxPage+1}</span><Button disabled={currentPage>=maxPage} onClick={()=>setPage(p=>p+1)}>Далее</Button></div></details>
  <details className="a-table-block" onToggle={event=>setGpsOpen(event.currentTarget.open)}><summary>Точность GPS</summary><p className="a-muted">Точность, заявленная источником координат. Отсутствующее значение не означает 0 метров.</p><div className="a-gps">Мин.: {formatValue(gps?.min??null)} м · Среднее: {formatValue(gps?.avg??null)} м · Макс.: {formatValue(gps?.max??null)} м</div>{gpsOpen&&(data.busy?<Skeleton className="a-plot"/>:gps&&data.matches?<Suspense fallback={<Skeleton className="a-plot"/>}><Charts gpsOnly individual={individual} rows={viewRows} previous={[]} from={from} to={to}/></Suspense>:<EmptyState title="Нет данных о точности GPS" description="Для выбранного периода источник не передал gps_accuracy_m."/>)}</details>
 </div>
}
function ChartSkeleton(){return <div className="a-panels" role="status" aria-label="Загрузка трёх графиков">{[0,1,2].map(i=><Skeleton key={i} className="a-plot"/>)}</div>}
