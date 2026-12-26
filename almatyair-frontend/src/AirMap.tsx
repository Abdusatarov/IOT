import {useEffect,useRef,useState} from 'react'
import {MapContainer,TileLayer,CircleMarker,Marker,Tooltip,useMap,useMapEvents,ZoomControl} from 'react-leaflet'
import L from 'leaflet'
import {rawColor} from './live'
import type {Reading} from './live'
import {hasCoordinates,isStale} from './mapFreshness'
import {formatDateTime,formatValue} from './time'
import 'leaflet/dist/leaflet.css'
import './map-base.css'

type PaletteProps={palette:string[];min:number;max:number}
// Local visual interpolation only. Four closest points, without sorting/allocating
// an N-element array for each cell. Empty areas stay transparent.
function Layer({rows,palette,min,max}:{rows:Reading[]}&PaletteProps){
 const map=useMap()
 useEffect(()=>{
  const canvas=L.DomUtil.create('canvas');canvas.className='raw-overlay';canvas.style.pointerEvents='none';canvas.style.position='absolute'
  const pane=map.getPane('raw')||map.createPane('raw');pane.style.zIndex='350';pane.appendChild(canvas)
  let frame=0
  function draw(){
   const size=map.getSize(),step=18;canvas.width=Math.ceil(size.x/step);canvas.height=Math.ceil(size.y/step);canvas.style.width=size.x+'px';canvas.style.height=size.y+'px'
   L.DomUtil.setPosition(canvas,map.containerPointToLayerPoint([0,0]))
   const ctx=canvas.getContext('2d');if(!ctx)return
   const points=rows.filter(r=>hasCoordinates(r)&&r.mq135_raw!==null).map(r=>({p:map.latLngToContainerPoint([r.latitude!,r.longitude!]),v:r.mq135_raw!})).filter(({p})=>p.x>=-120&&p.y>=-120&&p.x<=size.x+120&&p.y<=size.y+120)
   ctx.globalAlpha=.42
   const distances=[0,0,0,0],values=[0,0,0,0]
   for(let y=0;y<canvas.height;y++)for(let x=0;x<canvas.width;x++){
    distances.fill(Infinity)
    for(const point of points){const d=(point.p.x-x*step)**2+(point.p.y-y*step)**2;if(d>14400||d>=distances[3])continue
     let at=3;while(at>0&&d<distances[at-1]){distances[at]=distances[at-1];values[at]=values[at-1];at--}distances[at]=d;values[at]=point.v
    }
    if(!Number.isFinite(distances[0]))continue
    let sum=0,weight=0;for(let i=0;i<4;i++)if(Number.isFinite(distances[i])){const w=1/Math.max(25,distances[i]);sum+=values[i]*w;weight+=w}
    ctx.fillStyle=rawColor(sum/weight,min,max,palette);ctx.fillRect(x,y,1,1)
   }
  }
  function schedule(){cancelAnimationFrame(frame);frame=requestAnimationFrame(draw)}
  schedule();map.on('moveend zoomend resize',schedule)
  return()=>{cancelAnimationFrame(frame);map.off('moveend zoomend resize',schedule);canvas.remove()}
 },[map,rows,palette,min,max]);return null
}
function MapFocus({focus,panelOpen,stations,compact}:{focus?:Reading;panelOpen:boolean;stations:Reading[];compact:boolean}){
 const map=useMap(),fitted=useRef(false)
 useEffect(()=>{const observer=new ResizeObserver(()=>map.invalidateSize({pan:false}));observer.observe(map.getContainer());return()=>observer.disconnect()},[map])
 useEffect(()=>{if(fitted.current||!stations.length)return;const coords=stations.filter(hasCoordinates).map(r=>L.latLng(r.latitude!,r.longitude!));if(!coords.length)return;map.fitBounds(L.latLngBounds(coords),{padding:[compact?20:64,compact?20:100],maxZoom:13});fitted.current=true},[map,stations,compact])
 useEffect(()=>{
  if(!focus||!hasCoordinates(focus))return
  const mobile=window.matchMedia('(max-width:767px)').matches
  map.panInside([focus.latitude!,focus.longitude!],{paddingTopLeft:L.point(24,140),paddingBottomRight:L.point(panelOpen&&!mobile?400:24,panelOpen&&mobile?Math.round(map.getSize().y*.55)+24:100)})
 },[map,focus,panelOpen]);return null
}
function SensorMarker({reading,selected,stale,palette,min,max,onSelect}:{reading:Reading;selected:boolean;stale:boolean;onSelect?:(row:Reading)=>void}&PaletteProps){
 const ref=useRef<L.CircleMarker>(null)
 useEffect(()=>{
  const element=ref.current?.getElement();if(!element||!onSelect)return
  element.setAttribute('tabindex','0');element.setAttribute('role','button');element.setAttribute('aria-label',`Датчик ${reading.device_id}: ${formatValue(reading.mq135_raw)} raw, ${formatDateTime(reading.measured_at)}${stale?', давно не обновлялось':''}`)
  element.setAttribute('aria-pressed',String(selected));element.setAttribute('data-device-id',reading.device_id)
  function key(e:KeyboardEvent){if(e.key==='Enter'||e.key===' '){e.preventDefault();onSelect?.(reading)}}
  function focus(){ref.current?.openTooltip()}function blur(){ref.current?.closeTooltip()}
  element.addEventListener('keydown',key);element.addEventListener('focus',focus);element.addEventListener('blur',blur)
  return()=>{element.removeEventListener('keydown',key);element.removeEventListener('focus',focus);element.removeEventListener('blur',blur)}
 },[reading,selected,stale,onSelect])
 if(!hasCoordinates(reading))return null
 const center:[number,number]=[reading.latitude!,reading.longitude!]
 return <>
  {selected&&<CircleMarker center={center} radius={15} interactive={false} pathOptions={{color:'var(--accent)',weight:2,fillOpacity:0}}/>}
  <CircleMarker center={center} radius={selected?9:7} interactive={false} pathOptions={{color:'var(--map-marker-outline,white)',weight:2,fillColor:stale?'#88928d':rawColor(reading.mq135_raw,min,max,palette),fillOpacity:1,className:stale?'sensor-dot is-stale':'sensor-dot'}}/>
  <CircleMarker ref={ref} center={center} radius={22} bubblingMouseEvents={false} pathOptions={{stroke:false,fillColor:'#000',fillOpacity:0,className:'sensor-marker'}} eventHandlers={{click:()=>onSelect?.(reading)}}>
   <Tooltip direction="top" offset={[0,-8]} className="sensor-tooltip"><strong>{reading.device_id}</strong><time>{formatDateTime(reading.measured_at)} · UTC+5</time>{stale&&<span className="sensor-old">Давно не обновлялось</span>}<dl><div><dt>MQ-135 raw</dt><dd>{formatValue(reading.mq135_raw)}</dd></div><div><dt>Температура</dt><dd>{formatValue(reading.temperature_c)} °C</dd></div><div><dt>Влажность</dt><dd>{formatValue(reading.humidity_pct)} %</dd></div></dl></Tooltip>
  </CircleMarker>
 </>
}

function StationLayer({stations,reference,selected,onSelect,palette,min,max}:{stations:Reading[];reference:number;selected?:string;onSelect?:(row:Reading)=>void}&PaletteProps){
 const map=useMap(),[zoom,setZoom]=useState(()=>map.getZoom())
 useMapEvents({zoomend:()=>setZoom(map.getZoom())})
 const groups:Reading[][]=[]
 for(const reading of stations.filter(hasCoordinates)){
  const pixel=map.project([reading.latitude!,reading.longitude!],zoom)
  const group=zoom>=17?undefined:groups.find(g=>{const first=map.project([g[0].latitude!,g[0].longitude!],zoom);return pixel.distanceTo(first)<40})
  if(group)group.push(reading);else groups.push([reading])
 }
 return <>{groups.map(group=>{
  if(group.length===1)return <SensorMarker key={group[0].device_id} reading={group[0]} stale={isStale(group[0],reference)} selected={selected===group[0].device_id} palette={palette} min={min} max={max} onSelect={onSelect}/>
  const bounds=L.latLngBounds(group.map(r=>L.latLng(r.latitude!,r.longitude!))),old=group.filter(r=>isStale(r,reference)).length
  const icon=L.divIcon({className:`station-cluster ${old===group.length?'is-stale':''}`,html:`<span>${group.length}</span>`,iconSize:[44,44],iconAnchor:[22,22]})
  return <Marker key={group.map(r=>r.device_id).join(':')} position={bounds.getCenter()} icon={icon} title={`Группа: ${group.length} устройств. Нажмите, чтобы приблизить.`} eventHandlers={{click:()=>map.fitBounds(bounds,{padding:[64,120],maxZoom:Math.min(18,zoom+3)})}}><Tooltip direction="top" offset={[0,-20]}><strong>{group.length} устройств</strong><br/>{old} давно не обновлялись<br/>Нажмите, чтобы раскрыть точки</Tooltip></Marker>
 })}</>
}

function MapInteraction({onInteract}:{onInteract?:()=>void}){
 const map=useMap()
 useMapEvents({dragstart:()=>onInteract?.()})
 useEffect(()=>{
  if(!onInteract)return
  const element=map.getContainer()
  function wheel(){onInteract?.()}
  function touch(event:TouchEvent){if(event.touches.length>1)onInteract?.()}
  function click(event:MouseEvent){if((event.target as Element)?.closest('.leaflet-control-zoom'))onInteract?.()}
  function key(event:KeyboardEvent){if(event.target===element&&['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','+','-','='].includes(event.key))onInteract?.()}
  map.on('boxzoomstart',wheel);element.addEventListener('wheel',wheel,{passive:true});element.addEventListener('touchstart',touch,{passive:true});element.addEventListener('click',click,true);element.addEventListener('keydown',key,true)
  return()=>{map.off('boxzoomstart',wheel);element.removeEventListener('wheel',wheel);element.removeEventListener('touchstart',touch);element.removeEventListener('click',click,true);element.removeEventListener('keydown',key,true)}
 },[map,onInteract])
 return null
}

export function MapCanvas({stations,palette,min,max,heat=false,selected,onSelect,focus,panelOpen=false,compact=false,referenceTime,onInteract}:{stations:Reading[];heat?:boolean;selected?:string;onSelect?:(row:Reading)=>void;focus?:Reading;panelOpen?:boolean;compact?:boolean;referenceTime?:number;onInteract?:()=>void}&PaletteProps){
 const reference=referenceTime??Math.max(0,...stations.map(r=>Date.parse(r.measured_at)))
 return <MapContainer center={[43.24,76.89]} zoom={12} zoomControl={false} className="air-map" aria-label="Карта измерений Алматы"><TileLayer attribution="© OpenStreetMap contributors" url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"/>{heat&&<Layer rows={stations.filter(r=>!isStale(r,reference))} palette={palette} min={min} max={max}/>}<MapInteraction onInteract={onInteract}/><MapFocus focus={focus} panelOpen={panelOpen} stations={stations} compact={compact}/><StationLayer stations={stations} reference={reference} selected={selected} palette={palette} min={min} max={max} onSelect={onSelect}/><ZoomControl position={compact?'topright':'bottomright'}/></MapContainer>
}
