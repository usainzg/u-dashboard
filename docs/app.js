{
const A=RunAnalysis,$=i=>document.getElementById(i),S="Suunto",DAY=864e5;
const esc=s=>String(s??"").replace(/[&<>"']/g,c=>"&#"+c.charCodeAt(0)+";");
const pace=v=>{if(!v||v<.3)return"–";const s=Math.round(1000/v);return`${s/60|0}:${String(s%60).padStart(2,"0")}`};
const dur=s=>{const m=Math.round(s/60);return m>=60?`${m/60|0} h ${String(m%60).padStart(2,"0")} min`:`${m} min`};
const n0=x=>x==null?"–":Math.round(x).toLocaleString("en"),km=m=>(m/1000).toFixed(1),pct=g=>(g*100).toFixed(1).replace("-","−")+"%";
const date=s=>{const[y,m,d]=s.slice(0,10).split("-").map(Number);return new Date(y,m-1,d).toLocaleDateString("en-GB",{day:"numeric",month:"short"})};
const pad=n=>String(n).padStart(2,"0");
const local=d=>`${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}`;
const stampOf=d=>{const o=-d.getTimezoneOffset(),a=Math.abs(o);return`${local(d)}T00:00:00${o<0?"-":"+"}${pad(a/60|0)}:${pad(a%60)}`};
const back=n=>{const d=new Date();d.setHours(0,0,0,0);d.setDate(d.getDate()+1-n);return d};
const mcp=Suunto;let all=[],zones={zone3:150,zone4:159},listWarn=[],health=null,cur=0,oldest=0,state={};

const FIX={server_unavailable:"Suunto isn't answering right now. Try Refresh in a minute.",offline:"You're offline. Runs you have already opened still work."};
const explain=e=>FIX[e?.code]||(e?.code==="sign_in"?e.message:`Something went wrong reading Suunto: ${e?.message||"unknown error"}`);
const say=t=>{$("msg").textContent=t||""};
async function call(tool,input,stale,fresh){
 const go=()=>mcp.callTool(S,tool,input,{cache:{staleTime:stale,gcTime:Math.max(stale,3e5),refresh:!!fresh}});
 let r;try{r=await go()}catch(e){if(!e?.retryable)throw e;await new Promise(k=>setTimeout(k,Math.min(e.retryAfterMs||1500,2e4)+Math.random()*800));r=await go()}
 if(r.cache?.storedAt)oldest=Math.min(oldest||Infinity,r.cache.storedAt);
 let p=r.payload;if(typeof p==="string")try{p=JSON.parse(p)}catch{}
 return p}
const signed=x=>{const r=Math.round(x);return r>0?"+"+r:r<0?"−"+-r:"0"};
const listOf=p=>Array.isArray(p)?p:p?.data||p?.workouts||p?.result||[];
const FIELDS=["startElapsedTime","avgHeartRate","avgSpeed","avgCadence","avgAltitude","endDistance"];
const detail=(id,sec)=>call("get_workout_detail_v2",{workoutId:id,details:{fields:["summary"]},samples:{fields:FIELDS,intervalSeconds:sec,maxSamples:1000}},7*DAY);

async function loadList(fresh){
 const parts=[0,1,2].map(i=>call("list_user_workouts",{startDate:stampOf(back(28*(i+1))),endDate:stampOf(back(28*i)),limit:100},3e5,fresh));
 const got=await Promise.allSettled(parts),ok=got.filter(r=>r.status==="fulfilled"),bad=got.find(r=>r.status==="rejected");
 const out=got.find(r=>r.reason?.code==="signed_out");if(out)throw out.reason;if(!ok.length)throw bad.reason;
 say(bad?"Part of the 12-week history could not be loaded, so comparisons and weekly totals are incomplete. "+explain(bad.reason):"");
 all=[...new Map(ok.flatMap(r=>listOf(r.value)).map(w=>[w.workoutId,w])).values()].sort((a,b)=>a.startTime<b.startTime?1:-1);
 listWarn=A.listWarnings(all)}
async function loadHealth(fresh){
 const q={startDate:stampOf(back(28)),endDate:stampOf(back(0))};
 const[s,r]=await Promise.allSettled([call("get_sleep_summary",q,36e5,fresh),call("get_recovery_summary",q,36e5,fresh)]);
 health={sleep:s.status==="fulfilled"?listOf(s.value):null,rec:r.status==="fulfilled"?listOf(r.value):null};drawWarn()}

function pick(){
 const runs=all.filter(w=>A.isRun(w)&&w.totalTimeSeconds>=900),keep=$("run").value;
 $("run").innerHTML=runs.map(w=>`<option value="${esc(w.workoutId)}">${esc(date(w.startTime))} · ${km(w.totalDistance||0)} km · ${esc(dur(w.totalTimeSeconds))}</option>`).join("");
 $("run").disabled=!runs.length;if(runs.some(w=>w.workoutId===keep))$("run").value=keep;
 if(!runs.length){$("title").textContent="No runs in the last 12 weeks";$("sub").textContent="Runs of 15 minutes or more will show up here."}
 return $("run").value}

async function show(id){
 const me=++cur,w=all.find(x=>x.workoutId===id);if(!w)return;
 state={w};$("title").textContent="Loading "+date(w.startTime)+"…";$("sub").textContent="";
 $("cmpText").textContent=$("walkText").textContent="Loading…";$("scatter").innerHTML=$("cmpTable").innerHTML=$("walk").innerHTML=$("hills").innerHTML=$("profile").innerHTML=$("facts").innerHTML="";$("hkey").hidden=true;drawWarn();
 let d;try{d=await detail(id,10)}catch(e){if(e?.code==="signed_out")return welcome("Your Suunto sign-in has expired. Connect again to continue.");if(me===cur){$("title").textContent="This run could not be loaded";$("sub").textContent=explain(e);$("cmpText").textContent=$("walkText").textContent="Needs the run's data."}return}
 if(me!==cur)return;
 const s=d.details?.summary||{};
 if(!d.samples?.data?.length){$("title").textContent="No recorded stream for this run";$("sub").textContent="Suunto has only the summary, so the charts below stay empty.";$("cmpText").textContent=$("walkText").textContent="Needs the run's data.";return}
 const rs=A.rows(d.samples);state={w,s,rs,hills:A.hills(rs),sw:A.streamWarnings(rs)};
 drawRun();drawProfile();drawHills();drawWarn();
 const flagged=new Set(listWarn.map(x=>x.id)),peers=A.similar(w,all,zones,flagged),past=[],used=[];let failed=0;
 drawWalk(rs,0);
 for(const p of peers){
  if(me!==cur)return;$("cmpText").textContent=`Loading similar runs, ${past.length+failed+1} of ${peers.length}…`;
  try{const q=await detail(p.workoutId,30);if(!q.samples?.data)throw 0;const r=A.rows(q.samples);if(A.streamWarnings(r).length){failed++;continue}past.push(r);used.push(p)}catch{failed++}}
 if(me!==cur)return;
 state.now=A.minutes(rs);const each=past.map(A.minutes);state.past=each.flat();state.used=used;state.peerRows=past;
 state.delta=state.sw.length?null:A.compare(state.now,each);
 drawRun();drawCompare(failed);drawWalk([...rs,...past.flat()],past.length)}

function drawRun(){
 const{w,s,rs,delta}=state,st=A.stats(rs),up=s.ascent??0;
 let t=`${km(s.totalDistance??w.totalDistance)} km with ${n0(up)} m of climbing`;
 if(delta&&delta.runs>=4)t+=!delta.clear?", within your normal heart-rate range for the pace":`, at a heart rate ${n0(Math.abs(delta.bpm))} bpm ${delta.bpm<0?"lower":"higher"} than usual for the pace`;
 $("title").textContent=t;
 $("sub").textContent=`${date(w.startTime)}, started ${w.startTime.slice(11,16)}${s.feeling!=null?` · You rated it ${s.feeling} out of 5`:""}`;
 const f=[["Moving time",dur(st.time)],["Pace",pace(st.speed)+" /km"],["Adjusted pace",pace(st.gap)+" /km"],["Average heart rate",st.hr?n0(st.hr)+" bpm":"–"],["Load",w.tss?n0(w.tss.trainingStressScore):"–"],["Walked",Math.round(st.walk*100)+"% of the time"]];
 $("facts").innerHTML=f.map(([a,b])=>`<div><dt>${a}</dt><dd>${esc(b)}</dd></div>`).join("")}

const ticks=(a,b,n)=>{const raw=(b-a)/n,p=10**Math.floor(Math.log10(raw)),s=[1,2,5,10].map(x=>x*p).find(x=>x>=raw),o=[];for(let v=Math.ceil(a/s)*s;v<=b+1e-9;v+=s)o.push(+v.toFixed(6));return o};
function tipOn(box,svg,fn){
 const tip=document.createElement("div");tip.className="tip";tip.hidden=true;box.append(tip);
 svg.onpointermove=e=>{const r=box.getBoundingClientRect(),x=e.clientX-r.left,y=e.clientY-r.top,q=fn(x,y);if(!q){tip.hidden=true;return}tip.textContent=q.text;tip.hidden=false;tip.style.transform=`translate(${Math.max(0,Math.min(r.width-tip.offsetWidth,q.x+12))}px,${Math.max(0,q.y-tip.offsetHeight-8)}px)`};
 svg.onpointerleave=()=>{tip.hidden=true;fn(null)}}

function drawProfile(){
 const box=$("profile"),{rs,hills}=state;if(!rs)return;box.innerHTML="";$("hkey").hidden=false;
 const W=box.clientWidth,L=44,R=8,hA=W<600?170:250,hB=80,g=34,H=hA+2*(hB+g)+28,D=rs.at(-1).d1||1,x=d=>L+d/D*(W-L-R);
 const al=rs.filter(r=>r.alt!==null);let o="";
 if(al.length){
  let lo=Math.min(...al.map(r=>r.alt)),hi=Math.max(...al.map(r=>r.alt));if(hi-lo<40)hi=lo+40;const y=a=>hA-(a-lo)/(hi-lo)*(hA-26);
  const area=(p,c,op)=>p.length>1?`<path d="M${x(p[0].d)},${hA}${p.map(r=>`L${x(r.d).toFixed(1)},${y(r.alt).toFixed(1)}`).join("")}L${x(p.at(-1).d)},${hA}Z" fill="${c}" fill-opacity="${op}"/>`:"";
  ticks(lo,hi,3).forEach(v=>o+=`<line x1="${L}" x2="${W-R}" y1="${y(v)}" y2="${y(v)}" stroke="var(--line)"/><text x="${L-8}" y="${y(v)+4}" text-anchor="end">${n0(v)}</text>`);
  o+=area(al,"#5f8f7c",.45);
  hills.forEach(h=>o+=area(al.filter(r=>r.d>=h.d0&&r.d<=h.d1),h.up?"#f47230":"#338ced",.75));
  o+=`<path d="${al.map((r,i)=>(i?"L":"M")+x(r.d).toFixed(1)+","+y(r.alt).toFixed(1)).join("")}" fill="none" stroke="#f3f7f4" stroke-width="2" stroke-linejoin="round"/>`;
  rs.filter(r=>r.walk&&r.alt!==null).forEach(r=>o+=`<rect x="${x(r.d0)}" y="${hA-5}" width="${Math.max(1.5,x(r.d1)-x(r.d0))}" height="5" fill="#fff"/>`);
  o+=`<text class="b" x="${L}" y="12">Elevation, m</text>`}
 const line=(top,f,name,fmt,inv)=>{
  const p=rs.filter(r=>f(r)!==null);o+=`<text class="b" x="${L}" y="${top-8}">${name}</text>`;if(p.length<2){o+=`<text x="${L}" y="${top+30}">No data</text>`;return}
  const v=p.map(f).sort((a,b)=>a-b);let a=v[Math.floor(v.length*.02)],b=v[Math.floor(v.length*.98)];if(b-a<1e-6)b=a+1;
  const y=q=>top+hB-(Math.max(a,Math.min(b,q))-a)/(b-a)*(hB-6);
  [a,b].forEach(t=>o+=`<line x1="${L}" x2="${W-R}" y1="${y(t)}" y2="${y(t)}" stroke="var(--line)"/><text x="${L-8}" y="${y(t)+4}" text-anchor="end">${fmt(t)}</text>`);
  let path="",on=false;rs.forEach(r=>{const q=f(r);if(q===null){on=false;return}path+=(on?"L":"M")+x(r.d).toFixed(1)+","+y(q).toFixed(1);on=true});
  o+=`<path d="${path}" fill="none" stroke="#f3f7f4" stroke-width="1.75" stroke-linejoin="round"/>`};
 line(hA+g,r=>r.hr,"Heart rate, bpm",n0);line(hA+hB+2*g,r=>r.moving?r.gap:null,"Grade-adjusted pace, min/km",pace);
 ticks(0,D/1000,W<600?4:8).forEach(k=>o+=`<text x="${x(k*1000)}" y="${H-4}" text-anchor="middle">${k}${k?"":" km"}</text>`);
 box.innerHTML=`<svg height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Elevation, heart rate and grade-adjusted pace by distance">${o}<line id="cross" y1="0" y2="${H-22}" stroke="#fff" stroke-opacity=".6" visibility="hidden"/></svg>`;
 const svg=box.firstChild,cr=svg.querySelector("#cross");
 tipOn(box,svg,(px,py)=>{if(px===null||px<L){cr.setAttribute("visibility","hidden");return null}const d=(px-L)/(W-L-R)*D,r=rs.reduce((a,b)=>Math.abs(b.d-d)<Math.abs(a.d-d)?b:a);
  cr.setAttribute("x1",x(r.d));cr.setAttribute("x2",x(r.d));cr.setAttribute("visibility","visible");
  return{x:x(r.d),y:Math.max(90,py),text:`${(r.d/1000).toFixed(2)} km · ${dur(r.t)}\n${n0(r.alt)} m, grade ${pct(r.grade)}\n${r.hr===null?"No heart rate":n0(r.hr)+" bpm"}\n${r.moving?pace(r.v)+" /km, adjusted "+pace(r.gap):"Stopped"}${r.walk?"\nWalking":""}`}})}

function drawHills(){
 const h=state.hills;if(!h.length){$("hills").innerHTML='<p class="soft">No section of this run is hilly enough.</p>';return}
 $("hills").innerHTML=`<table><thead><tr><th>Section</th><th>Length</th><th>Height</th><th>Grade</th><th>Vertical speed</th><th>Pace /km</th><th>Adjusted /km</th><th>Heart rate</th><th>Walked</th><th>Metres per beat</th></tr></thead><tbody>`+
 h.map(c=>`<tr><td><i style="background:${c.up?"#f47230":"#338ced"}"></i>${c.up?"Climb":"Descent"} from ${km(c.d0)} km</td><td>${km(c.len)} km</td><td>${c.gain>0?"+":"−"}${n0(Math.abs(c.gain))} m</td><td>${pct(c.grade)}</td><td>${n0(c.vam)} m/h</td><td>${pace(c.speed)}</td><td>${pace(c.gap)}</td><td>${n0(c.hr)}</td><td>${Math.round(c.walk*100)}%</td><td>${c.perBeat?c.perBeat.toFixed(2):"–"}</td></tr>`).join("")+"</tbody></table>"}

function drawWalk(rs,n){
 const b=A.walkByGrade(rs),sw=A.switchGrade(rs),half=b.find((x,i)=>b.slice(i).every(y=>y.share===null||y.share>=.5)&&x.share!==null);
 $("walkText").textContent=(sw?`You tend to switch to walking at around ${Math.round(sw*100)}% grade.`:half?`You mix running and walking on moderate grades, and walk at least half the time above ${Math.round(half.a*100)}%.`:"There isn't a clear switching point in this data.")+` Based on ${n?`this run and ${n} similar one${n>1?"s":""}`:"this run"}, from cadence and speed.`;
 $("walk").innerHTML=b.map(x=>`<div>${x.b>1?"15%+":Math.round(x.a*100)+"–"+Math.round(x.b*100)+"%"}<span><b style="width:${(x.share||0)*100}%"></b></span><em>${x.share===null?"no data":Math.round(x.share*100)+"% walked"}</em></div>`).join("")+`<p class="soft" style="font-size:14px">Share of moving time walked, by uphill grade.</p>`}

function drawCompare(failed){
 const{now,past,delta,used,sw}=state,skip=failed?` ${failed} other${failed>1?"s were":" was"} skipped for missing or faulty data.`:"";
 $("cmpText").textContent=(sw.length?"This run has a heart-rate problem, so no comparison is given.":!used.length?"No similar earlier runs to compare with.":delta?`At the same adjusted pace, heart rate averaged ${n0(Math.abs(delta.bpm))} bpm ${delta.bpm<0?"below":"above"} ${used.length} similar run${used.length>1?"s":""}. `+(delta.runs>1?`Against single runs it ranged from ${signed(delta.lo)} to ${signed(delta.hi)} bpm, so this is ${delta.clear?"a consistent difference":"not a clear difference"}. `:"")+"Heat, fatigue and terrain also shift this.":"Too few minutes at matching paces for a fair comparison.")+skip;
 $("cmpTable").innerHTML=used.length?`<details><summary>Runs used in the comparison</summary><div class="scroll"><table><thead><tr><th>Date</th><th>Distance</th><th>Time</th><th>Heart rate</th></tr></thead><tbody>${used.map(p=>`<tr><td>${esc(date(p.startTime))}</td><td>${km(p.totalDistance)} km</td><td>${esc(dur(p.totalTimeSeconds))}</td><td>${n0(p.hrAvgValue)}</td></tr>`).join("")}</tbody></table></div></details>`:"";
 drawScatter()}
function drawScatter(){
 const box=$("scatter"),{now,past}=state;box.innerHTML="";if(!now||now.length+past.length<5)return;
 const pts=[...past.map(p=>({...p,o:1})),...now],W=box.clientWidth,H=320,L=40,B=40;
 const xs=pts.map(p=>p.gap),ys=pts.map(p=>p.hr),x0=Math.min(...xs)-.05,x1=Math.max(...xs)+.05,y0=Math.min(...ys)-3,y1=Math.max(...ys)+3;
 const x=v=>L+(v-x0)/(x1-x0)*(W-L-8),y=v=>H-B-(v-y0)/(y1-y0)*(H-B-22);let o='<text class="b" x="0" y="12">Heart rate, bpm</text>';
 ticks(y0,y1,4).forEach(v=>o+=`<line x1="${L}" x2="${W}" y1="${y(v)}" y2="${y(v)}" stroke="var(--line)"/><text x="${L-8}" y="${y(v)+4}" text-anchor="end">${v}</text>`);
 for(let s=720;s>=180;s-=(1000/x0-1000/x1)>180?60:30){const v=1000/s;if(v>x0&&v<x1)o+=`<text x="${x(v)}" y="${H-B+18}" text-anchor="middle">${pace(v)}</text>`}
 o+=`<text x="${W-8}" y="${H-4}" text-anchor="end">Grade-adjusted pace, min/km (faster →)</text>`;
 o+=pts.map(p=>`<circle cx="${x(p.gap).toFixed(1)}" cy="${y(p.hr).toFixed(1)}" r="${p.o?4:5}" fill="var(--${p.o?"past":"now"})" ${p.o?'fill-opacity=".45"':'stroke="var(--panel)" stroke-width="2"'}/>`).join("");
 box.innerHTML=`<svg height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Heart rate against grade-adjusted pace, one dot per minute">${o}</svg>`;
 tipOn(box,box.firstChild,(px,py)=>{if(px===null)return null;let b=null,m=24*24;for(const p of pts){const q=(x(p.gap)-px)**2+(y(p.hr)-py)**2;if(q<=m){m=q;b=p}}return b&&{x:x(b.gap),y:y(b.hr),text:`${b.o?"Earlier run":"This run"}, minute ${b.t/60+1}\n${pace(b.gap)} /km adjusted\n${n0(b.hr)} bpm`}})}

function drawWeeks(){
 const box=$("weeks"),ws=A.weeks(all,local(new Date()));box.innerHTML="";
 const W=box.clientWidth,H=260,L=40,B=26,max=Math.max(100,...ws.map(w=>w.run+w.other)),y=v=>H-B-v/max*(H-B-12),bw=(W-L)/12,t=Math.min(24,bw*.6);let o="";
 ticks(0,max,4).forEach(v=>o+=`<line x1="${L}" x2="${W}" y1="${y(v)}" y2="${y(v)}" stroke="var(--line)"/><text x="${L-8}" y="${y(v)+4}" text-anchor="end">${v}</text>`);
 const cap=(x,a,b,c)=>{const h=a-b;if(h<1)return"";const r=Math.min(4,h);return`<path d="M${x},${a}V${b+r}q0,${-r} ${r},${-r}h${t-2*r}q${r},0 ${r},${r}V${a}Z" fill="${c}"/>`};
 ws.forEach((w,i)=>{const x=L+i*bw+(bw-t)/2,yr=y(w.run);o+=w.other>0?(w.run>0?`<rect x="${x}" y="${yr}" width="${t}" height="${y(0)-yr}" fill="var(--now)"/>`:"")+cap(x,yr-(w.run>0?2:0),y(w.run+w.other),"var(--other)"):cap(x,y(0),yr,"var(--now)");
  if(W>700||i%3===2)o+=`<text x="${x+t/2}" y="${H-6}" text-anchor="middle">${esc(date(w.start))}</text>`});
 box.innerHTML=`<svg height="${H}" viewBox="0 0 ${W} ${H}" role="img" aria-label="Weekly training load, running and other">${o}</svg>`;
 tipOn(box,box.firstChild,px=>{if(px===null||px<L)return null;const i=Math.min(11,(px-L)/bw|0),w=ws[i];return{x:L+(i+.5)*bw,y:y(w.run+w.other),text:`Week of ${date(w.start)}\nRunning ${n0(w.run)}\nOther ${n0(w.other)}\n${w.km.toFixed(0)} km in ${w.runs} runs`}});
 const full=ws.slice(0,-1).filter(w=>w.runs),l=ws.at(-1);
 $("weekText").textContent=`${l.km.toFixed(0)} km of running so far this week. Your median week with running was ${n0(A.median(full.map(w=>w.km)))} km. Load is Suunto's training stress score, and weeks start on Monday.`;
 $("weekTable").innerHTML=`<table><thead><tr><th>Week of</th><th>Running load</th><th>Other load</th><th>Runs</th><th>Running km</th><th>Running time</th></tr></thead><tbody>${ws.map(w=>`<tr><td>${esc(date(w.start))}</td><td>${n0(w.run)}</td><td>${n0(w.other)}</td><td>${w.runs}</td><td>${w.km.toFixed(1)}</td><td>${dur(w.time)}</td></tr>`).join("")}</tbody></table>`}

function drawWarn(){
 const o=(state.sw||[]).map(x=>({k:`${date(state.w.startTime)} (selected): ${x.kind}`,t:x.text}));
 listWarn.forEach(x=>o.push({k:`${date(x.start)}: ${x.kind}`,t:x.text}));
 if(health){const h=health;
  if(h.sleep===null)o.push({k:"Sleep could not be read",t:"Suunto returned an error for sleep data."});else if(!h.sleep.length)o.push({k:"No sleep data in the last 28 days",t:"Suunto returned nothing, so there is no morning readiness view."});
  if(h.rec===null)o.push({k:"Recovery could not be read",t:"Suunto returned an error for recovery data."});else if(!h.rec.length)o.push({k:"No recovery data in the last 28 days",t:"Suunto returned nothing for this period."});
  else{const t=h.rec.map(r=>r.timestamp).filter(Boolean).sort().at(-1);if(t&&t.slice(0,10)<local(back(4)))o.push({k:"Recovery data has stopped",t:`The latest reading is from ${date(t)}.`})}}
 $("warn").innerHTML=o.length?o.map(x=>`<li><b>${esc(x.k)}</b>${esc(x.t)}</li>`).join(""):"<li>Nothing unusual found.</li>"}

const HELLO=[$("title").textContent,$("sub").textContent];
function layout(on){$("top").hidden=$("acts").hidden=$("rest").hidden=!on;$("join").hidden=on}
function welcome(note){cur++;all=[];state={};health=null;listWarn=[];layout(false);[$("title").textContent,$("sub").textContent]=HELLO;$("facts").innerHTML=$("profile").innerHTML="";$("run").innerHTML="";$("hkey").hidden=true;say(note)}
async function start(fresh){
 $("refresh").disabled=true;oldest=0;layout(true);if(!all.length){$("title").textContent="Loading your latest run";$("sub").textContent="Reading the last 12 weeks from Suunto."}
 try{
  await loadList(fresh);
  try{const p=await call("get_current_user_profile",{},DAY,fresh),z=p?.trainingZones?.categories?.RUNNING?.heartRate;if(z?.zone3&&z?.zone4)zones=z}catch{}
  drawWeeks();const id=pick();loadHealth(fresh);
  $("stamp").textContent=`Run list read from Suunto at ${new Date(oldest||Date.now()).toLocaleTimeString("en-GB",{hour:"2-digit",minute:"2-digit"})}. Your runs are kept only in this browser. Disconnect removes them.`;
  if(id)await show(id);else drawWarn()
 }catch(e){if(e?.code==="signed_out"){$("refresh").disabled=false;return welcome("Your Suunto sign-in has expired. Connect again to continue.")}say(explain(e));if(!all.length){$("title").textContent="Suunto data isn't available";$("sub").textContent="";$("warn").innerHTML="<li>Nothing to check yet.</li>";$("cmpText").textContent=$("walkText").textContent="Needs a run from Suunto."}}
 $("refresh").disabled=false}
$("run").onchange=e=>show(e.target.value);$("refresh").onclick=()=>start(true);
let lastW=0;const ro=new ResizeObserver(()=>{const w=innerWidth;if(w===lastW)return;lastW=w;if(state.rs)drawProfile();if(state.now)drawScatter();if(all.length)drawWeeks()});ro.observe(document.body);
$("connect").onclick=async()=>{$("connect").disabled=true;say("");try{await mcp.connect()}catch(e){say(explain(e))}$("connect").disabled=false};
$("leave").onclick=async()=>{await mcp.disconnect();welcome("Disconnected. Your sign-in and saved runs have been removed from this browser.")};
(async()=>{let note="";try{await mcp.finish()}catch(e){note=explain(e)}if(mcp.connected())start(false);else welcome(note)})();
if("serviceWorker"in navigator&&isSecureContext)navigator.serviceWorker.register("sw.js").catch(()=>{});
}
