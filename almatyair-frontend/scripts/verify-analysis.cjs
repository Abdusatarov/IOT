const fs=require('node:fs'),ts=require('typescript'),assert=require('node:assert/strict');
function moduleTS(file,dependencies={}){const out=ts.transpileModule(fs.readFileSync(file,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;const exports={};new Function('exports','require',out)(exports,id=>dependencies[id]??require(id));return exports}
const client=moduleTS('src/analysisClient.ts'),{HOUR,DAY,loadAnalysis,metricStats}=client;
const {metricScale}=moduleTS('src/chartScale.ts');
const series=moduleTS('src/analysisSeries.ts',{'./analysisClient':client}),fresh=moduleTS('src/mapFreshness.ts');
(async()=>{
 const end=Date.now(),rows=Array.from({length:31*24+1},(_,i)=>({measurement_id:'test-'+i,device_id:'TEST-CACHE',measured_at:new Date(end-i*HOUR).toISOString(),mq135_raw:100+i,temperature_c:i===0?0:20,humidity_pct:50,latitude:43,longitude:76,gps_accuracy_m:null,sample_count:2}));
 const calls=[];global.fetch=async(url,{signal})=>{signal.throwIfAborted();const q=new URL(url,'http://local').searchParams;calls.push(q);const filtered=rows.filter(r=>r.device_id===q.get('device_id')&&Date.parse(r.measured_at)>=Date.parse(q.get('from')??'1970-01-01')&&Date.parse(r.measured_at)<=Date.parse(q.get('to')));const offset=Number(q.get('offset'));return{ok:true,json:async()=>({total:filtered.length,measurements:filtered.slice(offset,offset+1000)})}};
 const signal=new AbortController().signal;
 const day=await loadAnalysis('TEST-CACHE',end-DAY,end,signal);assert.equal(day.length,25);assert.equal(calls.length,1);assert(calls[0].has('from'));
 await loadAnalysis('TEST-CACHE',end-DAY,end,signal);assert.equal(calls.length,1,'covered range must not refetch');
 await loadAnalysis('TEST-CACHE',end-7*DAY,end,signal);assert.equal(calls.length,2);assert.equal(Date.parse(calls[1].get('to')),end-DAY,'week only fetches missing prefix');
 await loadAnalysis('TEST-CACHE',end-DAY,end,signal);assert.equal(calls.length,2);
 await loadAnalysis('TEST-CACHE',end-7*DAY,end,signal,true);assert.equal(calls.length,3);assert.equal(Date.parse(calls[2].get('from')),Math.floor(Date.now()/DAY)*DAY,'refresh current UTC day only');
 const aborted=new AbortController();aborted.abort();await assert.rejects(()=>loadAnalysis('TEST-CACHE',end-DAY,end,aborted.signal));assert.equal(calls.length,3);
 assert.equal(metricStats([rows[0]],'temperature_c').min,0,'zero Celsius is valid');assert.equal(metricStats([{...rows[0],temperature_c:null}],'temperature_c'),null);
 const p=series.analysisSeries([rows[0],rows[3]],end-4*HOUR,end);assert(p.some(r=>r.mq135_raw===null));assert(p.every(r=>r.time<=end));assert(p.some(r=>r.temperature_c===0));
 const comparison=series.alignComparison(p,series.analysisSeries([rows[24]],end-28*HOUR,end-4*HOUR),24*HOUR);assert(comparison.some(r=>r.previousRaw!=null));
 assert(!fresh.isStale(rows[0],end+2*HOUR));assert(fresh.isStale(rows[0],end+2*HOUR+1));assert(fresh.hasCoordinates(rows[0]));assert(!fresh.hasCoordinates({...rows[0],latitude:null}));assert(!fresh.hasCoordinates({...rows[0],latitude:100}));

 const gpsSeries=series.analysisSeries([{...rows[0],gps_accuracy_m:8}],end-HOUR,end);assert.equal(gpsSeries.find(r=>r.gps_accuracy_m!==null)?.gps_accuracy_m,8);assert(gpsSeries.some(r=>r.gps_accuracy_m===null));
 const unknown=series.analysisSeries([{...rows[0],sample_count:null}],end-HOUR,end);assert.equal(unknown.find(r=>r.mq135_raw!==null).count,null,'do not invent sample count for legacy records');
 const known=series.analysisSeries([rows[0]],end-HOUR,end);assert.equal(known.find(r=>r.mq135_raw!==null).count,2);
 for(const values of [[23.8],[-30,-28],[0],[100,101],[]]){const scale=metricScale('temperature_c',values);assert(scale.domain[1]-scale.domain[0]>=5);assert(scale.ticks.every(Number.isInteger));assert(values.every(v=>v>=scale.domain[0]&&v<=scale.domain[1]));}
 assert.deepEqual(metricScale('humidity_pct',[50]).domain,[0,100]);assert.deepEqual(metricScale('humidity_pct',[]).ticks,[0,25,50,75,100]);
 const rawScale=metricScale('mq135_raw',[28.8,79.9]);assert(rawScale.domain[0]>=0);assert(rawScale.ticks.every(v=>v%10===0));
 await loadAnalysis('TEST-CACHE',end-7*DAY,end-3*DAY,signal,true);assert.equal(calls.length,3,'completed historical days never refresh');
 const pendingController=new AbortController();global.fetch=(_url,{signal})=>new Promise((_resolve,reject)=>signal.addEventListener('abort',()=>reject(signal.reason),{once:true}));
 const pending=loadAnalysis('TEST-ABORT',end-DAY,end,pendingController.signal),rejected=assert.rejects(pending);pendingController.abort();await rejected;
 const pages=Array.from({length:2310},(_,i)=>({...rows[0],measurement_id:'page-'+i,device_id:'TEST-PAGES',measured_at:new Date(end-i*HOUR).toISOString()})),offsets=[],progress=[];
 global.fetch=async(url)=>{const q=new URL(url,'http://local').searchParams;assert.equal(q.get('device_id'),'TEST-PAGES');const offset=Number(q.get('offset'));offsets.push(offset);return {ok:true,json:async()=>({total:pages.length,measurements:pages.slice(offset,offset+1000)})}};
 const all=await loadAnalysis('TEST-PAGES',0,end,signal,false,rows=>progress.push(rows.length));assert.equal(all.length,2310);assert.deepEqual(offsets,[0,1000,2000]);assert.deepEqual(progress,[1000,2000,2310]);
 const allDeviceCalls=[];global.fetch=async(url)=>{const q=new URL(url,'http://local').searchParams;allDeviceCalls.push(q);assert(!q.has('device_id'));assert(q.has('from')&&q.has('to'));return {ok:true,json:async()=>({total:2,measurements:[rows[0],{...rows[1],measurement_id:'all-other',device_id:'OTHER'}]})}};const city=await loadAnalysis('',end-DAY,end,signal);assert.equal(city.length,2);await loadAnalysis('',end-DAY,end,signal);assert.equal(allDeviceCalls.length,1);
 console.log('PASS: device/time filtering; cached intervals; missing-prefix fetch; current UTC day only; historical cache; in-flight abort; pagination and progressive results; zero Celsius; null gaps; unknown sample_count; no future timestamps; comparison; nice scales; stale threshold; coordinate validation. No database writes.');
})().catch(e=>{console.error(e);process.exitCode=1});
