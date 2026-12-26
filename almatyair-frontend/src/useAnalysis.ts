import {useEffect,useState} from 'react'
import type {Reading} from './live'
import type {Resolution} from './analysisClient'
import {DAY,loadAnalysis} from './analysisClient'
export function useAnalysis(device:string,from:number,to:number,enabled=true,resolution:Resolution='hour'){
 const [state,setState]=useState<{device:string;from:number;to:number;resolution:Resolution;rows:Reading[]}|null>(null)
 const [partial,setPartial]=useState<Reading[]>([]),[busy,setBusy]=useState(enabled),[error,setError]=useState(''),[retry,setRetry]=useState(0)
 useEffect(()=>{
  if(!enabled||!Number.isFinite(to)||to<=0)return
  const ctl=new AbortController()
  async function run(refresh=false){
   setBusy(true);setPartial([]);setError('')
   try{const rows=await loadAnalysis(device,from,to,ctl.signal,refresh,items=>{if(!ctl.signal.aborted)setPartial(items)},resolution)
    if(!ctl.signal.aborted)setState({device,from,to,resolution,rows})
   }catch(e){if(!ctl.signal.aborted)setError(String(e))}finally{if(!ctl.signal.aborted)setBusy(false)}
  }
  void run(retry>0)
  const timer=to>=Math.floor(Date.now()/DAY)*DAY?setInterval(()=>void run(true),60000):undefined
  return()=>{ctl.abort();clearInterval(timer)}
 },[device,from,to,enabled,retry,resolution])
 const current=state?.resolution===resolution&&state.device===device&&state.from===from&&state.to===to
 return {rows:state?.rows??[],loadedWindow:state?{device:state.device,from:state.from,to:state.to,resolution:state.resolution}:null,partial,busy:enabled&&(busy||!current&&!error),error:enabled?error:'',matches:current,reload:()=>setRetry(r=>r+1)}
}
