import {useEffect,useRef,useState} from 'react'
import type {ReactNode} from 'react'
import {Activity,CalendarDays,ChartNoAxesCombined,Ellipsis,Info,LayoutDashboard,Map,Moon,Sun,X} from 'lucide-react'
import type {LucideIcon} from 'lucide-react'
import type {Page} from '../navigation'
import {Button,Card,Skeleton} from './UI'
const items:{page:Page;label:string;icon:LucideIcon}[]=[
 {page:'overview',label:'Обзор',icon:LayoutDashboard},
 {page:'map',label:'Карта',icon:Map},
 {page:'analytics',label:'Анализ',icon:ChartNoAxesCombined},
 {page:'calendar',label:'Календарь',icon:CalendarDays},
 {page:'about',label:'О проекте',icon:Info},
]
type NavigationProps={page:Page;onNavigate:(page:Page)=>void;hrefs?:Partial<Record<Page,string>>}
function NavigationLink({item,page,onNavigate,hrefs}:{item:typeof items[number]}&NavigationProps){
 const Icon=item.icon
 return <a href={hrefs?.[item.page]??`#/${item.page}`} className="shell-nav-link" aria-label={item.label} aria-current={page===item.page?'page':undefined} onClick={event=>{if(!event.ctrlKey&&!event.metaKey&&!event.shiftKey&&!event.altKey){event.preventDefault();onNavigate(item.page)}}}><Icon size={20} strokeWidth={1.5} aria-hidden="true"/><span>{item.label}</span></a>
}
export default function AppShell({page,onNavigate,hrefs,dark,onTheme,welcome,children}:{dark:boolean;onTheme:()=>void;welcome?:ReactNode;children:ReactNode}&NavigationProps){
 const [moreOpen,setMoreOpen]=useState(false),trigger=useRef<HTMLButtonElement>(null),menu=useRef<HTMLElement>(null),mounted=useRef(false),reason=useRef('dismiss')
 const title=items.find(item=>item.page===page)!.label
 useEffect(()=>{document.title=`${title} · AlmatyAir`;window.scrollTo({top:0});if(mounted.current)(document.querySelector<HTMLElement>('[role=dialog] button:not([disabled])')??document.getElementById('main-content'))?.focus({preventScroll:true});mounted.current=true},[page,title])
 useEffect(()=>{const media=window.matchMedia('(min-width:768px)');function resize(){setMoreOpen(false)}media.addEventListener('change',resize);return()=>media.removeEventListener('change',resize)},[])
 useEffect(()=>{
  if(!moreOpen)return
  const previousOverflow=document.body.style.overflow,menuTrigger=trigger.current;document.body.style.overflow='hidden';menu.current?.querySelector<HTMLAnchorElement>('a')?.focus()
  function key(event:KeyboardEvent){
   if(event.key==='Escape'){event.preventDefault();reason.current='dismiss';setMoreOpen(false)}
   if(event.key==='Tab'){const nodes=Array.from(menu.current?.querySelectorAll<HTMLElement>('a,button:not([disabled])')??[]),first=nodes[0],last=nodes[nodes.length-1];if(event.shiftKey&&document.activeElement===first){event.preventDefault();last?.focus()}else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first?.focus()}}
  }
  document.addEventListener('keydown',key)
  return()=>{document.body.style.overflow=previousOverflow;document.removeEventListener('keydown',key);if(reason.current==='navigate'||!menuTrigger?.getClientRects().length)document.getElementById('main-content')?.focus({preventScroll:true});else menuTrigger.focus({preventScroll:true})}
 },[moreOpen])
 function go(next:Page){reason.current='navigate';setMoreOpen(false);onNavigate(next)}
 function close(){reason.current='dismiss';setMoreOpen(false)}
 return <div className={`app app-shell ${dark?'dark':''}`}>
  <a className="shell-skip-link" href="#main-content" onClick={event=>{event.preventDefault();document.getElementById('main-content')?.focus()}}>К содержимому</a>
  <header className="shell-header" inert={moreOpen}><div className="shell-header-inner">
   <a className="shell-brand" href={hrefs?.overview??'#/overview'} aria-label="AlmatyAir — обзор" onClick={event=>{if(!event.ctrlKey&&!event.metaKey&&!event.shiftKey&&!event.altKey){event.preventDefault();go('overview')}}}><span className="shell-brand-icon"><Activity size={24} strokeWidth={1.5} aria-hidden="true"/></span><span><strong>AlmatyAir</strong><small>Мониторинг Алматы</small></span></a>
   <nav className="shell-desktop-nav" aria-label="Основная навигация">{items.map(item=><NavigationLink key={item.page} item={item} page={page} onNavigate={go} hrefs={hrefs}/>)}</nav>
   <Button variant="ghost" className="ui-icon-button shell-theme" aria-label={dark?'Включить светлую тему':'Включить тёмную тему'} title="Сменить тему" onClick={onTheme}>{dark?<Sun size={20} strokeWidth={1.5}/>:<Moon size={20} strokeWidth={1.5}/>}</Button>
  </div></header>
  <div className="shell-body" inert={moreOpen}>{welcome&&<div className="shell-welcome">{welcome}</div>}<main id="main-content" tabIndex={-1} className={`shell-main shell-page--${page}`} aria-label={title}>{children}</main></div>
  <nav className="shell-mobile-nav" aria-label="Мобильная навигация" inert={moreOpen}>{items.filter(item=>item.page!=='about').map(item=><NavigationLink key={item.page} item={item} page={page} onNavigate={go} hrefs={hrefs}/>)}<button ref={trigger} type="button" className="shell-nav-link" aria-label="Ещё" aria-current={page==='about'?'page':undefined} aria-expanded={moreOpen} aria-controls="shell-more" onClick={()=>{reason.current='dismiss';setMoreOpen(true)}}><Ellipsis size={20} strokeWidth={1.5} aria-hidden="true"/><span>Ещё</span></button></nav>
  {moreOpen&&<><button type="button" className="shell-menu-backdrop" aria-label="Закрыть меню" tabIndex={-1} onClick={close}/><section id="shell-more" className="shell-more-menu" role="dialog" aria-modal="true" aria-label="Ещё" ref={menu}><div><h2>Ещё</h2><Button variant="ghost" className="ui-icon-button" aria-label="Закрыть меню" onClick={close}><X size={20}/></Button></div><NavigationLink item={items[4]} page={page} onNavigate={go} hrefs={hrefs}/></section></>}
 </div>
}
export function PageSkeleton(){return <div className="shell-loading" role="status" aria-label="Загрузка страницы"><Skeleton style={{height:28,width:'40%'}}/><div className="shell-loading-cards">{[0,1,2].map(key=><Card key={key}><Skeleton style={{width:'50%'}}/><Skeleton style={{height:40,width:'70%',marginTop:24}}/></Card>)}</div><Card><Skeleton style={{height:240}}/></Card></div>}
