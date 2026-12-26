import {useEffect,useRef,useState} from 'react'
import {ChevronDown,Settings2,X,SlidersHorizontal,Minimize2} from 'lucide-react'
import {MapCanvas} from './AirMap'
import {selectStations} from './mapData'
import type {Reading} from './live'
import type {useMapPalette} from './mapPaletteState'
import MapPalette from './MapPalette'
import SensorPanel from './SensorPanel'
import {useAnalysis} from './useAnalysis'
import {hasCoordinates,isStale} from './mapFreshness'
import {Button,EmptyState,ErrorState,Skeleton} from './components/UI'
import {formatDateTime,formatValue} from './time'
import './map-page.css'

type Props={snapshot?:{end:number;cutoff:number};rows:Reading[];devices:string[];district:string;onDevice:(value:string)=>void;hour:number;onHour:(value:number)=>void;palette:ReturnType<typeof useMapPalette>;min:number;max:number;error:string;loading:boolean;onRetry:()=>void;onAnalyze:(id:string)=>void}
export default function MapPage({snapshot,rows,devices,district,onDevice,hour,onHour,palette,min,max,error,loading,onRetry,onAnalyze}:Props){
 const [focusMode,setFocusMode]=useState(()=>window.matchMedia('(max-width:767px)').matches)
 useEffect(()=>{const media=window.matchMedia('(max-width:767px)');function resize(){if(media.matches)setFocusMode(true)}media.addEventListener('change',resize);return()=>media.removeEventListener('change',resize)},[])
 const [heat,setHeat]=useState(false),[settings,setSettings]=useState(false),[selectedId,setSelectedId]=useState<string|null>(()=>district==='Весь город'?null:district)
 const settingsRoot=useRef<HTMLDivElement>(null),settingsButton=useRef<HTMLButtonElement>(null),settingsClose=useRef<HTMLButtonElement>(null)
 const [clock,setClock]=useState(Date.now)
 useEffect(()=>{const timer=setInterval(()=>setClock(Date.now()),30000);return()=>clearInterval(timer)},[])
 useEffect(()=>{
  if(!settings)return
  settingsClose.current?.focus({preventScroll:true})
  function outside(event:PointerEvent){if(!settingsRoot.current?.contains(event.target as Node))setSettings(false)}
  function key(event:KeyboardEvent){if(event.key==='Escape'&&!event.defaultPrevented){event.preventDefault();setSettings(false);settingsButton.current?.focus({preventScroll:true})}}
  document.addEventListener('pointerdown',outside);document.addEventListener('keydown',key)
  return()=>{document.removeEventListener('pointerdown',outside);document.removeEventListener('keydown',key)}
 },[settings])
 const {stations,cutoff,end}=snapshot?{stations:rows.filter(row=>district==='Весь город'||row.device_id===district),...snapshot}:selectStations(rows,hour,district)
 const reference=hour===24?clock:cutoff,visible=stations.filter(hasCoordinates),selected=stations.find(row=>row.device_id===selectedId)
 const focus=selected??(district!=='Весь город'?visible.find(row=>row.device_id===district):undefined)
 const old=visible.filter(r=>isStale(r,reference)).length,missing=stations.length-visible.length
 function select(row:Reading){setFocusMode(false);setSelectedId(row.device_id);setSettings(false)}
 function changeDevice(id:string){onDevice(id);setSelectedId(id==='Весь город'?null:id);setSettings(false)}
 const panelOpen=!!selected&&!focusMode
 function collapse(){setFocusMode(true);setSettings(false)}
 return <section className={`map-page map-v2 ${panelOpen?'has-panel':''} ${settings?'has-settings':''} ${focusMode?'is-map-focused':''}`}  aria-label="Карта датчиков">
  <MapCanvas stations={stations} palette={palette.colors} min={min} max={max} heat={heat} selected={selected?.device_id} onSelect={select} onInteract={collapse} focus={focusMode?undefined:focus} panelOpen={panelOpen} referenceTime={reference}/>
  <Button className="m-chrome-toggle" aria-expanded={!focusMode} aria-controls="map-controls" onClick={()=>{if(focusMode){setSelectedId(null);setFocusMode(false)}else collapse()}}>{focusMode?<SlidersHorizontal size={18}/>:<Minimize2 size={18}/>}<span>{focusMode?'Показать панели':'Свернуть панели'}</span></Button>
  {!focusMode&&<><div className="m-controls" id="map-controls"><label><span>Устройство</span><select aria-label="Устройство на карте" value={district} onChange={e=>changeDevice(e.target.value)}><option value="Весь город">Все устройства</option>{devices.map(id=>{const r=rows.find(row=>row.device_id===id);return <option key={id} value={id}>{id}{r?` · ${formatDateTime(r.measured_at)}${hasCoordinates(r)?'':' · нет координат'}`:' · нет записи на этот момент'}</option>})}</select></label><label className="m-period"><span>Момент</span><select aria-label="Момент карты" value={hour} onChange={e=>onHour(Number(e.target.value))}>{Array.from({length:25},(_,i)=>24-i).map(h=><option key={h} value={h}>{h===24?'Последние записи':`${24-h} ч назад`}</option>)}</select></label><label className="m-layer"><input type="checkbox" checked={heat} onChange={e=>setHeat(e.target.checked)}/><span>Цветной слой</span></label></div>
  <div className="m-caption"><time>{end?`${formatDateTime(cutoff)} · UTC+5`:'Нет измерений'}</time><span>{visible.length} на карте · {old} давно не обновлялись{missing?` · ${missing} без координат`:''}</span>{heat&&<p>Относительное распределение по имеющимся точкам, не карта концентраций. Старые точки исключены из слоя.</p>}</div>
  <div className="m-palette" ref={settingsRoot}><button ref={settingsButton} type="button" className="m-legend-button" aria-label="Шкала и палитра карты" aria-expanded={settings} onClick={()=>{setSettings(!settings);setSelectedId(null)}}><div className="m-legend-title"><strong>MQ-135 raw</strong><Settings2 size={16}/></div><div className="map-settings-scale">{palette.colors.map((color,i)=><span key={i} style={{backgroundColor:color}}/>)}</div><div className="map-settings-range"><span>{formatValue(min)}</span><span>{formatValue(max)}</span></div><span className="m-scale-caption">Шкала сохранённых данных</span><span className="m-stale-key"><i/>Давно не обновлялось (&gt; 2 ч)</span><ChevronDown size={14}/></button>
   {settings&&<section className="m-palette-popover" role="dialog" aria-label="Настройки карты"><div className="map-popover-heading"><h2>Палитра карты</h2><button ref={settingsClose} type="button" className="ui-button ui-button--ghost ui-icon-button" aria-label="Закрыть настройки" onClick={()=>{setSettings(false);settingsButton.current?.focus({preventScroll:true})}}><X size={18}/></button></div><MapPalette palette={palette} min={min} max={max}/></section>}
  </div>
  </>}
  {loading&&!rows.length?<div className="map-state"><Skeleton style={{width:180,height:20}}/><p>Загрузка измерений…</p></div>:error&&!rows.length?<div className="map-state"><ErrorState onRetry={onRetry}/></div>:!visible.length?<div className="map-state"><EmptyState title="Нет точек на карте" description="Нет измерений с координатами. Устройство остаётся доступным в списке и анализе."/></div>:null}
  {error&&rows.length>0&&<div className="map-refresh-warning" role="alert"><span>Не удалось обновить данные. Показаны сохранённые.</span><Button onClick={onRetry}>Повторить</Button></div>}
  {!focusMode&&!settings&&selected&&<SensorHistory key={selected.device_id} reading={selected} stale={isStale(selected,reference)} onClose={()=>setSelectedId(null)} onAnalyze={onAnalyze}/>}
 </section>
}
function SensorHistory({reading,stale,onClose,onAnalyze}:{reading:Reading;stale:boolean;onClose:()=>void;onAnalyze:(id:string)=>void}){
 const end=Date.parse(reading.measured_at),history=useAnalysis(reading.device_id,end-86400000,end)
 return <SensorPanel reading={reading} stale={stale} rows={history.matches?history.rows:[]} historyLoading={history.busy&&!history.matches} historyError={history.error} onRetry={history.reload} onClose={onClose} onAnalyze={onAnalyze}/>
}
