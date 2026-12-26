import {useEffect,useRef,useState,useSyncExternalStore} from 'react'
import {ArrowRight,CalendarDays,ChevronLeft,ChevronRight,X} from 'lucide-react'
import {Button,DeviceCombobox,EmptyState,ErrorState,Skeleton} from './components/UI'
import type {CalendarDay} from './calendarData'
import {calendarDate} from './calendarData'
import {cachedCalendar,loadCalendarYear} from './calendarClient'
import {calendarKeyDate,dayCoverage,inDay,localDayWindow,monthDates,validCalendarDate} from './calendarWindow'
import {useAnalysis} from './useAnalysis'
import {metricStats} from './analysisClient'
import {navigateHash,readPreference,savePreference} from './navigation'
import {formatValue,TIME_ZONE} from './time'
import './calendar-page.css'
const subscribe=(callback:()=>void)=>{window.addEventListener('hashchange',callback);return()=>window.removeEventListener('hashchange',callback)}
const monthName=(year:number,month:number)=>new Intl.DateTimeFormat('ru-RU',{month:'long',timeZone:'UTC'}).format(new Date(Date.UTC(year,month-1,1)))
export default function LiveCalendar({district,devices,onDevice,onAnalyze}:{district:string;devices:string[];onDevice:(device:string)=>void;onAnalyze:(device:string,date:string)=>void}){
 const hash=useSyncExternalStore(subscribe,()=>window.location.hash),params=new URLSearchParams(hash.split('?')[1]??'')
 const today=new Intl.DateTimeFormat('en-CA',{timeZone:TIME_ZONE,year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date()),currentYear=Number(today.slice(0,4)),currentMonth=Number(today.slice(5,7))
 const inputYear=Number(params.get('year')??readPreference('calendar-year',String(currentYear))),year=Number.isInteger(inputYear)&&inputYear>=2000&&inputYear<=currentYear?inputYear:currentYear
 const inputMonth=Number(params.get('month')??readPreference('calendar-month',String(currentMonth))),month=Number.isInteger(inputMonth)&&inputMonth>=1&&inputMonth<=12?inputMonth:currentMonth
 const requestedDay=params.get('day'),selected=validCalendarDate(requestedDay)&&Number(requestedDay.slice(0,4))===year?requestedDay:''
 function location(nextYear:number,nextMonth:number,date=''){
  savePreference('calendar-year',String(nextYear));savePreference('calendar-month',String(nextMonth));savePreference('calendar-day',date)
  const query=new URLSearchParams({device:district,year:String(nextYear),month:String(nextMonth)});if(date)query.set('day',date)
  navigateHash('/calendar?'+query)
 }
 function select(date:string){location(year,Number(date.slice(5,7)),date)}
 return <CalendarView key={`${year}:${district}`} year={year} currentYear={currentYear} month={month} district={district} devices={devices} onDevice={onDevice} selected={selected} onSelect={select} onClose={()=>location(year,month)} onYear={value=>location(value,month)} onMonth={value=>location(year,value)} onAnalyze={onAnalyze}/>
}
function CalendarView({year,currentYear,month,district,devices,onDevice,selected,onSelect,onClose,onYear,onMonth,onAnalyze}:{year:number;currentYear:number;month:number;district:string;devices:string[];onDevice:(value:string)=>void;selected:string;onSelect:(date:string)=>void;onClose:()=>void;onYear:(year:number)=>void;onMonth:(month:number)=>void;onAnalyze:(device:string,date:string)=>void}){
 const pendingFocus=useRef('')
 useEffect(()=>{if(pendingFocus.current){document.querySelector<HTMLButtonElement>(`button[data-date="${pendingFocus.current}"]`)?.focus();pendingFocus.current=''}},[month])
 const [days,setDays]=useState<CalendarDay[]|undefined>(()=>cachedCalendar(year,district)),[busy,setBusy]=useState(!days),[error,setError]=useState(''),[retry,setRetry]=useState(0)
 useEffect(()=>{
  const controller=new AbortController();let active=true
  async function run(refresh=false){setBusy(true);try{const result=await loadCalendarYear(year,district,controller.signal,refresh);if(active){setDays(result);setError('')}}catch(reason){if(active&&!controller.signal.aborted)setError(String(reason))}finally{if(active)setBusy(false)}}
  void run(retry>0||year===currentYear)
  const timer=year===currentYear?setInterval(()=>void run(true),60000):undefined
  return()=>{active=false;controller.abort();clearInterval(timer)}
 },[year,currentYear,district,retry])
 const lookup=new Map((days??[]).map(day=>[day.date,day])),length=(Date.UTC(year+1,0,1)-Date.UTC(year,0,1))/86400000,active=(days??[]).filter(day=>day.count>0).length,total=(days??[]).reduce((sum,day)=>sum+day.count,0)
 return <div className="calendar-page"><div className="calendar-content" inert={!!selected}>
  <header className="calendar-heading"><div><h1>Календарь</h1><p>История наблюдений — день за днём</p></div><CalendarDays size={24} aria-hidden="true"/></header>
  <div className="calendar-controls"><DeviceCombobox devices={devices} value={district} onChange={onDevice}/><label className="calendar-year">Год<select value={year} onChange={event=>onYear(Number(event.target.value))}>{Array.from({length:currentYear-2000+1},(_,i)=>currentYear-i).map(value=><option key={value}>{value}</option>)}</select></label><label className="calendar-date">Выбрать день<input type="date" min={`${year}-01-01`} max={`${year}-12-31`} value={selected} onChange={event=>{if(validCalendarDate(event.target.value)&&Number(event.target.value.slice(0,4))===year)onSelect(event.target.value)}}/></label></div>
  <div className="calendar-explanation"><strong>Записи по дням UTC</strong><p>Цвет отмечает наличие записей, а не уровень raw. Сводка сервера: 05:00–05:00 Алматы. Нажмите дату, чтобы посмотреть отдельный день с 00:00 до 24:00 Алматы.</p><span>Число часов с данными для годовой сетки пока недоступно.</span></div>
  {error&&<><ErrorState onRetry={()=>setRetry(value=>value+1)}/>{days&&<p className="calendar-note" role="status">Показана прежняя сводка. Обновить её не удалось.</p>}</>}
  <section className="calendar-summary" aria-label="Итоги года по UTC">{[{label:'Дней с записями',value:active},{label:'Дней без записей',value:length-active},{label:'Записей за год',value:total}].map(item=><article key={item.label}><span>{item.label}</span>{!days&&busy?<Skeleton style={{height:40,width:80}}/>:<strong>{days?item.value.toLocaleString('ru-RU'):'—'}</strong>}</article>)}</section>
  <div className="calendar-mobile-controls"><Button aria-label="Предыдущий месяц" disabled={month===1} onClick={()=>onMonth(month-1)}><ChevronLeft size={20}/></Button><label>Месяц<select value={month} onChange={event=>onMonth(Number(event.target.value))}>{Array.from({length:12},(_,i)=><option key={i} value={i+1}>{monthName(year,i+1)}</option>)}</select></label><Button aria-label="Следующий месяц" disabled={month===12} onClick={()=>onMonth(month+1)}><ChevronRight size={20}/></Button></div>
  {!days&&busy?<div className="calendar-loading" role="status" aria-label="Загрузка календаря">{[0,1,2].map(value=><Skeleton key={value} style={{height:320}}/>)}</div>:days?<><div className="calendar-months" aria-label={`Месяцы ${year} года`} aria-busy={busy}>{Array.from({length:12},(_,i)=>{
   const number=i+1,{offset,dates}=monthDates(year,number)
   return <section className={`calendar-month ${month===number?'is-current-month':''}`} key={number} aria-label={`${monthName(year,number)} ${year}`}><h2>{monthName(year,number)} <span>{year}</span></h2><div className="calendar-weekdays" aria-hidden="true">{['Пн','Вт','Ср','Чт','Пт','Сб','Вс'].map(day=><span key={day}>{day}</span>)}</div><div className="calendar-days">{Array.from({length:offset},(_,n)=><span key={`empty-${n}`} aria-hidden="true"/>)}{dates.map(date=>{const entry=lookup.get(date),present=!!entry&&entry.count>0;return <button type="button" key={date} data-date={date} data-present={present} aria-pressed={selected===date} aria-label={`${calendarDate(date)} · ${present?`${entry.count} записей за сутки UTC`:'нет записей за сутки UTC'} · открыть день по Алматы`} onClick={()=>onSelect(date)} onKeyDown={event=>{const next=calendarKeyDate(date,event.key);if(!next)return;event.preventDefault();const targetMonth=Number(next.slice(5,7));if(targetMonth!==month){pendingFocus.current=next;onMonth(targetMonth)}else document.querySelector<HTMLButtonElement>(`button[data-date="${next}"]`)?.focus()}}>{Number(date.slice(8))}{present&&<i aria-hidden="true"/>}</button>})}</div></section>
  })}</div><div className="calendar-legend"><span><i className="has-data"/>Есть записи UTC</span><span><i/>Нет записей UTC</span></div>{!days.length&&<EmptyState title="За этот год нет записей" description="Выберите другое устройство или год. Дату можно открыть для проверки суток Алматы."/>}</>:<EmptyState title="Календарь временно недоступен" description="Повторите загрузку кнопкой выше."/>}
  <p className="calendar-note">Годовая сетка не измеряет полноту наблюдений. Для подробностей загружается только выбранный день; вся годовая история не скачивается. Относительный сигнал датчика, не AQI и не ppm.</p>
 </div>{selected&&<DayPanel key={`${district}:${selected}`} date={selected} device={district} utcSummary={lookup.get(selected)} utcAvailable={days!==undefined} onClose={onClose} onAnalyze={()=>onAnalyze(district,selected)}/>}</div>
}
function DayPanel({date,device,utcSummary,utcAvailable,onClose,onAnalyze}:{date:string;device:string;utcSummary?:CalendarDay;utcAvailable:boolean;onClose:()=>void;onAnalyze:()=>void}){
 const {from,to}=localDayWindow(date),data=useAnalysis(device==='Весь город'?'':device,from,to,true),rows=inDay(data.matches?data.rows:data.partial,from,to),coverage=dayCoverage(rows,from,to)
 const box=useRef<HTMLElement>(null),closeRef=useRef(onClose)
 useEffect(()=>{closeRef.current=onClose})
 useEffect(()=>{
  const previous=document.activeElement as HTMLElement|null,overflow=document.body.style.overflow,background=Array.from(document.querySelectorAll<HTMLElement>('.shell-header,.shell-mobile-nav')).map(element=>({element,inert:element.inert}));background.forEach(({element})=>{element.inert=true});document.body.style.overflow='hidden';box.current?.querySelector<HTMLButtonElement>('button')?.focus()
  function key(event:KeyboardEvent){if(event.key==='Escape'){event.preventDefault();closeRef.current()}if(event.key==='Tab'){const nodes=Array.from(box.current!.querySelectorAll<HTMLElement>('button:not([disabled]),a[href],summary')),first=nodes[0],last=nodes[nodes.length-1];if(event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus()}else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus()}}}
  document.addEventListener('keydown',key);return()=>{background.forEach(({element,inert})=>{element.inert=inert});document.body.style.overflow=overflow;document.removeEventListener('keydown',key);if(previous?.isConnected)previous.focus();else document.getElementById('main-content')?.focus()}
 },[])
 return <div className="calendar-day-overlay" onClick={event=>{if(event.target===event.currentTarget)onClose()}}><section className="calendar-day-panel" ref={box} role="dialog" aria-modal="true" aria-labelledby="calendar-day-title"><header><div><span>День по Алматы</span><h2 id="calendar-day-title">{calendarDate(date)}</h2><p>{device==='Весь город'?'Все устройства':device} · 00:00–24:00 · UTC+5</p></div><Button variant="ghost" className="ui-icon-button" aria-label="Закрыть день" onClick={onClose}><X size={20}/></Button></header>
  {data.error&&<><ErrorState onRetry={data.reload}/>{rows.length>0&&<p className="calendar-note" role="status">Показаны ранее загруженные показания дня.</p>}</>}<p className="calendar-note" role="status">{data.busy?'Загружаем показания дня…':data.error?'Показания дня недоступны':`${coverage.records.toLocaleString('ru-RU')} записей · ${coverage.devices} устройств · ${coverage.hours} из 24 часов с записями`}</p>
  <div className="calendar-day-metrics">{[{key:'mq135_raw' as const,label:'MQ-135 raw',unit:'raw'},{key:'temperature_c' as const,label:'Температура',unit:'°C'},{key:'humidity_pct' as const,label:'Влажность',unit:'%'}].map(metric=>{const stats=metricStats(rows,metric.key);return <article key={metric.key} data-metric={metric.key}><span>{metric.label}</span>{data.busy&&!rows.length?<Skeleton style={{height:40}}/>:<strong>{formatValue(stats?.avg??null)} <small>{metric.unit}</small></strong>}<p>Среднее за день</p><p>Мин. {formatValue(stats?.min??null)} · Макс. {formatValue(stats?.max??null)}</p></article>})}</div>
  {!data.busy&&!data.error&&!rows.length&&<EmptyState title="За этот день нет показаний" description="Выберите другую дату или устройство."/>}
  <p className="calendar-note">Средние считаются по сохранённым записям. Часы — разные часовые интервалы с записями, для всех устройств вместе; это не число отсчётов.</p>
  <details className="calendar-utc-summary"><summary>Сводка этой даты по UTC</summary><p>Другой интервал: 05:00–05:00 Алматы. В нём {utcAvailable?utcSummary?.count??0:'—'} записей.</p><p>MQ-135 raw: среднее {formatValue(utcSummary?.avg??null)}, мин. {formatValue(utcSummary?.min??null)}, макс. {formatValue(utcSummary?.max??null)}.</p></details>
  <footer><Button onClick={onClose}>Закрыть</Button><Button variant="primary" onClick={onAnalyze}>Открыть в анализе<ArrowRight size={18}/></Button></footer>
 </section></div>
}
