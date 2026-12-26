import {useEffect,useState,useSyncExternalStore,lazy,Suspense} from 'react'
import {Info} from 'lucide-react'
import AppShell,{PageSkeleton} from './components/AppShell'
import {Button,Notice} from './components/UI'
import {navigateHash,readPreference,savePreference,usePage} from './navigation'
import type {Page} from './navigation'
import {useSnapshot} from './scopedReadings'
import {analysisDayHref,validCalendarDate} from './calendarWindow'
import {useMapPalette} from './mapPaletteState'

const Calendar=lazy(()=>import('./LiveCalendar'))
const AboutPage=lazy(()=>import('./About'))
const Overview=lazy(()=>import('./Overview'))
const MapPage=lazy(()=>import('./MapPage'))
const Analysis=lazy(()=>import('./Analysis'))
const visitKey='almatyair.hasVisited'
const subscribeHash=(callback:()=>void)=>{window.addEventListener('hashchange',callback);return()=>window.removeEventListener('hashchange',callback)}

export default function App(){
 const page=usePage(),hash=useSyncExternalStore(subscribeHash,()=>window.location.hash)
 const params=new URLSearchParams(hash.split('?')[1]??'')
 const [dark,setDark]=useState(()=>readPreference('air-theme','light')==='dark')
 const [welcomeVisible,setWelcomeVisible]=useState(()=>readPreference(visitKey,'0')!=='1')
 const [sharedDevice,setSharedDevice]=useState(()=>readPreference('almatyair.selectedDevice','Весь город'))
 const [mapHour,setMapHour]=useState(()=>{const value=Number(readPreference('almatyair.mapHour','24'));return Number.isInteger(value)&&value>=0&&value<=24?value:24})
 const district=(page!=='about'?params.get('device'):null)??sharedDevice
 const requestedOverviewHours=Number(page==='overview'?params.get('hours')??readPreference('overview-hours','24'):readPreference('overview-hours','24'))
 const overviewHours=[24,168,720].includes(requestedOverviewHours)?requestedOverviewHours:24
 const requestedHour=24-Number(params.get('ago'))
 const hour=page==='map'&&params.has('ago')&&Number.isInteger(requestedHour)&&requestedHour>=0&&requestedHour<=24?requestedHour:mapHour
 function setDistrict(value:string){setSharedDevice(value);savePreference('almatyair.selectedDevice',value)}
 function mapLocation(id:string,value:number){navigateHash('/map?'+new URLSearchParams({device:id,ago:String(24-value)}))}
 function changeMapDevice(value:string){setDistrict(value);mapLocation(value,hour)}
 function changeMapHour(value:number){setMapHour(value);savePreference('almatyair.mapHour',String(value));mapLocation(district,value)}
 function changePageDevice(value:string){setDistrict(value);const query=new URLSearchParams(params);query.set('device',value);if(page==='overview')query.set('hours',String(overviewHours));navigateHash(`/${page}?${query}`)}
 function changeOverviewHours(value:number){savePreference('overview-hours',String(value));navigateHash('/overview?'+new URLSearchParams({device:district,hours:String(value)}))}
 useEffect(()=>{if(page==='overview'&&welcomeVisible)savePreference(visitKey,'1')},[page,welcomeVisible])
 const snapshot=useSnapshot(page==='map'?hour:24,page!=='about')
 const rows=snapshot.data?.measurements??[]
 const {error,loading,reload}=snapshot
 const palette=useMapPalette()
 const rawRange=rows.reduce(([min,max],row)=>row.mq135_raw===null?[min,max]:[Math.min(min,row.mq135_raw),Math.max(max,row.mq135_raw)],[Infinity,-Infinity])
 const [rawMin,rawMax]=snapshot.data?[snapshot.data.min,snapshot.data.max]:Number.isFinite(rawRange[0])?rawRange:[0,4095]
 const districts=snapshot.data?.devices??[...new Set(rows.map(r=>r.device_id))].sort()
 const scoped=rows.filter(r=>district==='Весь город'||r.device_id===district)
 const latest=[...new Map([...scoped].sort((a,b)=>Date.parse(b.measured_at)-Date.parse(a.measured_at)).map(r=>[r.device_id,r] as const).reverse()).values()]
 function theme(){setDark(!dark);savePreference('air-theme',!dark?'dark':'light')}
 function href(next:Page,id=district){
  const query=new URLSearchParams(),target=id;if(next!=='about'&&target)query.set('device',target)
  if(next==='map')query.set('ago',String(24-hour))
  if(next==='analytics'){const value=page==='analytics'?params.get('hours')??'24':page==='overview'?String(overviewHours):readPreference('analysis-hours','24');query.set('hours',['24','168','720','0'].includes(value)?value:'24')}
  if(next==='overview'){const value=page==='analytics'?Number(params.get('hours')):overviewHours;query.set('hours',String([24,168,720].includes(value)?value:overviewHours))}
  if(next==='analytics'&&page!=='overview'){const date=(page==='calendar'||page==='analytics')?params.get('day'):readPreference('analysis-day','');if(validCalendarDate(date)){query.set('day',date);query.set('hours','24')}}
  if(next==='calendar'){const date=page==='analytics'?params.get('day'):page==='calendar'?params.get('day'):readPreference('calendar-day','');if(validCalendarDate(date)){query.set('year',date.slice(0,4));query.set('month',String(Number(date.slice(5,7))));query.set('day',date)}else{query.set('year',page==='calendar'?params.get('year')??readPreference('calendar-year',String(new Date().getFullYear())):readPreference('calendar-year',String(new Date().getFullYear())));query.set('month',page==='calendar'?params.get('month')??readPreference('calendar-month',String(new Date().getMonth()+1)):readPreference('calendar-month',String(new Date().getMonth()+1)))}}

  return `#/${next}${query.size?'?'+query:''}`
 }
 const hrefs=Object.fromEntries((['overview','map','analytics','calendar','about'] as Page[]).map(next=>[next,href(next)])) as Record<Page,string>
 function go(next:Page,id=district){
  setDistrict(id)
  if(page==='map'){setMapHour(hour);savePreference('almatyair.mapHour',String(hour))}
  if(page==='overview')savePreference('overview-hours',String(overviewHours))
  if(page==='analytics'){savePreference('analysis-day',validCalendarDate(params.get('day'))?params.get('day')!:'');const value=params.get('hours');if(value&&['24','168','720','0'].includes(value))savePreference('analysis-hours',value)}
  navigateHash(href(next,id))
 }

 return <AppShell page={page} onNavigate={go} hrefs={hrefs} dark={dark} onTheme={theme} welcome={page==='overview'&&welcomeVisible?<Notice onDismiss={()=>setWelcomeVisible(false)}><div className="shell-welcome-copy"><div><strong>Добро пожаловать в AlmatyAir</strong><p>Карта устройств, история измерений и анализ показаний. MQ-135 raw — исходный сигнал без калибровки.</p></div><Button variant="ghost" onClick={()=>{setWelcomeVisible(false);go('about')}}><Info size={16} strokeWidth={1.5} aria-hidden="true"/>О проекте</Button></div></Notice>:null}>
  <Suspense fallback={<PageSkeleton/>}>{page==='about'?<AboutPage onNavigate={go}/>:page==='overview'?<Overview rows={rows} latest={latest} devices={districts} district={district} onDevice={changePageDevice} hours={overviewHours} onPeriodChange={changeOverviewHours} error={error} loading={loading} onRetry={reload} palette={palette.colors} min={rawMin} max={rawMax} onNavigate={go}/>:page==='map'?<MapPage snapshot={{end:snapshot.data?.end?Date.parse(snapshot.data.end):0,cutoff:snapshot.data?.cutoff?Date.parse(snapshot.data.cutoff):0}} rows={rows} devices={districts} district={district} onDevice={changeMapDevice} hour={hour} onHour={changeMapHour} palette={palette} min={rawMin} max={rawMax} error={error} loading={loading} onRetry={reload} onAnalyze={id=>{setDistrict(id);go('analytics',id)}}/>:
 page==='analytics'?<Analysis devices={rows} end={snapshot.data?.end??null} initialDevice={district==='Весь город'?undefined:district} onDevice={setDistrict} loading={loading} error={error} onRetry={reload}/>:
 <Calendar district={district} devices={districts} onDevice={changePageDevice} onAnalyze={(id,date)=>{setDistrict(id);savePreference('analysis-day',date);savePreference('analysis-hours','24');navigateHash(analysisDayHref(id,date))}}/>}</Suspense>
 </AppShell>
}
