import { useState, useEffect, useCallback, useRef } from "react";
import React from "react";

import batchSizes from "./batch-sizes.json";
import { pendingBake, saveBake, sendSavedBake as sendExistingBake, guessSize } from "./production-client.js";

const DRAFT_KEY='jc-bake-draft-v1';
const RECEIPTS_KEY='jc-bake-receipts-v1';
function readDraft(storage=localStorage){
  try{
    const raw=storage.getItem(DRAFT_KEY);if(!raw)return {};
    const d=JSON.parse(raw);
    if(d.version!==1||!Array.isArray(d.selected)||!d.fd||typeof d.fd!=='object'||Array.isArray(d.fd)||![0,1,2].includes(d.step))throw Error();
    return d;
  }catch(e){return {unreadable:true};}
}
function writeDraft(draft,storage=localStorage){storage.setItem(DRAFT_KEY,JSON.stringify({...draft,version:1}));}
function readReceipts(storage=localStorage){try{const rows=JSON.parse(storage.getItem(RECEIPTS_KEY)||'[]');return Array.isArray(rows)?rows:[];}catch(e){return [];}}
function rememberReceipt(payload,result,storage=localStorage){
  const receipt={sessionId:payload.sessionId,timestamp:payload.timestamp,status:result.posted?'POSTED':'QUEUED',flavors:Object.entries(payload.flavors).map(([flavor,f])=>({flavor,totalOz:f.totalOz,bags:f.bags}))};
  storage.setItem(RECEIPTS_KEY,JSON.stringify([receipt,...readReceipts(storage).filter(x=>x.sessionId!==receipt.sessionId)].slice(0,20)));
  storage.removeItem(DRAFT_KEY);
}
function mergeReceipts(server,local){
  const rows=new Map(local.map(r=>[r.sessionId,r]));
  server.forEach(r=>rows.set(r.sessionId,r));
  return [...rows.values()].sort((a,b)=>String(b.timestamp||'').localeCompare(String(a.timestamp||''))).slice(0,20);
}

// Peerybingle look (Dec 30, 2026): a card shows its key numbers as small labeled tiles.
const Tiles=({items})=><span className="sc-tiles">{items.map(([label,value,cls])=><span className={'sc-tile'+(cls?' '+cls:'')+(typeof value==='number'&&value<0?' sc-neg':'')} key={label}><small>{label}</small><b>{displayNumber(value)}</b></span>)}</span>;
// Only 4.5 oz bags are sold in cases of six (Kevin, Dec 30). Quantities stay a count of bags; this only words them.
const CASE=6;
const plural=(n,one,many)=>n===1?one:many;
function bagsText(n){n=Number(n)||0;const c=Math.floor(n/CASE),loose=n-c*CASE;if(!c)return n+' '+plural(n,'bag','bags');return c+' '+plural(c,'case','cases')+(loose?' + '+loose+' '+plural(loose,'bag','bags'):'')+' ('+n+' bags)';}
const displayNumber=v=>typeof v==='number'&&Number.isFinite(v)?new Intl.NumberFormat('en-US',{maximumFractionDigits:1}).format(v):v===0?'0':v?String(v):'—';
const when=value=>{const d=new Date(value);return value&&!isNaN(d)?d.toLocaleString('en-US',{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}):'Not available';};
function useWorkspace(apiCall){
  const [data,setData]=useState(null),[error,setError]=useState(''),[loading,setLoading]=useState(true);
  const load=useCallback(async()=>{setLoading(true);const result=await apiCall('getBakeWorkspace');if(result.success&&Array.isArray(result.plan)&&Array.isArray(result.recent)){setData({...result,products:[...result.products].sort((a,b)=>Number(SHORTBREAD.includes(a))-Number(SHORTBREAD.includes(b))),plan:[...result.plan].sort((a,b)=>Number(SHORTBREAD.includes(a.flavor))-Number(SHORTBREAD.includes(b.flavor)))});setError('');}else setError('Current figures could not be loaded. Your entries are safe. Try loading the view again.');setLoading(false);},[]);
  useEffect(()=>{load();const visible=()=>{if(document.visibilityState==='visible')load();};window.addEventListener('jc-bake-saved',load);document.addEventListener('visibilitychange',visible);const timer=setInterval(()=>{if(document.visibilityState==='visible')load();},60000);return()=>{clearInterval(timer);window.removeEventListener('jc-bake-saved',load);document.removeEventListener('visibilitychange',visible);};},[load]);
  return {data,error,loading,load};
}
function ReadStatus({workspace}){
 const {data,error,loading,load}=workspace;
 const times=(data?.feeds||[]).map(f=>new Date(f.success)).filter(d=>!isNaN(d));
 const sosTime=times.length?new Date(Math.min(...times.map(d=>d.getTime()))):null;
 return <div className="read-status"><p className="sos-time">{loading&&!data?'Loading figures…':<>Last updated from SOS: <strong>{sosTime?when(sosTime):'Not available'}</strong></>}</p><button className="sec-btn" disabled={loading} onClick={load}>{loading?'Reloading…':'Reload saved figures'}</button>{error&&<p role="alert" className="notice">{error}{data&&' Previously loaded figures remain below.'}</p>}</div>;
}
function ProductVisibility({workspace}){
 const [changes,setChanges]=useState({}),[message,setMessage]=useState(''),[saving,setSaving]=useState(false);
 const data=workspace.data;
 async function save(){setSaving(true);const result=await apiCall('saveProductVisibility',{products:changes});if(result.success){setChanges({});setMessage('Products shown in the app have been saved for all devices.');await workspace.load();}else setMessage(result.error||'The save could not be confirmed. Load the saved settings before trying again.');setSaving(false);}
 return <section className="panel"><p className="help">Turn off a product you’re not making. Its records stay saved.</p>{!data&&<p className="help">{workspace.loading?'Loading products…':workspace.error||'Products could not be loaded.'}</p>}{data&&<><fieldset disabled={saving} style={{border:0,padding:0}}>{data.products.map(name=><label className="visibility-row" key={name}><input type="checkbox" checked={changes[name]??shown(data,name)} onChange={e=>setChanges(c=>({...c,[name]:e.target.checked}))}/><span>{name}{!data.productionProducts.includes(name)&&<small>Production setup needed before recording a bake.</small>}</span></label>)}<button className="sub-btn" disabled={saving||!Object.keys(changes).length} onClick={save}>{saving?'Saving products…':'Save products shown'}</button></fieldset>{message&&<p role="status">{message}</p>}</>}</section>;
}
// Recipe buttons (Kevin, Dec 15): open the flavor's ReciPal recipe for the chosen batch size. The
// recipe numbers are the ones Shop Book already keeps for the Kitchen screen; they are ReciPal's own.
// Small (32) opens the 30 recipe, because "the 30 is actually 32".
const recipeUrl=id=>`https://www.recipal.com/recipes/${id}/edit`;
const recipeSizeLabel=n=>n===30?'32':displayNumber(n);
function recipesFor(flavor){const k=flavorKey(flavor),hit=Object.entries(KITCHEN_BATCH_SIZES).find(([n])=>flavorKey(n)===k);return hit?hit[1]:[];}
function recipeForSize(flavor,size){
 const list=recipesFor(flavor);if(!list.length)return {none:'No recipe linked yet'};
 if(SHORTBREAD.includes(flavor))return {id:list[0].recipeId,label:'Recipe'};
 const want=Number(size);if(!(want>0))return {none:'Pick a batch size to open its recipe'};
 const r=list.find(x=>x.size===want)||(want===32?list.find(x=>x.size===30):null);
 return r?{id:r.recipeId,label:'Recipe · '+displayNumber(want)}:{none:'No '+displayNumber(want)+' recipe in ReciPal yet'};
}
function RecipeButton({flavor,size}){const r=recipeForSize(flavor,size);return <div className="recipe-line">{r.id?<a className="recipe-btn" href={recipeUrl(r.id)} target="_blank" rel="noopener noreferrer">{r.label}</a>:<span className="recipe-btn recipe-off" aria-disabled="true">{r.none}</span>}</div>;}
// Kitchen supplies (Kevin, Dec 15): his SOS ingredients and supplies, each with "Running low" and "Hide".
// Ticked items gather into "To order". Which SOS items count is worked out here from each item's SOS
// category and type, so new SOS items show up on their own: everything in Z-Ingredients and ZZ-Supplies,
// plus items with no category that aren't crackers, cookies, S'Mores or bookkeeping lines.
const SUP_KEY='jc-supplies-v1';
const SUPPLY_SKIP=/paypal|^hours$|^sales$|shipping price|delivery charge|rush order|custom amount|default for unmatched|^sku$|^test$|sample pack/i;
const supName=n=>String(n||'').replace(/&amp;/g,'&').replace(/\s+/g,' ').trim();
function isSupply(x){
 if(x.type&&x.type!=='Inventory Item')return false;
 const c=x.category||'',n=supName(x.name);
 if(c==='Z-Ingredients'||c==='ZZ-Supplies')return true;
 if(c||!n)return false;
 if(/cracker|shortbread|s.?mores/i.test(n)||SUPPLY_SKIP.test(n))return false;
 if(x.sku&&String(x.sku).trim().toLowerCase()===n.toLowerCase())return false;
 return true;
}
const isPackaging=x=>x.category==='ZZ-Supplies'||/label|bags?\b|box|pouch|sticker|tissue|packaging|^\d+x\d+x\d+/i.test(supName(x.name));
const supCount=n=>typeof n!=='number'||!isFinite(n)?'':n<0?'No usable count in SOS':'SOS count: '+displayNumber(Math.round(n*100)/100);
// Automatic hiding (Kevin, Dec 15): an ingredient that no active recipe in ReciPal uses, and a label or
// package whose name starts with a flavor that isn't turned on, go under Hidden on their own, with the reason.
// Kevin's own Hide always wins, and Bring back keeps an item showing for good.
const supKey=n=>supName(n).toLowerCase().replace(/&/g,' and ').replace(/[^a-z0-9]+/g,' ').trim();
const FLAVOR_WORD_SKIP=new Set(['crackers','cracker','and','the','of']);
const flavorWords=f=>supKey(f).split(' ').filter(w=>w&&!FLAVOR_WORD_SKIP.has(w));
function activeRecipes(workspace){
 const rows=workspace?.data?.plan?workspace.data.plan.filter(r=>shown(workspace.data,r.flavor)):null;
 if(!rows)return null;
 const ids=[];rows.forEach(r=>{const hit=recipeForSize(r.flavor,r.batchSize);const id=hit.id||recipesFor(r.flavor)[0]?.recipeId;if(id&&!ids.includes(id))ids.push(id);});
 return {flavors:rows.map(r=>r.flavor),ids};
}
function readSupMarks(){try{return JSON.parse(localStorage.getItem(SUP_KEY)||'{}')||{};}catch(e){return {};}}
// Urgent (Kevin, Dec 16: "either low or urgent"): a second, stronger mark beside Running low. Helper version 13
// saves it in the Kitchen Supplies tab for every device; until then it is kept on this device only.
const SUP_URGENT_KEY='jc-supplies-urgent-v1';
function readUrgent(){try{return JSON.parse(localStorage.getItem(SUP_URGENT_KEY)||'{}')||{};}catch(e){return {};}}
function saveUrgent(id,on){const u=readUrgent();if(on)u[id]=true;else delete u[id];try{localStorage.setItem(SUP_URGENT_KEY,JSON.stringify(u));}catch(e){}}
function mergedMarks(r){
 const m={...(r.shared?(r.marks||{}):readSupMarks())};
 if(!r.urgentReady){const u=readUrgent();Object.keys(u).forEach(id=>{if(u[id])m[id]={...(m[id]||{}),urgent:true};});}
 return m;
}
const SUP_OPEN_KEY='jc-supplies-open-v1';
function readSupOpen(){try{return JSON.parse(localStorage.getItem(SUP_OPEN_KEY)||'{}')||{};}catch(e){return {};}}
function SupFold({id,title,count,open,setOpen,children}){
 return <details className="t-card sup-hidden" open={!!open} onToggle={e=>{const now=e.currentTarget.open;if(now!==!!open)setOpen(id,now);}}><summary>{title} ({count})</summary>{children}</details>;
}
function SuppliesView({workspace,openOrder}){
 const [data,setData]=useState(null),[err,setErr]=useState(''),[marks,setMarks]=useState({}),[find,setFind]=useState(''),[msg,setMsg]=useState(''),[rp,setRp]=useState(null),[openMap,setOpenMap]=useState(readSupOpen);
 const setOpen=(id,v)=>setOpenMap(m=>{const n={...m,[id]:v};try{localStorage.setItem(SUP_OPEN_KEY,JSON.stringify(n));}catch(e){}return n;});
 useEffect(()=>{if(openOrder)setOpen('order',true);},[openOrder]);
 const active=activeRecipes(workspace),idsKey=active?active.ids.join(','):'';
 useEffect(()=>{if(!idsKey)return;setRp({loading:true});fetch('/api/recipes?ids='+idsKey).then(r=>r.json()).then(r=>setRp(r.success?{ok:true,...r}:{error:r.notSetUp?'notset':'fail'})).catch(()=>setRp({error:'fail'}));},[idsKey]);
 useEffect(()=>{fetch('/api/supplies').then(r=>r.json()).then(r=>{if(!r.success){setErr(r.notReady?'The supplies list isn’t set up yet.':'Your supplies couldn’t be read right now.');return;}setData(r);setMarks(mergedMarks(r));}).catch(()=>setErr('Your supplies couldn’t be read right now. Try again in a minute.'));},[]);
 function mark(id,change){
  const before=marks,next={...marks,[id]:{...(marks[id]||{}),...change}},m=next[id];
  if(!m.low&&!m.hidden&&!m.keep&&!m.urgent)delete next[id];
  setMarks(next);setMsg('');
  if('urgent' in change&&!data.urgentReady)saveUrgent(id,!!m.urgent);
  if(data.shared){fetch('/api/supplies',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id,low:!!m.low,hidden:!!m.hidden,keep:!!m.keep,urgent:!!m.urgent})}).then(r=>r.json()).then(r=>{if(!r.success){setMsg('That change wasn’t saved. Try again.');setMarks(before);}}).catch(()=>{setMsg('That change wasn’t saved. Try again.');setMarks(before);});}
  else{try{localStorage.setItem(SUP_KEY,JSON.stringify(next));}catch(e){}}
 }
 if(err)return <section className="t-card"><p className="t-muted">{err}</p></section>;
 if(!data)return <section className="t-card"><p className="t-muted">Loading your supplies…</p></section>;
 const items=data.items.filter(isSupply).map(x=>({...x,id:String(x.id),name:supName(x.name)})).sort((a,b)=>a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
 // Which items the active recipes and turned-on flavors leave out.
 const used=rp?.ok?new Set(rp.names.map(supKey)):null;
 const ingredientsMatched=used?items.filter(x=>!isPackaging(x)&&used.has(supKey(x.name))).length:0;
 const recipeHide=used&&ingredientsMatched>=5;
 const onWords=new Set((active?.flavors||[]).flatMap(flavorWords));
 const offWords=new Set(Object.keys(KITCHEN_BATCH_SIZES).concat(FLAVORS).filter(f=>!(active?.flavors||[]).some(a=>supKey(a)===supKey(f))).flatMap(flavorWords).filter(w=>!onWords.has(w)));
 const autoWhy=x=>{if(marks[x.id]?.keep)return '';
  if(isPackaging(x)){if(!active)return '';const first=supKey(x.name).split(' ')[0];return offWords.has(first)?'Flavor not turned on':'';}
  return recipeHide&&!used.has(supKey(x.name))?'Not in any active recipe':'';};
 const low=items.filter(x=>(marks[x.id]?.low||marks[x.id]?.urgent)&&!marks[x.id]?.hidden).sort((a,b)=>Number(!!marks[b.id]?.urgent)-Number(!!marks[a.id]?.urgent)),hidden=items.filter(x=>marks[x.id]?.hidden),auto=items.filter(x=>!marks[x.id]?.hidden&&autoWhy(x)),shown=items.filter(x=>!marks[x.id]?.hidden&&!autoWhy(x));
 const unmatched=used?[...new Set(rp.names.map(supName))].filter(n=>!items.some(x=>supKey(x.name)===supKey(n))).sort():[];
 const q=find.trim().toLowerCase(),match=x=>!q||x.name.toLowerCase().includes(q);
 const groups=[['Ingredients',shown.filter(x=>!isPackaging(x)&&match(x))],['Packaging and labels',shown.filter(x=>isPackaging(x)&&match(x))]];
 const copy=()=>{const text=low.map(x=>(marks[x.id]?.urgent?'URGENT: ':'')+x.name).join('\n');(navigator.clipboard?navigator.clipboard.writeText(text):Promise.reject()).then(()=>setMsg('Copied the To order list.')).catch(()=>setMsg('Copying didn’t work on this device.'));};
 const row=x=>{const on=!!marks[x.id]?.low,urg=!!marks[x.id]?.urgent;return <div className="sup-row" key={x.id}><div className="sup-name"><strong>{x.name}</strong>{supCount(x.onHand)&&<small>{supCount(x.onHand)}</small>}</div><div className="sup-acts"><button className={'sup-low'+(on?' on':'')} aria-pressed={on} onClick={()=>mark(x.id,{low:!on})}>{on?'✓ Running low':'Running low'}</button><button className={'sup-low sup-urg'+(urg?' on':'')} aria-pressed={urg} onClick={()=>mark(x.id,{urgent:!urg})}>{urg?'✓ Urgent':'Urgent'}</button><button className="t-link sup-hide" onClick={()=>mark(x.id,{hidden:true,low:false,urgent:false})} aria-label={'Hide '+x.name}>Hide</button></div></div>;};
 return <>
 {!data.shared&&<p className="to-test">Practice copy: this list is how SOS looked this morning, and your ticks and hides are saved on this phone or iPad only.</p>}
 {data.shared&&!data.urgentReady&&<p className="to-test">Urgent marks are kept on this phone or iPad for now. They show on every device once the helper update is installed. Running low and Hide save for every device, as before.</p>}
 <p className="sup-recipal">{!rp||rp.loading?'Reading your active recipes in ReciPal…':rp.error==='notset'?'ReciPal isn’t connected to this copy yet, so nothing is hidden automatically.':rp.error?'ReciPal couldn’t be read just now, so nothing is hidden automatically.':!recipeHide?'Read '+rp.recipesRead+' active recipes from ReciPal, but their ingredient names didn’t match SOS, so no ingredients are hidden automatically.':'Read '+rp.recipesRead+' active recipes from ReciPal'+(rp.subRecipes?' and '+rp.subRecipes+' recipes inside them':'')+'. Ingredients they don’t use are under Hidden.'}</p>
 {msg&&<p className="t-muted" role="status">{msg}</p>}
 <SupFold id="order" title="To order" count={low.length} open={openMap.order} setOpen={setOpen}>{low.length>0&&<button className="t-link" onClick={copy}>Copy list</button>}
  {!low.length&&<p className="t-muted">Nothing here yet. Tap Running low or Urgent on anything you need to buy.</p>}
  {low.map(x=><div className="sup-row" key={x.id}><div className="sup-name"><strong className={marks[x.id]?.urgent?'t-red':''}>{x.name}</strong>{marks[x.id]?.urgent&&<small className="t-red">Urgent</small>}</div><button className="t-link sup-hide" onClick={()=>mark(x.id,{low:false,urgent:false})}>Remove</button></div>)}</SupFold>
 <input className="t-search" type="search" placeholder="Find an ingredient or supply" value={find} onChange={e=>setFind(e.target.value)} aria-label="Find an ingredient or supply"/>
 {groups.map(([title,list])=><SupFold key={title} id={title} title={title} count={list.length} open={q?true:openMap[title]} setOpen={setOpen}>{!list.length&&<p className="t-muted">{q?'Nothing matches that.':'Nothing to show.'}</p>}{list.map(row)}</SupFold>)}
 {(hidden.length+auto.length)>0&&<details className="t-card sup-hidden" open={!!openMap.hidden} onToggle={e=>{const now=e.currentTarget.open;if(now!==!!openMap.hidden)setOpen('hidden',now);}}><summary>Hidden items ({hidden.length+auto.length})</summary>
  {hidden.map(x=><div className="sup-row" key={x.id}><div className="sup-name"><strong>{x.name}</strong><small>Hidden by you</small></div><button className="t-link sup-hide" onClick={()=>mark(x.id,{hidden:false})}>Bring back</button></div>)}
  {auto.map(x=><div className="sup-row" key={x.id}><div className="sup-name"><strong>{x.name}</strong><small>{autoWhy(x)}</small></div><button className="t-link sup-hide" onClick={()=>mark(x.id,{keep:true})}>Bring back</button></div>)}</details>}
 {rp?.ok&&(rp.subRecipeNames||[]).length>0&&<details className="t-card sup-hidden" open={!!openMap.subs} onToggle={e=>{const now=e.currentTarget.open;if(now!==!!openMap.subs)setOpen('subs',now);}}><summary>Recipes inside your recipes ({rp.subRecipeNames.length})</summary><p className="t-muted">Shop Book read the ingredients of each of these too, so what they use counts as used.</p>{[...rp.subRecipeNames].sort().map(n=><div className="sup-row" key={n}><div className="sup-name"><strong>{supName(n)}</strong></div></div>)}</details>}
 {unmatched.length>0&&<details className="t-card sup-hidden" open={!!openMap.unmatched} onToggle={e=>{const now=e.currentTarget.open;if(now!==!!openMap.unmatched)setOpen('unmatched',now);}}><summary>In your recipes but not found in SOS by that name ({unmatched.length})</summary><p className="t-muted">These ReciPal ingredients don’t match an SOS item name exactly, so they may need matching once.</p><button className="t-link" onClick={()=>{const text=unmatched.join('\n');(navigator.clipboard?navigator.clipboard.writeText(text):Promise.reject()).then(()=>setMsg('Copied the list of unmatched ingredients.')).catch(()=>setMsg('Copying didn’t work on this device.'));}}>Copy this list</button>{msg&&<p className="t-muted" role="status">{msg}</p>}{unmatched.map(n=><div className="sup-row" key={n}><div className="sup-name"><strong>{n}</strong></div></div>)}</details>}
 </>;
}
// Supply counts (Kevin, Dec 17: counts that get current and stay current). Kitchen > Count.
// Kevin types what's on the shelf for whatever he counts; Shop Book then keeps each count going on its own:
// every recorded bake takes out what it used (the same amounts the bake script sends to SOS), and BakeMark
// invoices add what came in once he taps "Add to counts". He can count again any time; the newest count wins.
// Which items show comes from SOS (same list as Supplies), and new BakeMark products are matched once
// in the app, so new or changed items need no code change. Nothing here writes to SOS.
const COUNT_LOCAL='jc-supply-counts-v1';
const readLocalBook=()=>{try{const b=JSON.parse(localStorage.getItem(COUNT_LOCAL)||'{}');return {counts:b.counts||[],skipped:b.skipped||[],matches:b.matches||[],bakes:[]};}catch(e){return {counts:[],skipped:[],matches:[],bakes:[]};}};
const writeLocalBook=b=>{try{localStorage.setItem(COUNT_LOCAL,JSON.stringify({counts:b.counts,skipped:b.skipped,matches:b.matches}));}catch(e){}};
const nyStamp=()=>{const p=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date()).map(x=>[x.type,x.value]));return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;};
// Saved times are Keene clock time ("2026-12-18 19:05"); bake times from the bake script are UTC.
function nyTime(s){const m=String(s||'').match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?/);if(!m)return 0;
 const guess=Date.UTC(+m[1],+m[2]-1,+m[3],+(m[4]||12),+(m[5]||0));
 const p=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(guess)).map(x=>[x.type,x.value]));
 const shown=Date.UTC(+p.year,+p.month-1,+p.day,+p.hour,+p.minute);return guess-(shown-guess);}
const bakeTime=s=>{const t=Date.parse(String(s||'').replace(/Z?$/,'Z'));return isFinite(t)?t:0;};
const receivedTime=c=>{const m=String(c.note||'').match(/Invoice date (\d{4}-\d{2}-\d{2})/);return m?nyTime(m[1]+' 12:00'):nyTime(c.saved);};
const shortDay=s=>{const t=nyTime(s);return t?new Date(t).toLocaleDateString('en-US',{month:'short',day:'numeric',timeZone:'America/New_York'}):'';};
const roundN=n=>Math.round(n*100)/100;
// Units (Kevin, Dec 17: "it counts different things in different formats depending on the item"). SOS keeps no
// unit on the item itself; each recorded bake tells SOS which unit it used for each ingredient. Those unit
// numbers are SOS's own list (Tools and settings > Lists > Units of measure, read Dec 17). An item whose bakes
// name one unit counts in that unit; anything else shows as not known, never guessed.
const SOS_UNITS={1:['Fluid Ounce','fl oz'],2:['Ounce','oz'],3:['Pound','lb'],4:['Teaspoon','tsp'],5:['Tablespoon','tbsp'],6:['Unit','each'],7:['50 Pound Bag','50 lb bags'],8:['Finished Cracker Bag','bags'],9:['25lb bag','25 lb bags'],10:['Case','cases'],11:['Yield of Recipe','yields'],12:['Batch','batches'],13:['45 oz Bulk bag','45 oz bags'],14:['2 oz Bag','2 oz bags'],15:['.75 Snack Size','snack bags'],16:['Box of Wine','boxes'],17:['Gallon','gal'],18:['Oil Cube','cubes'],19:['Can, 28oz','28 oz cans'],20:['Can, 12oz','12 oz cans'],21:['Grams','g']};
function unitOf(id,book){
 const seen=new Set();let none=false;
 book.bakes.forEach(b=>b.inputs.forEach(x=>{if(x.id!==id)return;if(x.uom)seen.add(String(x.uom));else none=true;}));
 if(!seen.size&&!none)return {known:false,why:'not used in a recorded bake'};
 if(none||seen.size>1)return {known:false,why:seen.size>1?'bakes use more than one unit':'bakes don’t name a unit'};
 const u=[...seen][0],n=SOS_UNITS[u];
 return n?{known:true,id:u,name:n[0],short:n[1]}:{known:false,why:'SOS unit '+u+' isn’t in Shop Book’s list'};
}
// How much one invoice pack is in an item's unit, from sizes like "50#" or "5#". Only pounds, ounces and
// grams are converted; anything else is left for Kevin to type.
function packIn(size,unit){
 const m=String(size||'').trim().match(/^(\d+(?:\.\d+)?)\s*(#|LBS?|OZ)$/i);
 if(!m||!unit||!unit.known)return null;
 const lb=/oz/i.test(m[2])?Number(m[1])/16:Number(m[1]);
 if(unit.id==='3')return roundN(lb);if(unit.id==='2')return roundN(lb*16);if(unit.id==='21')return roundN(lb*453.592);
 return null;
}
// One item's running count: its newest count, plus deliveries after it, minus what bakes used after it.
function runningCount(id,book){
 const mine=book.counts.filter(c=>c.id===id);
 const last=mine.filter(c=>c.kind==='Count').sort((a,b)=>nyTime(b.saved)-nyTime(a.saved))[0];
 const uses=book.bakes.map(b=>({t:bakeTime(b.date),q:b.inputs.filter(x=>x.id===id).reduce((s,x)=>s+x.qty,0)})).filter(u=>u.q>0);
 const recent=uses.sort((a,b)=>b.t-a.t).slice(0,10),perBake=recent.length?recent.reduce((s,u)=>s+u.q,0)/recent.length:0;
 if(!last)return {counted:false,perBake,used:uses.length>0};
 const from=nyTime(last.saved);
 const added=mine.filter(c=>c.kind==='Received'&&receivedTime(c)>from).reduce((s,c)=>s+c.amount,0);
 const taken=uses.filter(u=>u.t>from).reduce((s,u)=>s+u.q,0);
 const now=roundN(last.amount+added-taken);
 return {counted:true,now,lastCount:last,added:roundN(added),taken:roundN(taken),perBake,used:uses.length>0,bakesLeft:perBake>0?Math.floor(Math.max(0,now)/perBake):null};
}
function InvoiceCard({inv,items,book,save,saveMatch,busy}){
 const [pick,setPick]=useState({});
 const choose=(it,id)=>setPick(p=>{const u=id&&id!=='skip'?unitOf(id,book):null,per=u?packIn(it.size,u):null;return {...p,[it.product]:{...(p[it.product]||{}),id,per:per!==null?String(per):''}};});
 const matchOf=it=>book.matches.find(m=>m.supplier===inv.supplier&&m.product===it.product);
 const lines=inv.items.map(it=>({it,m:matchOf(it)}));
 const open=lines.filter(l=>!l.m);
 const ings=items.filter(x=>!isPackaging(x));
 const add=()=>save('Received',lines.filter(l=>l.m&&l.m.id!=='skip').map(l=>({id:l.m.id,amount:roundN(l.it.qty*l.m.per)})),inv.ref,'Invoice date '+inv.date);
 return <article className="t-card cnt-inv"><div className="t-head"><h3>{inv.supplier} invoice {inv.invoice}</h3><span className="t-muted">{shortDay(inv.date)}</span></div>
  {lines.map(({it,m},i)=><div className="sup-row" key={i}><div className="sup-name"><strong>{it.qty} × {it.description} {it.size}</strong>
   {m?(m.id==='skip'?<small>Not stock, left out</small>:<small>Adds {displayNumber(roundN(it.qty*m.per))}{(u=>u.known&&u.short!=='each'?' '+u.short:'')(unitOf(m.id,book))} to {m.name}</small>):<small className="t-red">Not matched yet</small>}</div>
   {!m&&<div className="cnt-match">
    <select aria-label={'Which item is '+it.description} value={pick[it.product]?.id||''} onChange={e=>choose(it,e.target.value)}><option value="">Pick the item…</option><option value="skip">Not stock (leave it out)</option>{ings.map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</select>
    {pick[it.product]?.id&&pick[it.product].id!=='skip'&&(()=>{const u=unitOf(pick[it.product].id,book);return <><input type="number" inputMode="decimal" min="0" placeholder={'One '+it.size+' in '+(u.known?u.short:'its SOS unit')} aria-label={'How much one '+it.size+' is'} value={pick[it.product]?.per||''} onChange={e=>setPick(p=>({...p,[it.product]:{...p[it.product],per:e.target.value}}))}/><small>{u.known?'One '+it.size+' in '+u.name.toLowerCase()+(u.short==='each'?'':' ('+u.short+')'):'SOS unit not known for this item: '+u.why+'. Type how much one '+it.size+' is in the unit SOS counts it in.'}</small></>;})()}
    <button className="sup-low" disabled={busy||!pick[it.product]?.id||(pick[it.product].id!=='skip'&&!(Number(pick[it.product]?.per)>0))} onClick={()=>saveMatch(inv.supplier,it,pick[it.product])}>Save match</button></div>}
  </div>)}
  <div className="cnt-acts"><button className="sup-low on" disabled={busy||open.length>0} onClick={add}>Add to counts</button><button className="t-link" disabled={busy} onClick={()=>save('Skip',[],inv.ref,'Already in my count')}>Already in my count</button></div>
  {open.length>0&&<p className="t-muted">Match each line once. After that, this product is matched for good.</p>}
 </article>;
}
function CountView(){
 const [items,setItems]=useState(null),[book,setBook]=useState(null),[shared,setShared]=useState(true),[err,setErr]=useState(''),[inv,setInv]=useState(null),[typed,setTyped]=useState({}),[msg,setMsg]=useState(''),[busy,setBusy]=useState(false),[openMap,setOpenMap]=useState({used:true});
 const setOpen=(id,v)=>setOpenMap(m=>({...m,[id]:v}));
 const loadBook=()=>fetch('/api/supplybook').then(r=>r.json()).then(r=>{if(r.success){setShared(true);setBook({counts:r.counts||[],skipped:r.skipped||[],matches:r.matches||[],bakes:r.bakes||[]});}else if(r.notReady&&r.practice){setShared(false);setBook(readLocalBook());}else setErr(r.notReady?'Counting isn’t set up yet.':(r.error||'Counts couldn’t be read right now.'));}).catch(()=>setErr('Counts couldn’t be read right now. Try again in a minute.'));
 useEffect(()=>{
  fetch('/api/supplies').then(r=>r.json()).then(r=>{if(!r.success){setErr('Your supplies couldn’t be read right now.');return;}setItems(r.items.filter(isSupply).map(x=>({...x,id:String(x.id),name:supName(x.name)})).sort((a,b)=>a.name.toLowerCase().localeCompare(b.name.toLowerCase())));}).catch(()=>setErr('Your supplies couldn’t be read right now.'));
  loadBook();
  fetch('/api/invoices').then(r=>r.json()).then(r=>setInv(r.success?r.invoices:{notReady:!!r.notReady,error:r.error})).catch(()=>setInv({error:'fail'}));
 },[]);
 async function save(kind,lines,ref,note){
  setBusy(true);setMsg('');
  if(!shared){const b=readLocalBook(),now=nyStamp();
   if(kind==='Skip')b.skipped.push(ref);else lines.forEach(l=>b.counts.push({saved:now,id:l.id,name:(items.find(x=>x.id===l.id)||{}).name||'',kind,amount:l.amount,note,ref}));
   writeLocalBook(b);setBook(b);setBusy(false);if(kind==='Count')setTyped({});setMsg(kind==='Count'?'Count saved on this device.':kind==='Skip'?'Invoice set aside.':'Delivery added on this device.');return;}
  try{const r=await (await fetch('/api/supplybook',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({kind,lines,ref,note})})).json();
   if(!r.success){setMsg(r.error||'That wasn’t saved. Try again.');}else{if(kind==='Count')setTyped({});setMsg(kind==='Count'?'Count saved.':kind==='Skip'?'Invoice set aside.':r.already?'That invoice was already added.':'Delivery added to your counts.');await loadBook();}
  }catch(e){setMsg('That wasn’t saved. Try again.');}
  setBusy(false);
 }
 async function saveMatch(supplier,it,p){
  const row={supplier,product:it.product,description:it.description+' '+it.size,id:p.id,name:p.id==='skip'?'':(items.find(x=>x.id===p.id)||{}).name||'',per:p.id==='skip'?'':Number(p.per)};
  if(!shared){const b=readLocalBook();b.matches=b.matches.filter(m=>!(m.supplier===supplier&&m.product===it.product)).concat([row]);writeLocalBook(b);setBook(b);return;}
  setBusy(true);setMsg('');
  try{const r=await (await fetch('/api/supplybook',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'match',supplier,product:it.product,description:row.description,item:p.id,per:row.per})})).json();
   if(!r.success)setMsg(r.error||'That match wasn’t saved.');else await loadBook();}catch(e){setMsg('That match wasn’t saved.');}
  setBusy(false);
 }
 if(err)return <section className="t-card"><p className="t-muted">{err}</p></section>;
 if(!items||!book)return <section className="t-card"><p className="t-muted">Loading your counts…</p></section>;
 const info=Object.fromEntries(items.map(x=>[x.id,runningCount(x.id,book)]));
 const firstCount=book.counts.filter(c=>c.kind==='Count').map(c=>nyTime(c.saved)).sort((a,b)=>a-b)[0]||0;
 const handled=new Set([...book.counts.filter(c=>c.kind==='Received').map(c=>c.ref),...book.skipped]);
 const cutoff=Math.max(firstCount-86400000,Date.now()-45*86400000);
 const newInv=Array.isArray(inv)?inv.filter(i=>i.ref&&!handled.has(i.ref)&&nyTime(i.date+' 12:00')>=cutoff):[];
 const usedList=items.filter(x=>info[x.id].used),other=items.filter(x=>!info[x.id].used&&!isPackaging(x)),pack=items.filter(x=>!info[x.id].used&&isPackaging(x));
 const typedLines=Object.entries(typed).filter(([,v])=>v!==''&&isFinite(Number(v))&&Number(v)>=0).map(([id,v])=>({id,amount:Number(v)}));
 const row=x=>{const c=info[x.id],u=unitOf(x.id,book);return <div className="sup-row cnt-row" key={x.id}><div className="sup-name"><strong>{x.name}</strong>
  <small className={u.known?'':'t-red'}>{u.known?'Count in: '+u.name.toLowerCase()+(u.short==='each'?'':' ('+u.short+')'):'SOS unit not known ('+u.why+')'}</small>
  <small>{c.counted?<>Shop Book count: <b>{displayNumber(c.now)}</b>{c.bakesLeft!==null&&<> · about {c.bakesLeft} bake{c.bakesLeft===1?'':'s'} left</>}</>:'Not counted yet'}</small>
  {c.counted&&<small>Counted {displayNumber(c.lastCount.amount)} on {shortDay(c.lastCount.saved)}{c.taken?' · bakes since used '+displayNumber(c.taken):''}{c.added?' · deliveries added '+displayNumber(c.added):''}</small>}
  {!c.counted&&c.perBake>0&&<small>A bake uses about {displayNumber(roundN(c.perBake))}</small>}</div>
  <input className="cnt-box" type="number" inputMode="decimal" min="0" step="any" placeholder={u.known&&u.short!=='each'?'On shelf, '+u.short:'On shelf'} aria-label={'On shelf: '+x.name} value={typed[x.id]??''} onChange={e=>setTyped(t=>({...t,[x.id]:e.target.value}))}/></div>;};
 return <>
  {!shared&&<p className="to-test">Practice copy: counts are kept on this phone or iPad until the helper update is installed. Bakes aren’t subtracted yet here.</p>}
  <p className="sup-recipal">Type what’s on the shelf for anything you count, in the unit shown under its name, and leave the rest blank. After that, recorded bakes take out what they use and invoices add what comes in. Count again any time; the newest count wins.</p>
  {inv&&!Array.isArray(inv)&&<p className="sup-recipal">{inv.notReady?'BakeMark invoices show up here once the helper update is installed.':'Your BakeMark invoices couldn’t be read just now.'}</p>}
  {newInv.map(i=><InvoiceCard key={i.ref} inv={i} items={items} book={book} save={save} saveMatch={saveMatch} busy={busy}/>)}
  {msg&&<p className="t-muted" role="status">{msg}</p>}
  <SupFold id="used" title="Used in your bakes" count={usedList.length} open={openMap.used} setOpen={setOpen}>{!usedList.length&&<p className="t-muted">No recorded bakes found yet.</p>}{usedList.map(row)}</SupFold>
  <SupFold id="other" title="Other ingredients" count={other.length} open={openMap.other} setOpen={setOpen}>{other.map(row)}</SupFold>
  <SupFold id="pack" title="Packaging and labels" count={pack.length} open={openMap.pack} setOpen={setOpen}>{pack.map(row)}</SupFold>
  <div className="cnt-save"><button className="sup-low on" disabled={busy||!typedLines.length} onClick={()=>save('Count',typedLines,'','')}>{typedLines.length?`Save count (${typedLines.length})`:'Save count'}</button></div>
 </>;
}
function RecipeList(){
 const names=Object.keys(KITCHEN_BATCH_SIZES),main=FLAVORS.filter(f=>names.includes(f)),order=[...main,...names.filter(n=>!main.includes(n))];
 return <section className="t-card"><div className="t-head"><h3>Recipes</h3></div><p className="t-muted">Each button opens that recipe in ReciPal, in a new tab. You need to be signed in to ReciPal on this phone or iPad.</p>
 {order.map(n=><div className="recipe-row" key={n}><strong>{n}</strong><span className="recipe-sizes">{KITCHEN_BATCH_SIZES[n].map(x=><a key={x.recipeId} className="recipe-btn" href={recipeUrl(x.recipeId)} target="_blank" rel="noopener noreferrer">{SHORTBREAD.includes(n)?'Recipe':recipeSizeLabel(x.size)}</a>)}</span></div>)}</section>;
}
function PlanEditor({workspace,extras=[]}){
 const [edits,setEdits]=useState({}),[message,setMessage]=useState(''),[saving,setSaving]=useState(false),[openRow,setOpenRow]=useState(null);
 const data={...workspace.data,plan:workspace.data.plan.filter(r=>shown(workspace.data,r.flavor))};
 async function save(){
  setSaving(true);setMessage('');
  const result=await apiCall('saveBakePlan',{planDate:data.planDate,changes:Object.entries(edits).map(([flavor,e])=>({flavor,...e}))});
  if(result.success){setEdits({});setMessage('Plan saved. This has not recorded a bake.');await workspace.load();}
  else setMessage(result.error||'The save could not be confirmed. Keep these entries and load the saved plan before trying again.');
  setSaving(false);
 }
 const crackers=data.plan.filter(r=>!SHORTBREAD.includes(r.flavor));
 const sizeNow=r=>{const e=edits[r.flavor];return e?e.batchSize:r.batchSize;};
 // Each cracker flavor picks its own batch size from a dropdown (Kevin, Dec 15): 32 small, 40 just him, 50 two people.
 // Saved with Save plan into the Bake Planner sheet like before, so every device sees the same size.
 const pickSize=(r,n)=>setEdits(old=>{const prev=old[r.flavor]||{batchSize:r.batchSize,plannedBatches:r.plannedBatches,expected:[r.batchSize,r.plannedBatches]};return {...old,[r.flavor]:{...prev,batchSize:n,plannedBatches:typeof prev.plannedBatches==='number'?prev.plannedBatches:0}};});
 const SIZE_CHOICES=[[32,'Small'],[40,'Just me'],[50,'Two of us']];
 const estimate=(r,size)=>{if(typeof r.needed!=='number'||!(size>0))return r.batchesNeeded;if(size===r.batchSize)return r.batchesNeeded;const exact=r.needed/size;const roundsUp=typeof r.batchesNeeded==='number'&&r.batchSize>0&&r.batchesNeeded===Math.ceil(r.needed/r.batchSize);return roundsUp?Math.ceil(exact):exact;};
 // Compact What to bake (Kevin, Dec 16: "a more compact form"): one line per flavor, the ones that need
 // baking first. Tap a line for its details. Two lines side by side on a wide screen.
 const needs=r=>typeof r.needed==='number'&&r.needed>0;
 const ordered=[...data.plan].map((r,i)=>({r,i})).sort((a,b)=>(Number(needs(b.r))-Number(needs(a.r)))||(needs(a.r)&&needs(b.r)?b.r.needed-a.r.needed:a.i-b.i)).map(x=>x.r);
 const extraOrdered=[...extras].sort((a,b)=>(Number((b.stillToBake||0)>0)-Number((a.stillToBake||0)>0))||((b.stillToBake||0)-(a.stillToBake||0)));
 const toggle=k=>setOpenRow(o=>o===k?null:k);
 const nums=(waiting,stock,toBake,batches,need)=><Tiles items={[['Waiting',waiting],['In stock',stock],['To bake',toBake],['Batches',batches,need?'sc-gold':'']]}/>;
 return <section className="panel plan-editor"><h3>Plan for {data.planDate}</h3>
 <p className="pc-tip">Tap a flavor’s name for its details. Pick a batch size, then Save plan at the bottom.</p>
 <fieldset disabled={saving} style={{border:0,padding:0}}><div className="pc-list">{ordered.map(r=>{
  const e=edits[r.flavor],value=e||{batchSize:r.batchSize,plannedBatches:r.plannedBatches};
  const change=(key,v)=>setEdits(old=>({...old,[r.flavor]:{...(old[r.flavor]||{batchSize:r.batchSize,plannedBatches:r.plannedBatches,expected:[r.batchSize,r.plannedBatches]}),[key]:v===''?'':Number(v)}}));
  const warn=!!r.stockStatus||Object.values(r.stock).some(x=>typeof x==='number'&&x<0),open=openRow===r.flavor;
  return <article className={'pc-line'+(needs(r)?' pc-need':'')+(open?' pc-open':'')} key={r.flavor}>
  <button type="button" className="pc-head" aria-expanded={open} onClick={()=>toggle(r.flavor)}><span className="pc-name"><strong>{r.flavor}</strong>{warn&&<span className="pc-warn" aria-label="Needs attention">!</span>}<span className="pc-chev" aria-hidden="true">{open?'▴':'▾'}</span></span>{nums(r.waiting,r.stockEquivalent,r.needed,estimate(r,value.batchSize),needs(r))}</button>
  <div className="pc-ctrl"><label className="pc-size"><span>Batch</span>{SHORTBREAD.includes(r.flavor)?<input aria-label={r.flavor+' planning batch size'} type="number" inputMode="decimal" min="0.01" step="any" value={value.batchSize??''} onChange={ev=>change('batchSize',ev.target.value)}/>:<select aria-label={r.flavor+' planning batch size'} value={String(value.batchSize??'')} onChange={ev=>pickSize(r,Number(ev.target.value))}>{!SIZE_CHOICES.some(([n])=>n===value.batchSize)&&<option value={String(value.batchSize??'')} disabled={!(value.batchSize>0)}>{value.batchSize>0?displayNumber(value.batchSize)+' (as saved)':'Pick'}</option>}{SIZE_CHOICES.map(([n,l])=><option key={n} value={n}>{n} · {l}</option>)}</select>}</label><RecipeButton flavor={r.flavor} size={value.batchSize}/></div>
  {open&&<div className="pc-more">
   <div className="plan-numbers"><Figure label="Customers waiting" value={r.waiting}/><Figure label="In stock" value={r.stockEquivalent}/><Figure label="Still to bake" value={r.needed}/><Figure label="Batches estimated" value={estimate(r,value.batchSize)}/></div>
   <label className="pc-planned">Planned batches<input aria-label={r.flavor+' planned batches'} type="number" inputMode="decimal" min="0" step="any" value={value.plannedBatches??''} onChange={ev=>change('plannedBatches',ev.target.value)}/></label>
   <div className="package-details"><p>Stock: regular / single {displayNumber(r.stock.s45)} · 15 oz {displayNumber(r.stock.s15)} · 45 oz {displayNumber(r.stock.s450)}</p><p>Waiting: regular / single {displayNumber(r.demand.s45)} · 15 oz {displayNumber(r.demand.s15)} · 45 oz {displayNumber(r.demand.s450)} · 2 oz {displayNumber(r.demand.s2)}</p><p>Plan’s batch size: {displayNumber(r.batchSize)} · Planned batches: {displayNumber(r.plannedBatches)} · Planned output: {displayNumber(r.plannedOutput)}</p><p>{r.demandStatus}</p>{(r.packageStock||[]).map(p=><p key={p.itemId}>{p.label}: stock {displayNumber(p.stock)} · waiting {displayNumber(p.demand)}</p>)}</div>
   {r.stockStatus&&<p className="notice">{r.stockStatus}</p>}
   {Object.values(r.stock).some(x=>typeof x==='number'&&x<0)&&<p className="notice">A stock figure is negative and needs attention. It has been kept visible.</p>}
  </div>}
  </article>;
 })}{extraOrdered.map(f=>{const size=USUAL_BATCH,batches=typeof f.stillToBake==='number'?Math.ceil(f.stillToBake/size):null,k='new-'+f.flavor,open=openRow===k;
  return <article className={'pc-line'+((f.stillToBake||0)>0?' pc-need':'')+(open?' pc-open':'')} key={k}>
  <button type="button" className="pc-head" aria-expanded={open} onClick={()=>toggle(k)}><span className="pc-name"><strong>{f.flavor}</strong>{(f.example||isNewFlavor(f.flavor))&&<span className="badge b-new">New</span>}<span className="pc-chev" aria-hidden="true">{open?'▴':'▾'}</span></span>{nums(f.waiting,f.inStock,f.stillToBake,batches,(f.stillToBake||0)>0)}</button>
  <div className="pc-ctrl"><span className="pc-size"><span>Batch</span><strong>40</strong></span><RecipeButton flavor={f.flavor} size={size}/></div>
  {f.example&&<p className="help">Example only, on this practice copy. Made-up numbers, to show how a new item looks.</p>}
  {open&&<div className="pc-more">
   <div className="plan-numbers"><Figure label="Customers waiting" value={f.waiting}/><Figure label="In stock" value={f.inStock}/><Figure label="Still to bake" value={f.stillToBake}/><Figure label="Batches estimated" value={batches}/></div>
   <p className="help">{f.returning?'On an order while it’s turned off in Products shown. Turn it on there to plan its batches.':'Picked up from SOS on its own. Batches estimated use a batch of 40.'}</p>
   <div className="package-details">{f.packs.map(p=><p key={p.itemId+p.size}>{p.size}: waiting {displayNumber(p.waiting)} · stock {displayNumber(p.stock)}</p>)}{f.inStock===null&&<p>Stock for this one isn’t in the saved SOS stock list yet, so still to bake can’t be worked out.</p>}</div>
  </div>}
  </article>;})}</div><button className="sub-btn" disabled={!Object.keys(edits).length||saving||Object.values(edits).some(e=>typeof e.batchSize!=='number'||e.batchSize<=0||typeof e.plannedBatches!=='number'||e.plannedBatches<0)} onClick={save}>{saving?'Saving plan…':'Save plan'}</button></fieldset>
 {message&&<p role="status" className="help">{message}</p>}</section>;
}
// New items: crackers on open SOS orders that What needs baking doesn't count yet (a new flavor, or a
// flavor that's turned off and back on an order), counted by the planner helper from each SOS item name.
// The New tag shows for a week from the first time this device sees the flavor.
const NEW_KEY='jc-new-flavors-v1',NEW_DAYS=7;
const flavorKey=n=>String(n||'').toLowerCase().replace(/&/g,' and ').replace(/!/g,'').replace(/[^a-z0-9]+/g,' ').trim().replace(/ crackers?$/,'');
function isNewFlavor(name){try{const all=JSON.parse(localStorage.getItem(NEW_KEY)||'{}')||{},k=flavorKey(name);if(!all[k]){all[k]=Date.now();localStorage.setItem(NEW_KEY,JSON.stringify(all));}return Date.now()-all[k]<NEW_DAYS*86400000;}catch(e){return true;}}
function useNewItems(workspace){
 const [items,setItems]=useState(null);
 useEffect(()=>{if(!workspace.data)return;let live=true;fetch('/api/planner?want=items').then(r=>r.json()).then(r=>{if(live)setItems(r&&r.success&&Array.isArray(r.flavors)?r:null);}).catch(()=>{if(live)setItems(null);});return()=>{live=false;};},[workspace.data]);
 return items;
}
function PlanView({workspace,onKitchen,inventoryOnly=false}){
 const data=workspace.data?{...workspace.data,plan:workspace.data.plan.filter(r=>shown(workspace.data,r.flavor))}:null;
 const items=useNewItems(workspace);
 const onPage=new Set((data?.plan||[]).map(r=>flavorKey(r.flavor)));
 const extras=items?items.flavors.filter(f=>!onPage.has(flavorKey(f.flavor))):[];
 // When the new-items count answered, its own "Not counted" line replaces the order feed's.
 const feedNotice=f=>f.status!=='Updated'&&!(items&&/^Updated\b.*not counted/i.test(f.status||''));
 return <><ReadStatus workspace={workspace}/>{data&&<>
 {data.feeds.filter(feedNotice).map(f=><p className="notice" key={f.name}>{f.name} from SOS: {f.status||'Unknown'}{f.detail?' · '+f.detail:''}</p>)}
 {items&&items.notCounted.length>0&&<p className="notice">Not counted: {items.notCounted.join('; ')}</p>}
 {items&&(items.other||[]).map(o=><p className="help" key={'other-'+o.category}>{o.category} (not baked): {o.items.join('; ')}</p>)}
 {!inventoryOnly&&<PlanEditor workspace={workspace} extras={extras}/>}
 {inventoryOnly&&<div className="plan-list">{data.plan.map(r=><article className="plan-card" key={r.flavor}>
 <div className="plan-name"><h3>{r.flavor}</h3>{!inventoryOnly&&typeof r.needed==='number'&&r.needed>0&&<span className="badge b-pend">More needed</span>}</div>
 {inventoryOnly?<div className="plan-numbers"><Figure label="Regular / single" value={r.stock.s45}/><Figure label="15 oz bags" value={r.stock.s15}/><Figure label="45 oz bags" value={r.stock.s450}/>{(r.packageStock||[]).map(p=><Figure key={p.itemId} label={p.label+" bags"} value={p.stock}/>)}</div>:<><div className="plan-numbers"><Figure label="Customers waiting" value={r.waiting}/><Figure label="In stock" value={r.stockEquivalent}/><Figure label="Still to bake" value={r.needed}/><Figure label="Batches estimated" value={r.batchesNeeded}/></div>
 <details><summary>Package quantities and plan details</summary><div className="package-details"><p>Stock: regular / single {displayNumber(r.stock.s45)} · 15 oz {displayNumber(r.stock.s15)} · 45 oz {displayNumber(r.stock.s450)}</p><p>Waiting: regular / single {displayNumber(r.demand.s45)} · 15 oz {displayNumber(r.demand.s15)} · 45 oz {displayNumber(r.demand.s450)} · 2 oz {displayNumber(r.demand.s2)}</p><p>Plan’s batch size: {displayNumber(r.batchSize)} · Planned batches: {displayNumber(r.plannedBatches)} · Planned output: {displayNumber(r.plannedOutput)}</p><p>{r.demandStatus}</p>{(r.packageStock||[]).map(p=><p key={p.itemId}>{p.label}: stock {displayNumber(p.stock)} · waiting {displayNumber(p.demand)}</p>)}</div></details></>}
 {r.stockStatus&&<p className="notice">{r.stockStatus}</p>}
 {Object.values(r.stock).some(x=>typeof x==='number'&&x<0)&&<p className="notice">A stock figure is negative and needs attention. It has been kept visible.</p>}
 </article>)}</div>}
 </>}</>;
}
// In stock (Dec 30, 2026, from Peerybingle's Finished Inventory): one card per flavor with its package
// counts on the front. Read only: the same SOS stock What to bake uses. Counts below zero show as they are.
function StockView({workspace}){
 const [all,setAll]=useState(false),[openRow,setOpenRow]=useState(null);
 const data=workspace.data;
 const list=data?(all?data.plan:data.plan.filter(r=>shown(data,r.flavor))):[];
 const hidden=data?data.plan.length-data.plan.filter(r=>shown(data,r.flavor)).length:0;
 const tilesFor=r=>{const sp=SHORTBREAD_PACKS[r.flavor];
  const t=sp?[[sp.label,r.stock.s45]]:sizesFor(r.flavor).map(z=>[z.label.replace('oz',' oz'),r.stock[z.key]]);
  return t.concat((r.packageStock||[]).map(p=>[p.label,p.stock]));};
 return <><ReadStatus workspace={workspace}/>{data&&<section className="plan-editor"><h3>In stock</h3>
 <p className="pc-tip">Bags on the shelf, as SOS last counted them. Tap a flavor for more.</p>
 <div className="pc-list">{list.map(r=>{const open=openRow===r.flavor,neg=Object.values(r.stock).some(x=>typeof x==='number'&&x<0)||(r.packageStock||[]).some(p=>typeof p.stock==='number'&&p.stock<0);
  return <article className={'pc-line'+(open?' pc-open':'')} key={r.flavor}>
  <button type="button" className="pc-head" aria-expanded={open} onClick={()=>setOpenRow(o=>o===r.flavor?null:r.flavor)}><span className="pc-name"><strong>{r.flavor}</strong>{(neg||r.stockStatus)&&<span className="pc-warn" aria-label="Needs attention">!</span>}{!shown(data,r.flavor)&&<span className="badge">Turned off</span>}<span className="pc-chev" aria-hidden="true">{open?'▴':'▾'}</span></span><Tiles items={tilesFor(r)}/></button>
  {open&&<div className="pc-more"><div className="package-details"><p>Waiting on orders: regular / single {displayNumber(r.demand.s45)} · 15 oz {displayNumber(r.demand.s15)} · 45 oz {displayNumber(r.demand.s450)}</p><p>In stock, counted in regular bags: {displayNumber(r.stockEquivalent)}</p></div>
   {r.stockStatus&&<p className="notice">{r.stockStatus}</p>}
   {neg&&<p className="notice">A count is below zero, so the paperwork in SOS needs a look. It's shown as it is.</p>}</div>}
  </article>;})}</div>
 {hidden>0&&<button className="t-link sc-all" onClick={()=>setAll(v=>!v)}>{all?'Show only products that are on':'Show all products ('+hidden+' turned off)'}</button>}
 </section>}</>;
}
// Product count (Kevin, Dec 31, 2026): the old Product Check, brought back. Count finished bags (cases of 6
// plus loose bags) and other sizes, then see where SOS is off and fix SOS on Kevin's yes.
// The list comes from the SOS stock copy (every finished SOS item in a flavor category), so new or returning
// flavors and sizes show up by themselves. Kevin's four asks: count first (SOS numbers stay hidden until the
// review), count only the flavors picked, save as you go on this device, and an optional reason per difference.
// Only "Fix SOS" changes anything, through the bake script's "productCountFix" (one SOS inventory adjustment).
const PCK_KEY='sb-product-count-v1',PCK_LAST='sb-product-count-last-v1';
const PCK_SKIP_CATS=/^(z-ingredients|zz-supplies|y-recipes|zz-cases)$|s.?mores/i;
const PCK_SKIP_NAMES=/\(s\)|recipe|flavor label|nutrition label|sticker|retail bag|^test$|^sku$|^sample/i;
const PCK_REASONS=['samples','broken','market'];
function pckSize(name,sku){const t=' '+supName(name).toLowerCase()+' ',s=String(sku||'').toUpperCase().replace(/\s+/g,'');
 if(/\b45\s*oz/.test(t)||/-?B-?45$/.test(s))return {key:'s450',label:'45 oz bags',order:3};
 if(/\b15\s*oz/.test(t)||/-?B-?15$/.test(s))return {key:'s15',label:'15 oz bags',order:2};
 if(/\b18\s*oz/.test(t))return {key:'s18',label:'18 oz bags',order:4};
 if(/\b2(\.0)?\s*oz/.test(t))return {key:'s2',label:'2 oz bags',order:5};
 if(/\bretail\b/.test(t)||/-R$/.test(s))return {key:'bag',label:'Bags',order:1};
 return {key:'other',label:supName(name),order:6};}
function pckGroup(x){const c=supName(x.category);
 if(!/seasonal|special/i.test(c))return c.replace(/\s+(crackers?|sales)$/i,'').trim()||c;
 return supName(x.name).replace(/\.+/g,' ').replace(/\b(crackers?|retail|bulk|\d+(\.\d+)?\s*oz)\b/gi,' ').replace(/\s+/g,' ').trim();}
// Every finished SOS item, grouped by flavor. Shop Book's own flavor name is used where one matches.
function pckFlavors(items,data){
 const names=data?.products||[],byKey={},byLen=[...names].sort((a,b)=>flavorKey(b).length-flavorKey(a).length);names.forEach(n=>{byKey[flavorKey(n)]=n;});
 const known=new Set(names);
 const groups={};
 (items||[]).forEach(x=>{
  if(x.type&&x.type!=='Inventory Item')return;
  const cat=supName(x.category);if(!cat||PCK_SKIP_CATS.test(cat))return;
  const name=supName(x.name);if(!name||PCK_SKIP_NAMES.test(name))return;
  // The item's own name wins when it starts with a Shop Book flavor (Chocolate Graham 15 oz sits in SOS's
  // Graham Cracker category); otherwise its SOS category decides.
  const nk=flavorKey(name),byName=byLen.find(n=>nk===flavorKey(n)||nk.startsWith(flavorKey(n)+' '));
  const g=pckGroup(x),flavor=byName||byKey[flavorKey(g)]||g,size=pckSize(name,x.sku);
  if(size.key==='other'){const fw=flavorKey(flavor).split(' ');let w=name.replace(/\.+$/,'').split(/\s+/);while(w.length>1&&(fw.includes(flavorKey(w[0]))||/^crackers?[.,]?$/i.test(w[0])||w[0]==='&'))w=w.slice(1);size.label=w.join(' ').replace(/^[,.\s]+/,'');}
  const f=groups[flavor]||(groups[flavor]={flavor,known:known.has(flavor),items:[]});
  f.items.push({id:String(x.id),name,size,onHand:typeof x.onHand==='number'&&isFinite(x.onHand)?x.onHand:null});
 });
 // Same order as What to bake and In stock (the bake plan's own list); anything not in it goes after, A to Z.
 const order=(data?.plan||[]).map(r=>r.flavor),place=f=>{const i=order.indexOf(f);return i<0?1e6:i;};
 return Object.values(groups).map(f=>({...f,items:f.items.sort((a,b)=>a.size.order-b.size.order||a.name.localeCompare(b.name))})).sort((a,b)=>place(a.flavor)-place(b.flavor)||a.flavor.localeCompare(b.flavor));
}
function pckRead(key){try{const v=JSON.parse(localStorage.getItem(key)||'null');return v&&typeof v==='object'?v:null;}catch(e){return null;}}
function pckWrite(key,v){try{if(v)localStorage.setItem(key,JSON.stringify(v));else localStorage.removeItem(key);}catch(e){}}
const pckNum=v=>v===''||v===null||v===undefined?null:Math.max(0,Math.floor(Number(v)||0));
// A bag row counts as counted once cases or loose bags has a number. A blank row is left alone in SOS.
function pckTotal(c){if(!c)return null;const cs=pckNum(c.cases),lo=pckNum(c.loose),n=pckNum(c.n);
 if(cs===null&&lo===null)return n;return (cs||0)*CASE+(lo||0);}
function pckNewId(){return 'C'+Date.now().toString(36)+Math.random().toString(36).slice(2,8);}
function PckStepper({label,value,onChange}){
 const v=pckNum(value);
 return <label className="pck-step"><span>{label}</span><span className="pck-ctl">
  <button type="button" aria-label={'One less '+label} onClick={()=>onChange(v===null||v===0?(v===0?'':0):v-1)}>−</button>
  <input inputMode="numeric" pattern="[0-9]*" value={v===null?'':v} placeholder="—" onChange={e=>{const t=e.target.value.replace(/[^0-9]/g,'');onChange(t===''?'':Number(t));}}/>
  <button type="button" aria-label={'One more '+label} onClick={()=>onChange((v||0)+1)}>+</button></span></label>;
}
function ProductCountView({workspace}){
 const data=workspace.data;
 const [items,setItems]=useState(null),[synced,setSynced]=useState(''),[err,setErr]=useState(''),[snapshot,setSnapshot]=useState(false);
 const [draft,setDraft]=useState(()=>pckRead(PCK_KEY)),[step,setStep]=useState(()=>pckRead(PCK_KEY)?.step||'pick');
 const [openMore,setOpenMore]=useState({}),[busy,setBusy]=useState(false),[confirm,setConfirm]=useState(false),[result,setResult]=useState(null),[msg,setMsg]=useState('');
 const last=pckRead(PCK_LAST);
 useEffect(()=>{fetch('/api/supplies').then(r=>r.json()).then(r=>{if(!r.success||!Array.isArray(r.items)){setErr('The SOS stock list couldn’t be read right now. Try again in a minute.');return;}setItems(r.items);setSynced(r.synced||'');setSnapshot(!!r.snapshot);}).catch(()=>setErr('The SOS stock list couldn’t be read right now. Try again in a minute.'));},[]);
 const flavors=items?pckFlavors(items,data):[];
 const save=d=>{const next={...d,savedAt:new Date().toISOString()};setDraft(next);pckWrite(PCK_KEY,next);};
 const start=picked=>{save({id:pckNewId(),startedAt:new Date().toISOString(),picked,counts:{},reasons:{},step:'count'});setStep('count');setResult(null);setMsg('');};
 const setCount=(id,part,value)=>save({...draft,counts:{...draft.counts,[id]:{...(draft.counts[id]||{}),[part]:value}}});
 const go=s=>{setStep(s);if(draft)save({...draft,step:s});setConfirm(false);setMsg('');window.scrollTo&&window.scrollTo(0,0);};
 const throwAway=()=>{pckWrite(PCK_KEY,null);setDraft(null);setStep('pick');setConfirm(false);setMsg('');};
 if(err)return <section className="plan-editor"><h3>Count</h3><p className="notice">{err}</p></section>;
 if(!items)return <section className="plan-editor"><h3>Count</h3><p className="pc-tip">Loading your products…</p></section>;
 const copyLine=<p className="pc-tip">SOS numbers are from the copy taken {synced?when(synced):'at the last refresh'}. Fixing SOS checks SOS again first.{snapshot?' This practice copy is showing an older saved list.':''}</p>;
 // Done screen
 if(result)return <section className="plan-editor"><h3>Count saved</h3>
  {result.changed?<p className="pc-tip">SOS is fixed. Adjustment {result.adjustmentNumber||result.adjustmentId} changed {result.changed} {plural(result.changed,'item','items')}.</p>:<p className="pc-tip">Everything you counted already matched SOS, so nothing was changed.</p>}
  <div className="pc-list">{(result.lines||[]).filter(l=>l.change).map(l=><article className="pc-line" key={l.itemId}><strong>{l.name}</strong><p className="pck-diff">SOS had {displayNumber(l.before)}, now {displayNumber(l.counted)} ({l.change>0?'+':''}{displayNumber(l.change)})</p></article>)}</div>
  <button className="t-gold" onClick={()=>{setResult(null);setStep('pick');}}>Done</button></section>;
 // Pick flavors
 if(step==='pick'||!draft){
  // Only flavors being made now (Kevin, Dec 31): Shop Book's own "Products shown" on/off setting decides,
  // the same one What to bake and In stock use. A flavor Shop Book doesn't list yet shows when SOS has
  // bags of it on the shelf, or when a Shop Book product that's on carries its name (shortbread).
  const onNames=(data?.products||[]).filter(n=>shown(data,n)).map(flavorKey);
  const on=flavors.filter(f=>f.known?shown(data,f.flavor):(f.items.some(it=>(it.onHand||0)>0)||onNames.some(k=>(' '+k+' ').includes(' '+flavorKey(f.flavor)+' ')))).map(f=>f.flavor);
  const goPicked=p=>{if(draft){save({...draft,picked:p,step:'count'});setStep('count');setMsg('');}else start(p);};
  return <PckPick flavors={flavors} on={on} draft={draft} last={last} onGo={goPicked} onThrowAway={throwAway}/>;
 }
 const picked=flavors.filter(f=>draft.picked.includes(f.flavor));
 const counted=[];picked.forEach(f=>f.items.forEach(it=>{const n=pckTotal(draft.counts[it.id]);if(n!==null)counted.push({...it,flavor:f.flavor,counted:n});}));
 // Count screen: no SOS numbers on it, so you count what's on the shelf.
 if(step==='count')return <section className="plan-editor"><h3>Count</h3>
  <p className="pc-tip">Count what’s on the shelf. A case is {CASE} bags. Leave a line blank to skip it; only lines with a number are checked.</p>
  <p className="pck-saved">Saved on this device {draft.savedAt?when(draft.savedAt):''}</p>
  <div className="pc-list">{picked.map(f=>{const main=f.items.filter(it=>it.size.key==='bag'),rest=f.items.filter(it=>it.size.key!=='bag');
   const restCounted=rest.some(it=>pckTotal(draft.counts[it.id])!==null),more=openMore[f.flavor]||restCounted||!main.length;
   return <article className="pc-line" key={f.flavor}><strong className="pck-flavor">{f.flavor}</strong>
    {main.map(it=>{const c=draft.counts[it.id]||{},n=pckTotal(c);return <div className="pck-row" key={it.id}>
     <PckStepper label="Cases" value={c.cases} onChange={v=>setCount(it.id,'cases',v)}/>
     <PckStepper label="Loose bags" value={c.loose} onChange={v=>setCount(it.id,'loose',v)}/>
     <p className="pck-total">{n===null?'Not counted':'= '+n+' '+plural(n,'bag','bags')}</p></div>;})}
    {rest.length>0&&(more?rest.map(it=>{const c=draft.counts[it.id]||{};return <div className="pck-row" key={it.id}><PckStepper label={it.size.label} value={c.n} onChange={v=>setCount(it.id,'n',v)}/></div>;})
     :<button type="button" className="t-link" onClick={()=>setOpenMore(o=>({...o,[f.flavor]:true}))}>Other sizes ({rest.length})</button>)}
   </article>;})}</div>
  <div className="pck-bar"><button className="sec-btn" onClick={()=>go('pick')}>Change flavors</button><button className="t-gold" disabled={!counted.length} onClick={()=>go('review')}>Review count ({counted.length})</button></div>
 </section>;
 // Review: now SOS numbers show, with only the differences up front.
 const diffs=counted.map(it=>({...it,sos:it.onHand,diff:it.onHand===null?null:it.counted-it.onHand})).filter(it=>it.diff!==0);
 const matches=counted.length-diffs.length,fixable=diffs;
 const setReason=(id,v)=>save({...draft,reasons:{...draft.reasons,[id]:String(v).slice(0,30)}});
 async function fix(){
  setBusy(true);setMsg('');
  const lines=counted.map(it=>({itemId:Number(it.id),name:it.name,counted:it.counted,sosSeen:it.onHand,reason:(draft.reasons[it.id]||'').trim()}));
  const r=await apiCall('productCountFix',{countId:draft.id,lines});
  setBusy(false);setConfirm(false);
  if(r&&r.success){const done={...r,countId:draft.id,at:new Date().toISOString()};pckWrite(PCK_LAST,{at:done.at,adjustmentNumber:r.adjustmentNumber||r.adjustmentId||'',changed:r.changed||0});pckWrite(PCK_KEY,null);setDraft(null);setResult(done);return;}
  if(r&&/unknown action/i.test(String(r.error||'')))setMsg('Fixing SOS isn’t switched on yet. It comes with the next update to the bake script. Nothing was changed in SOS, and your count is still saved on this device.');
  else setMsg((r&&r.error?r.error+' ':'')+'Nothing is known to have changed in SOS. Your count is still saved on this device.');
 }
 return <section className="plan-editor"><h3>Review count</h3>
  {copyLine}
  {diffs.length?<div className="pc-list">{diffs.map(d=><article className="pc-line pc-need" key={d.id}><strong>{d.flavor}</strong> <span className="pck-size">{d.size.key==='bag'?'bags':d.size.label}</span>
   {d.diff===null?<p className="pck-diff">You counted {d.counted}. SOS has no number for this one, so it can’t be compared.</p>
   :<p className="pck-diff">SOS says {displayNumber(d.sos)}, you counted {d.counted}: <b>{d.diff<0?'short '+displayNumber(-d.diff):'over '+displayNumber(d.diff)}</b></p>}
   {d.diff!==null&&<div className="pck-why"><input value={draft.reasons[d.id]||''} maxLength={30} placeholder="Why? (optional)" onChange={e=>setReason(d.id,e.target.value)}/>{PCK_REASONS.map(w=><button type="button" key={w} className={'pck-chip'+((draft.reasons[d.id]||'')===w?' on':'')} onClick={()=>setReason(d.id,(draft.reasons[d.id]||'')===w?'':w)}>{w}</button>)}</div>}
  </article>)}</div>:<p className="pc-tip">Everything you counted matches SOS.</p>}
  {matches>0&&<p className="pc-tip">{matches} {plural(matches,'line matches','lines match')} SOS and won’t be changed.</p>}
  {msg&&<p className="notice" role="alert">{msg}</p>}
  {confirm?<div className="pck-confirm"><p>This changes SOS: {fixable.length} {plural(fixable.length,'item','items')} will be set to your count in one inventory adjustment. Should I fix SOS?</p>
   <div className="pck-bar"><button className="sec-btn" disabled={busy} onClick={()=>setConfirm(false)}>Not yet</button><button className="t-gold" disabled={busy} onClick={fix}>{busy?'Fixing SOS…':'Yes, fix SOS'}</button></div></div>
  :<div className="pck-bar"><button className="sec-btn" onClick={()=>go('count')}>Back to counting</button>{fixable.length>0&&<button className="t-gold" onClick={()=>setConfirm(true)}>Fix SOS ({fixable.length})</button>}</div>}
 </section>;
}
function PckPick({flavors,on,draft,last,onGo,onThrowAway}){
 const [sel,setSel]=useState(()=>new Set(draft?.picked||[]));
 const toggle=f=>setSel(s=>{const n=new Set(s);n.has(f)?n.delete(f):n.add(f);return n;});
 const [showOff,setShowOff]=useState(false),off=flavors.filter(f=>!on.includes(f.flavor));
 const chip=f=><button type="button" key={f.flavor} className={'pck-chip'+(sel.has(f.flavor)?' on':'')} aria-pressed={sel.has(f.flavor)} onClick={()=>toggle(f.flavor)}>{f.flavor}{!on.includes(f.flavor)?' (off)':''}</button>;
 return <section className="plan-editor"><h3>Count</h3>
  {draft&&<div className="pck-confirm"><p>You have a count in progress from {when(draft.startedAt)}. Your numbers so far are kept when you change flavors.</p><div className="pck-bar"><button className="sec-btn" onClick={()=>{onThrowAway();setSel(new Set());}}>Start over</button></div></div>}
  <p className="pc-tip">Which flavors are you counting? Only the ones you pick are checked against SOS.</p>
  {last&&<p className="pck-saved">Last count: {when(last.at)}{last.changed?', adjustment '+last.adjustmentNumber:', nothing needed changing'}</p>}
  <div className="pck-bar"><button className="sec-btn" onClick={()=>setSel(new Set(on))}>All</button><button className="sec-btn" onClick={()=>setSel(new Set())}>Clear</button></div>
  <div className="pck-pick">{flavors.filter(f=>on.includes(f.flavor)||sel.has(f.flavor)).map(chip)}</div>
  {off.length>0&&<button type="button" className="t-link" onClick={()=>setShowOff(v=>!v)}>{showOff?'Hide turned-off flavors':'Show turned-off flavors ('+off.length+')'}</button>}
  {showOff&&<div className="pck-pick">{off.filter(f=>!sel.has(f.flavor)).map(chip)}</div>}
  <div className="pck-bar"><button className="t-gold" disabled={!sel.size} onClick={()=>onGo([...sel])}>{draft?'Keep counting':'Start counting'} ({sel.size})</button></div>
 </section>;
}
function Figure({label,value}){return <div><span>{label}</span><strong>{displayNumber(value)}</strong></div>;}
function RecentBakes({workspace,standalone=false}){
 const [local,setLocal]=useState(readReceipts);
 useEffect(()=>{const changed=()=>setLocal(readReceipts());window.addEventListener('jc-bake-saved',changed);return()=>window.removeEventListener('jc-bake-saved',changed);},[]);
 const recent=mergeReceipts(workspace.data?.recent||[],local);
 return <section className="recent-bakes">{standalone?<ReadStatus workspace={workspace}/>:<h2>Recent bakes</h2>}
 {!recent.length&&<p className="panel">{workspace.loading?'Loading recent bakes…':workspace.error?'Recent bakes are unavailable. This does not mean there are none.':'No saved bake records to show yet.'}</p>}
 {recent.map(r=><article className="receipt" key={r.sessionId}>
 <div className="plan-name"><strong>{when(r.timestamp)}</strong><span className={'badge '+(r.status==='POSTED'?'b-ship':'b-pend')}>{r.status==='POSTED'?'Reached SOS':r.status==='ATTENTION'?'Needs attention':r.status==='LEGACY'?'Earlier bake':'Saved · waiting for SOS'}</span></div>
 <ul>{r.flavors.map(f=><li key={f.flavor}><strong>{f.flavor}</strong>{f.totalOz!=null&&<> · {displayNumber(f.totalOz)} oz</>}<div>{[['s45','4.5 oz'],['s15','15 oz'],['s450','45 oz'],['s2','2 oz']].filter(([key])=>f.bags?.[key]>0).map(([key,label])=>`${displayNumber(f.bags[key])} × ${key==='s45'&&SHORTBREAD.includes(f.flavor)?'packs':key==='s45'?regularBagOz(f.flavor)+' oz':label}`).join(' · ')}</div></li>)}</ul>
 {r.status==='POSTED'?(r.recordIds?.length>0&&<p className="help">SOS record {r.recordIds.join(', ')}</p>):r.status==='LEGACY'?null:r.status==='ATTENTION'?<p className="notice">The bake is saved, but posting needs review. Do not enter it again or adjust stock to compensate. Keep this receipt for review.</p>:<p className="help">Saved. It reaches SOS within a few minutes. Don’t enter it again.</p>}
 <small>Reference: {r.sessionId}</small></article>)}
 </section>;
}
function greeting(){const h=Number(new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',hour:'numeric',hourCycle:'h23'}).format(new Date()));return h<12?'Good morning, Kevin':h<17?'Good afternoon, Kevin':'Good evening, Kevin';}
// Baking this week, with numbers (Dec 15, his ask): each night shows about how many bags it makes and how
// many of that flavor customers are waiting on; the bottom shows what is still short after this week's
// bakes and, when one fits, one idea for a swap. Numbers come from What needs baking (plus new items on
// open orders). Bags per night = that flavor's batch size in What needs baking (saved in the Bake Planner
// sheet, so every device agrees), else 40.
// It only reads Bake Days; it never changes it. A flavor it can't match is shown plainly, without numbers.
function splitFlavors(name,known){const t=(name||'').trim();if(!t)return [];if(known.has(flavorKey(t)))return [t];const parts=t.split(/\s+and\s+/i).map(x=>x.trim()).filter(Boolean);return parts.length>1?parts:[t];}
function weekFigures(rows,plan,extras,todayKey){
 const info=new Map();
 (plan||[]).forEach(r=>info.set(flavorKey(r.flavor),{name:r.flavor,size:Number(r.batchSize)>0?Number(r.batchSize):null,needed:typeof r.needed==='number'?r.needed:null,waiting:typeof r.waiting==='number'?r.waiting:null}));
 (extras||[]).forEach(f=>{const k=flavorKey(f.flavor);if(!info.has(k))info.set(k,{name:f.flavor,needed:typeof f.stillToBake==='number'?f.stillToBake:null,waiting:typeof f.waiting==='number'?f.waiting:null});});
 const known=new Set(info.keys()),left={};
 info.forEach((v,k)=>{if(typeof v.needed==='number')left[k]=v.needed;});
 const nights=rows.map(r=>{
  if(r.noBake||!r.flavor)return {...r,parts:[]};
  const names=splitFlavors(r.flavor,known);
  const parts=names.map(n=>{const k=flavorKey(n),v=info.get(k);return {name:n,key:k,known:!!v,bags:((r.size)||(v&&v.size)||USUAL_BATCH)/names.length,owed:v?v.waiting:null,needed:v?v.needed:null};});
  if(r.date>=todayKey)parts.forEach(p=>{if(p.key in left)left[p.key]-=p.bags;});
  return {...r,parts};
 });
 const short=Object.keys(left).filter(k=>left[k]>=1&&!SHORTBREAD.includes(info.get(k).name)).map(k=>({name:info.get(k).name,bags:Math.round(left[k])})).sort((a,b)=>b.bags-a.bags);
 // One idea at most. First: a coming night bakes a flavor nobody is waiting on while another is short.
 // Else: two coming nights are out of his usual flavor order.
 let swap=null;const ahead=nights.filter(n=>n.date>todayKey&&n.parts.length===1&&n.parts[0].known);
 const idle=ahead.find(n=>typeof n.parts[0].needed==='number'&&n.parts[0].needed<=0&&n.parts[0].name!==(short[0]||{}).name);
 if(idle&&short.length)swap=`${idle.day}'s ${idle.parts[0].name} isn't needed for orders right now, and ${short[0].name} is about ${short[0].bags} bags short. You could bake ${short[0].name} that night instead.`;
 if(!swap){for(let i=0;i<ahead.length&&!swap;i++)for(let j=i+1;j<ahead.length&&!swap;j++){const a=ahead[i].parts[0].name,b=ahead[j].parts[0].name;if(flavorStep(a)>flavorStep(b))swap=`${ahead[i].day}'s ${a} comes before ${ahead[j].day}'s ${b}. Swapping those two nights keeps your usual flavor order.`;}}
 return {nights,short,swap};
}
// Dec 16 (Kevin: "I need to be able to change on the fly to make it a 50"): when the planner helper is
// connected, this week's nights come from it, so each bake can be tapped to pick 32, 40 or 50. The size is
// saved with that night on Bake Days (helper version 13), so every device agrees. Without the helper it
// falls back to the read-only Bake Days feed, as before.
function BakeWeek({onView,workspace}){
 const [week,setWeek]=useState(null),[state,setState]=useState('loading'),[live,setLive]=useState(null),[sizes,setSizes]=useState(readSizes),[pick,setPick]=useState(null),[note,setNote]=useState('');
 const load=useCallback(()=>{
  fetch('/api/week').then(r=>r.json()).then(r=>{if(r.success){setWeek(r);setState('ok');}else setState(r.notSetUp?'notset':'error');}).catch(()=>setState('error'));
  const t=nyKey(new Date()),from=weekStart(t),to=addDays(from,6);
  fetch(`/api/planner?from=${from}&to=${to}`).then(r=>r.json()).then(r=>setLive(r&&r.success&&r.live?{from,to,today:t,nights:r.nights||[]}:null)).catch(()=>setLive(null));
 },[]);
 useEffect(()=>{load();const visible=()=>{if(document.visibilityState==='visible')load();};document.addEventListener('visibilitychange',visible);return()=>document.removeEventListener('visibilitychange',visible);},[load]);
 const items=useNewItems(workspace||{});
 const ready=!!live||state==='ok',todayKey=live?live.today:(week&&week.today);
 const rows=live?live.nights.filter(n=>n.date>=live.from&&n.date<=live.to&&nightKind(n).kind!=='nobake').map((n,i)=>({id:n.id,date:n.date,flavor:nightKind(n).flavor,start:n.start,end:n.end,size:nightSize(n,sizes),key:(n.id||n.date)+':'+i,day:fmtKey(n.date,{weekday:'short'}),isToday:n.date===live.today}))
  :state==='ok'?week.days.flatMap(d=>d.nights.filter(n=>!n.noBake).map((n,i)=>({...n,key:d.date+':'+i,day:d.label.split(',')[0],isToday:d.isToday}))):[];
 const data=workspace&&workspace.data,plan=data?data.plan.filter(r=>shown(data,r.flavor)):null;
 const onPage=new Set((plan||[]).map(r=>flavorKey(r.flavor))),extras=items?items.flavors.filter(f=>!onPage.has(flavorKey(f.flavor))):[];
 const fig=plan&&ready?weekFigures(rows,plan,extras,todayKey):null;
 const line=n=>{if(!fig||!n.parts.length)return null;return n.parts.map((p,i)=><span key={i} className="t-fig">{n.parts.length>1?p.name+' — ':''}Batch: {displayNumber(Math.round(p.bags))} bags{p.known?(typeof p.owed==='number'?<> · Owed: {displayNumber(Math.round(p.owed))} bags</>:null):<> · not in What needs baking yet</>}</span>);};
 const sized=(size,shared)=>{const n=pick;setPick(null);if(shared)setLive(l=>l&&{...l,nights:l.nights.map(x=>x.id===n.id?{...x,size}:x)});setSizes(readSizes());setNote(`${n.flavor} on ${fmtKey(n.date,{weekday:'short',month:'short',day:'numeric'})} is now a batch of ${size}.`+(shared?'':' Saved on this phone or iPad only for now; it shows on every device once the helper update is installed.'));};
 return <section className="t-card"><div className="t-head"><Spot name="baking"/><h3>Baking this week</h3><small>from your Bake Days calendar</small></div>
 {!ready&&state==='loading'&&<p className="t-muted">Loading Bake Days…</p>}
 {!ready&&state==='notset'&&<p className="t-muted">The bake week isn't set up yet.</p>}
 {!ready&&state==='error'&&<p className="t-muted">Bake Days couldn't be read right now. The rest of Today still works.</p>}
 {ready&&!rows.length&&<p className="t-muted">No bake nights on Bake Days this week.</p>}
 {note&&<p className="t-saved" role="status">{note}</p>}
 {rows.map((r,i)=>{const n=fig?fig.nights[i]:null,tap=!!(live&&r.id&&r.flavor);const inner=<><strong className="t-day">{r.isToday?'Tonight':r.day}</strong><span className="t-main">{r.flavor||'Flavor not set yet'}{n&&line(n)}</span><span className="t-side">{r.start?r.start+(r.end?'–'+r.end:''):''}{tap&&<em className="t-size">{r.size?'Batch of '+r.size:'Pick size'} ›</em>}</span></>;
  return tap?<button type="button" className={'t-row t-wk t-tap'+(r.isToday?' t-today':'')} key={r.key} onClick={()=>{setNote('');setPick(r);}}>{inner}</button>:<div className={'t-row t-wk'+(r.isToday?' t-today':'')} key={r.key}>{inner}</div>;})}
 {ready&&rows.length>0&&!fig&&workspace&&<p className="t-muted">{workspace.error?'Bag counts are unavailable right now; What needs baking couldn’t be read.':'Loading bag counts…'}</p>}
 {fig&&<div className="t-sum"><p><strong>Still short after this week’s bakes:</strong> {fig.short.length?fig.short.slice(0,6).map(s=>`${s.name} ${displayNumber(s.bags)}`).join(' · ')+(fig.short.length>6?` · and ${fig.short.length-6} more`:''):'nothing. This week covers what customers are waiting on.'}</p>{fig.short.length>0&&<p className="t-muted">Bags, from What needs baking, after the bakes from today on.</p>}{fig.swap&&<p><strong>Idea:</strong> {fig.swap}</p>}</div>}
 {live&&rows.some(r=>r.id&&r.flavor)&&<p className="t-muted">Tap a bake to change its batch size.</p>}
 {onView&&<button className="t-link" onClick={()=>onView('planning')}>Plan bakes ›</button>}
 {pick&&<SizeSheet night={pick} flavor={pick.flavor} current={pick.size} onClose={()=>setPick(null)} onSaved={sized}/>}
 </section>;
}
// Projects at a glance on Today (Kevin, Dec 27 call: "only one line" per project, "with the option of opening up
// the window to say this is the entire thing"): one line per project still being built, tap for the whole story.
// Tune-ups (done and working, with small improvements left) show as one count line; finished projects stay off Today.
// On a wide screen the box matches the height of Baking this week and scrolls inside, so neither box has empty space.
const pjYes=p=>/^y(es)?\b/i.test(String(p.check||'').trim());
const clip=(t,n)=>{t=String(t||'').trim();return t.length>n?t.slice(0,n-1).replace(/\s+\S*$/,'')+'…':t;};
const pjBuilding=p=>{const k=pjStage(p);return k==='make'||k==='wait';};
function ProjectSheet({p,onClose,onView}){
 const who=pjWho(p),stage=pjStage(p);
 return <div className="pl-sheet" role="dialog" aria-modal="true" aria-label={p.name} onClick={e=>{if(e.target===e.currentTarget)onClose();}}><div className="pl-sheet-box pj-sheet">
  <div className="t-head"><h3>{p.name}</h3><button className="pl-x" onClick={onClose} aria-label="Close">✕</button></div>
  {p.goal&&<p>{p.goal}</p>}
  {p.next&&<p><strong>{stage==='wait'?(who?'Waiting for '+who+':':'Waiting:'):'Where it stands:'}</strong> {p.next}</p>}
  <div className="pj-meta">
   {pjMine(p)&&<span className="pj-tag pj-you">Your move</span>}
   {who&&stage!=='wait'&&<span className="pj-tag pj-oth">Waiting for {who}</span>}
   {p.business&&<span className={'pj-biz pj-'+(PJ_BIZ_CLASS[pjLow(p.business)]||'xx')}>{p.business}</span>}
   {p.last&&<span>Last moved {pjShort(p.last)}</span>}
  </div>
  {p.where&&<div className="pj-where">{p.where}</div>}
  <button className="t-link" onClick={()=>{onClose();onView('projects');}}>All projects ›</button>
 </div></div>;
}
function ProjectGlance({onView}){
 const [list,setList]=useState(null),[state,setState]=useState('loading'),[open,setOpen]=useState(null);
 const box=useRef(null);
 useEffect(()=>{fetch('/api/planner?want=projects').then(r=>r.json()).then(r=>{if(r.success&&Array.isArray(r.projects)){setList(r.projects);setState('ok');}else setState(r.notSetUp||r.notReady?'notset':'error');}).catch(()=>setState('error'));},[]);
 // Match the Baking this week box beside it: same height when the two sit side by side.
 useEffect(()=>{const me=box.current,mate=me&&me.previousElementSibling;if(!me||!mate)return;
  const fit=()=>{const side=Math.abs(mate.offsetTop-me.offsetTop)<4;me.style.height=side?Math.max(mate.offsetHeight,220)+'px':'';me.classList.toggle('pj-fit',side);};
  fit();const ro=typeof ResizeObserver!=='undefined'?new ResizeObserver(fit):null;if(ro){ro.observe(mate);ro.observe(me.parentElement);}window.addEventListener('resize',fit);
  return()=>{if(ro)ro.disconnect();window.removeEventListener('resize',fit);};},[state]);
 const building=list?list.filter(pjBuilding).sort((a,b)=>(Number(pjMine(b))-Number(pjMine(a)))||((pjDay(b.last)||0)-(pjDay(a.last)||0))):[];
 const tunes=list?list.filter(p=>pjStage(p)==='tune').length:0;
 return <section className="t-card t-pjbox" ref={box}><div className="t-head"><Spot name="projects"/><h3>Projects</h3>{state==='ok'&&<small>{building.length} being built</small>}</div>
 {state==='loading'&&<p className="t-muted">Loading your projects…</p>}
 {state==='notset'&&<p className="t-muted">Your project list isn't connected yet.</p>}
 {state==='error'&&<p className="t-muted">Your projects couldn't be read right now.</p>}
 {state==='ok'&&<div className="t-pjlist">{building.map((p,i)=><button type="button" className="t-pjline" key={p.name+':'+i} onClick={()=>setOpen(p)}>{p.name}{p.focus&&<span className="t-pjfocus">: {p.focus}</span>}</button>)}{!building.length&&<p className="t-muted">Nothing being built right now.</p>}</div>}
 {state==='ok'&&<button className="t-link t-tunes" onClick={()=>onView('projects')}>{tunes===0?'No tune-ups waiting':tunes===1?'1 tune-up waiting':tunes+' tune-ups waiting'} ›</button>}
 {open&&<ProjectSheet p={open} onClose={()=>setOpen(null)} onView={onView}/>}
 </section>;
}
// To order on Today (Kevin, Dec 16): only what he marked himself in Kitchen > Supplies as Running low or
// Urgent, urgent first. Never SOS stock levels (his words: "it can't be overwhelming").
function ToOrderCard({onView}){
 const [state,setState]=useState('loading'),[list,setList]=useState([]);
 useEffect(()=>{fetch('/api/supplies').then(r=>r.json()).then(r=>{if(!r.success||!Array.isArray(r.items)){setState(r&&r.notReady?'notset':'error');return;}const marks=mergedMarks(r);
  const out=r.items.filter(isSupply).map(x=>({id:String(x.id),name:supName(x.name)})).filter(x=>{const m=marks[x.id];return m&&(m.low||m.urgent)&&!m.hidden;}).map(x=>({...x,urgent:!!marks[x.id].urgent})).sort((a,b)=>(Number(b.urgent)-Number(a.urgent))||a.name.toLowerCase().localeCompare(b.name.toLowerCase()));
  setList(out);setState('ok');}).catch(()=>setState('error'));},[]);
 if(state==='ok'&&!list.length)return <section className="t-card t-empty"><div className="t-head"><Spot name="empty"/><h3>To order</h3><button className="t-link" onClick={()=>onView('supplies')}>Nothing to order ›</button></div></section>;
 return <section className="t-card"><div className="t-head"><Spot name="toorder"/><h3>To order</h3>{state==='ok'&&list.length>0&&<small>{list.length} {list.length===1?'item':'items'}</small>}</div>
 {state==='loading'&&<p className="t-muted">Loading your supplies…</p>}
 {state==='notset'&&<p className="t-muted">The supplies list isn’t set up yet.</p>}
 {state==='error'&&<p className="t-muted">Your supplies couldn’t be read right now.</p>}
 {state==='ok'&&!list.length&&<p className="t-muted">Nothing to order.</p>}
 {list.slice(0,5).map(x=><button type="button" className="t-row t-tap" key={x.id} onClick={()=>onView('supplies')}><span className={'t-main'+(x.urgent?' t-red':'')}>{x.name}</span>{x.urgent&&<span className="t-urgent">Urgent</span>}</button>)}
 {list.length>5&&<p className="t-muted">and {list.length-5} more</p>}
 <button className="t-link" onClick={()=>onView('supplies')}>Open Supplies ›</button></section>;
}
// Recent orders: open or closed comes from SOS, read through the planner helper. If that can't be
// reached, fall back to the old list from the Orders tab, whose Status column isn't kept up to date.
function loadOrders(){
 const old=()=>fetch('/api/proxy',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'getOrders'})}).then(r=>{if(!r.ok)throw Error();return r.json();}).then(r=>{if(!r.success||!Array.isArray(r.orders))throw Error();return {orders:r.orders,fromSos:false};});
 return fetch('/api/orders').then(r=>r.ok?r.json():null).catch(()=>null).then(r=>r&&r.success&&Array.isArray(r.orders)?{orders:r.orders,fromSos:true,synced:r.synced}:old());
}
const syncedAt=iso=>{const d=new Date(iso);return isNaN(d)?'':d.toLocaleString('en-US',{timeZone:'America/New_York',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});};
// Shop emails (Dec 25, his ask: "developing our own CRM"). Read only, through the planner helper (version 17):
// it never sends or changes mail and uses no AI. Matched by the email addresses SOS has for each shop. Tapping an
// email opens it in Gmail. Until the helper update is in, these cards say email reading isn't on yet.
function mailWhen(iso){const d=new Date(iso);if(isNaN(d))return '';const day=x=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York'}).format(x);const now=new Date();if(day(d)===day(now))return d.toLocaleTimeString('en-US',{timeZone:'America/New_York',hour:'numeric',minute:'2-digit'});if(day(d)===day(new Date(now.getTime()-864e5)))return 'Yesterday';return d.toLocaleDateString('en-US',{timeZone:'America/New_York',month:'short',day:'numeric'});}
function MailRow({t,title}){return <a className="t-mail" href={t.link} target="_blank" rel="noopener noreferrer"><span className="t-mail-top"><strong>{title}</strong><span className="t-side">{mailWhen(t.date)}</span></span><span className="t-mail-subj">{t.subject}</span>{t.snippet&&<span className="t-muted t-mail-snip">{t.snippet}</span>}</a>;}
const MAIL_OFF='Email reading comes on with the next helper update.';
// Dec 27: helper version 18 keeps only shop emails from the last 14 days whose newest message asks something, leaves
// out mail Gmail sorts as Updates or Forums, and skips any Kevin marked Not needed (Gmail itself is never changed).
function ReplyList(){
 const [mail,setMail]=useState(null),[state,setState]=useState('loading'),[all,setAll]=useState(false),[gone,setGone]=useState({}),[err,setErr]=useState('');
 useEffect(()=>{fetch('/api/mail').then(r=>r.json()).then(r=>{if(r.success){setMail(r);setState('ok');}else setState(r.notReady?'notset':'error');}).catch(()=>setState('error'));},[]);
 const hide=async t=>{setErr('');setGone(g=>({...g,[t.id]:true}));try{const r=await fetch('/api/mail',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'hide',id:t.id})}).then(x=>x.json());if(!r.success){setGone(g=>{const n={...g};delete n[t.id];return n;});setErr(r.notReady?'Not needed comes on with the helper update.':"That wasn't saved. Try again.");}}catch(e){setGone(g=>{const n={...g};delete n[t.id];return n;});setErr("That wasn't saved. Try again.");}};
 const list=state==='ok'?mail.threads.filter(t=>!gone[t.id]):[],shown=all?list:list.slice(0,5);
 if(state==='ok'&&!list.length)return <section className="t-card t-empty"><div className="t-head"><Spot name="empty"/><h3>To reply to</h3><small>No emails waiting on you</small></div></section>;
 return <section className="t-card"><div className="t-head"><Spot name="reply"/><h3>To reply to</h3>{state==='ok'&&list.length>0&&<small>{list.length} {list.length===1?'email':'emails'}</small>}</div>
 {state==='loading'&&<p className="t-muted">Checking your shop emails…</p>}
 {state==='notset'&&<p className="t-muted">{MAIL_OFF}</p>}
 {state==='error'&&<p className="t-muted">Your shop emails couldn't be read right now. The rest of Today still works.</p>}
 {state==='ok'&&!list.length&&<p className="t-muted">No shop emails waiting on you.</p>}
 {shown.map((t,i)=><div className="t-mail-wrap" key={t.link+':'+i}><MailRow t={t} title={t.shop+(t.from&&t.from!==t.shop?' · '+t.from:'')}/>{t.id&&<button type="button" className="t-plain t-small" onClick={()=>hide(t)}>Not needed</button>}</div>)}
 {err&&<p className="t-muted t-red" role="status">{err}</p>}
 {list.length>5&&<button className="t-link" onClick={()=>setAll(a=>!a)}>{all?'Show fewer':'Show all '+list.length+' ›'}</button>}
 {state==='ok'&&list.length>0&&<p className="t-muted">Shop emails from the last 14 days that ask you something. Tap one to open it in Gmail. Not needed takes it off this list only.</p>}
 </section>;
}
function ShopMail({shop}){
 const [mail,setMail]=useState(null),[state,setState]=useState('loading'),[all,setAll]=useState(false);
 useEffect(()=>{setState('loading');setAll(false);fetch('/api/mail?shop='+encodeURIComponent(shop)).then(r=>r.json()).then(r=>{if(r.success){setMail(r);setState('ok');}else setState(r.notReady?'notset':'error');}).catch(()=>setState('error'));},[shop]);
 const list=state==='ok'?mail.threads:[],shown=all?list:list.slice(0,6);
 return <section className="t-card"><div className="t-head"><h3>Recent emails</h3><small>last 30 days</small></div>
 {state==='loading'&&<p className="t-muted">Checking emails with this shop…</p>}
 {state==='notset'&&<p className="t-muted">{MAIL_OFF}</p>}
 {state==='error'&&<p className="t-muted">Emails with this shop couldn't be read right now.</p>}
 {state==='ok'&&mail.noAddresses&&<p className="t-muted">SOS has no email address for this shop, so its emails can't be found here.</p>}
 {state==='ok'&&!mail.noAddresses&&!list.length&&<p className="t-muted">No emails with this shop in the last 30 days.</p>}
 {shown.map((t,i)=><MailRow key={t.link+':'+i} t={t} title={t.youWroteLast?'You wrote last':t.from}/>)}
 {list.length>6&&<button className="t-link" onClick={()=>setAll(a=>!a)}>{all?'Show fewer':'Show all '+list.length+' ›'}</button>}
 </section>;
}
// Follow up (Dec 25): a mark and a short note Kevin puts on a shop himself. Never set on its own, no reminders.
const fuKey=n=>String(n||'').replace(/\s+/g,' ').trim().toLowerCase();
function useFollowUps(){
 const [list,setList]=useState(null),[state,setState]=useState('loading');
 const load=useCallback(()=>fetch('/api/crm?want=followups').then(r=>r.json()).then(r=>{if(r.success){setList(r.followUps);setState('ok');}else setState(r.notReady?'notset':'error');}).catch(()=>setState('error')),[]);
 useEffect(()=>{load();},[load]);
 const save=async(shop,body)=>{try{const r=await fetch('/api/crm',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'followUp',shop,...body})}).then(x=>x.json());if(r.success){await load();return '';}return r.notReady?'Follow up comes on with the next helper update.':(r.error||"That wasn't saved. Try again.");}catch(e){return "That wasn't saved. Try again.";}};
 return {list,state,save};
}
function FollowUpBox({shop,fu}){
 const mark=fu.list&&fu.list.find(f=>fuKey(f.shop)===fuKey(shop));
 const [editing,setEditing]=useState(false),[note,setNote]=useState(''),[busy,setBusy]=useState(false),[err,setErr]=useState('');
 useEffect(()=>{setEditing(false);setErr('');},[shop]);
 const open=()=>{setNote(mark?mark.note:'');setErr('');setEditing(true);};
 const save=async()=>{setBusy(true);const e=await fu.save(shop,{note});setBusy(false);if(e)setErr(e);else setEditing(false);};
 const clear=async()=>{setBusy(true);const e=await fu.save(shop,{clear:true});setBusy(false);if(e)setErr(e);};
 if(fu.state==='notset')return <section className="t-card"><div className="t-head"><h3>Follow up</h3></div><p className="t-muted">Follow up comes on with the next helper update.</p></section>;
 return <section className="t-card"><div className="t-head"><h3>Follow up</h3>{mark&&<small>marked {shortDate(mark.marked.slice(0,10))}</small>}</div>
 {fu.state==='loading'&&<p className="t-muted">Loading…</p>}
 {fu.state==='error'&&<p className="t-muted">Your follow-up list couldn't be read right now.</p>}
 {fu.state==='ok'&&!editing&&(mark?<>{mark.note?<p className="t-fu-note">{mark.note}</p>:<p className="t-muted">Marked to follow up, no note.</p>}<div className="t-fu-btns"><button className="t-plain" disabled={busy} onClick={open}>Change note</button><button className="t-plain" disabled={busy} onClick={clear}>{busy?'Saving…':'Clear follow up'}</button></div></>
  :<><p className="t-muted">Not marked.</p><button className="t-gold" onClick={open}>Follow up</button></>)}
 {editing&&<><textarea className="t-fu-text" rows={3} maxLength={500} value={note} onChange={e=>setNote(e.target.value)} placeholder="A short note, for example what to ask about" aria-label="Follow-up note"/><div className="t-fu-btns"><button className="t-gold" disabled={busy} onClick={save}>{busy?'Saving…':mark?'Save note':'Mark to follow up'}</button><button className="t-plain" disabled={busy} onClick={()=>setEditing(false)}>Cancel</button></div></>}
 {err&&<p className="t-muted t-red" role="status">{err}</p>}
 </section>;
}
function FollowUpList({fu,shops,onOpen}){
 const [busy,setBusy]=useState(''),[err,setErr]=useState('');
 if(fu.state!=='ok'||!fu.list.length)return null;
 const known=new Set(shops.map(x=>fuKey(x.name)));
 const clear=async f=>{setBusy(f.shop);setErr('');const e=await fu.save(f.shop,{clear:true});setBusy('');if(e)setErr(e);};
 return <section className="t-card"><div className="t-head"><h3>Follow up</h3><small>{fu.list.length} {fu.list.length===1?'shop':'shops'} you marked</small></div>
 {fu.list.map(f=><div className="t-fu-row" key={f.shop}><button className="t-fu-open" disabled={!known.has(fuKey(f.shop))} onClick={()=>onOpen(shops.find(x=>fuKey(x.name)===fuKey(f.shop)).name)}><strong>{f.shop}</strong>{f.note&&<span className="t-muted">{f.note}</span>}</button><button className="t-plain" disabled={busy===f.shop} onClick={()=>clear(f)}>{busy===f.shop?'Clearing…':'Clear'}</button></div>)}
 {err&&<p className="t-muted t-red" role="status">{err}</p>}
 </section>;
}
// Dec 27 look update. Spot = one of Kevin's small drawings beside a box title; the files live in public/spots/.
// Until a drawing is added the spot just doesn't show, so nothing waits on the drawings.
function Spot({name}){const [ok,setOk]=useState(true);return ok?<img className="t-spot" src={'/spots/'+name+'.png'} alt="" aria-hidden="true" onError={()=>setOk(false)}/>:null;}
// Tapping an order on Today opens that shop in Shops.
let SHOP_TO_OPEN=null;
function useWide(){const q='(min-width: 900px)';const [w,setW]=useState(()=>typeof window!=='undefined'&&window.matchMedia?window.matchMedia(q).matches:false);
 useEffect(()=>{if(!window.matchMedia)return;const m=window.matchMedia(q),f=()=>setW(m.matches);m.addEventListener?m.addEventListener('change',f):m.addListener(f);return()=>{m.removeEventListener?m.removeEventListener('change',f):m.removeListener(f);};},[]);return w;}
function TodayView({workspace,onKitchen,onView}){
 const [orders,setOrders]=useState(null),[orderError,setOrderError]=useState(''),[local]=useState(readReceipts);
 const [needShop,setNeedShop]=useState(0);
 useEffect(()=>{fetch('/api/takeorder?want=list').then(r=>r.json()).then(r=>{if(r.success)setNeedShop((r.orders||[]).filter(o=>(r.practice||o.status!=='Practice')&&needsShop(o)).length);}).catch(()=>{});},[]);
 useEffect(()=>{loadOrders().then(r=>setOrders(r.orders)).catch(()=>setOrderError('Orders could not be loaded right now.'));},[]);
 const last=mergeReceipts(workspace.data?.recent||[],local)[0];
 const lastBags=last?last.flavors.reduce((t,f)=>t+Object.values(f.bags||{}).reduce((a,b)=>a+(typeof b==='number'?b:0),0),0):0;
 const lastNames=last?last.flavors.map(f=>f.flavor).join(' and '):'';
 const lastStatus=s=>s==='POSTED'?'Reached SOS':s==='ATTENTION'?'Needs attention':s==='LEGACY'?'Earlier bake':'Waiting for SOS';
 return <div className="today">
 <h2 className="t-hello">{greeting()}</h2>
 <div className="t-record"><button className="t-gold" onClick={onKitchen}>Record a completed bake</button><button className="t-gold" onClick={()=>{QUICK_START=true;onView('take');}}>Quick order</button>{last&&<div className="t-last"><span>Last bake: {lastNames}{lastBags>0?', '+displayNumber(lastBags)+' bags':''}</span><span className={'t-pill'+(last.status==='POSTED'?' t-ok':'')}>{lastStatus(last.status)}</span></div>}</div>
 <div className="t-pair t-top">
 <BakeWeek onView={onView} workspace={workspace}/>
 <ProjectGlance onView={onView}/>
 </div>
 <div className="t-pair">
 <section className="t-card"><div className="t-head"><Spot name="orders"/><h3>Recent orders</h3></div>{orderError&&<p className="t-muted">{orderError}</p>}{!orders&&!orderError&&<p className="t-muted">Loading orders…</p>}{orders?.length===0&&<p className="t-muted">No orders to show.</p>}{orders?.slice(0,3).map((o,i)=><button type="button" className="t-row t-tap" key={`${o.id}:${i}`} onClick={()=>{SHOP_TO_OPEN=o.customer;onView('shops');}}><span className="t-main">{o.customer}</span><span className="t-side">{o.status}</span></button>)}{(()=>{const n=needShop;return n>0&&<button type="button" className="t-row t-tap" onClick={()=>onView('take')}><span className="t-main">{n} {n===1?'order needs':'orders need'} a shop</span><span className="t-side">Add ›</span></button>;})()}{(()=>{const fa=fillAsideCount();return fa.count>0&&<button type="button" className="t-row t-tap" onClick={()=>onView('fill')}><span className="t-main">{fa.count} {fa.count===1?'order':'orders'} set aside</span><span className="t-side">{fa.old>0?<span className="fill-tag fill-partly">{fa.old} over 10 days</span>:'Check ›'}</span></button>;})()}<button className="t-link" onClick={()=>onView('orders')}>All orders ›</button></section>
 <ToOrderCard onView={onView}/>
 <ReplyList/>
 </div>
 </div>;
}
const money=v=>'$'+Number(v||0).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
const shortDate=d=>{if(!d)return '';const [y,m,day]=d.split('-').map(Number);return new Date(Date.UTC(y,m-1,day,12)).toLocaleDateString('en-US',{timeZone:'UTC',month:'short',day:'numeric',year:'numeric'});};
// Notes history, people at each shop, prospects and the reorder list (Dec 25, his "Yes, add all four").
// Notes, added people and prospects are saved by the planner helper (version 17) in the order sheet; nothing is
// written to SOS. SOS contacts are shown read only. The reorder list only opens when he picks it: no alerts.
async function crmPost(body){try{const r=await fetch('/api/crm',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}).then(x=>x.json());if(r.success)return {ok:true,id:r.id};return {ok:false,err:r.notReady?'This comes on with the next helper update.':(r.error||"That wasn't saved. Try again.")};}catch(e){return {ok:false,err:"That wasn't saved. Try again."};}}
const crmDay=t=>{const d=String(t||'').slice(0,10);return /^\d{4}-\d{2}-\d{2}$/.test(d)?shortDate(d):'';};
function NoteAdder({kind,who,onSaved,label='Add note'}){
 const [text,setText]=useState(''),[busy,setBusy]=useState(false),[err,setErr]=useState('');
 const save=async()=>{if(!text.trim())return;setBusy(true);setErr('');const r=await crmPost({action:'note',kind,who,note:text});setBusy(false);if(r.ok){setText('');onSaved();}else setErr(r.err);};
 return <><textarea className="t-fu-text" rows={2} maxLength={1000} value={text} onChange={e=>setText(e.target.value)} placeholder="Type a note" aria-label="New note"/><div className="t-fu-btns"><button className="t-gold" disabled={busy||!text.trim()} onClick={save}>{busy?'Saving…':label}</button></div>{err&&<p className="t-muted t-red" role="status">{err}</p>}</>;
}
function NoteList({notes}){return notes.map(n=><div className="t-note" key={n.id}><span className="t-side">{crmDay(n.added)}{n.from?' · '+n.from:''}</span><p>{n.note}</p></div>);}
function ShopCrm({shop}){
 const [info,setInfo]=useState(null),[state,setState]=useState('loading'),[form,setForm]=useState(null),[busy,setBusy]=useState(false),[err,setErr]=useState(''),[allNotes,setAllNotes]=useState(false);
 const load=useCallback(()=>fetch('/api/crm?shop='+encodeURIComponent(shop)).then(r=>r.json()).then(r=>{if(r.success){setInfo(r);setState('ok');}else setState(r.notReady?'notset':'error');}).catch(()=>setState('error')),[shop]);
 useEffect(()=>{setState('loading');setForm(null);setErr('');setAllNotes(false);load();},[load]);
 if(state==='notset')return <section className="t-card"><div className="t-head"><h3>Notes and people</h3></div><p className="t-muted">Notes and people come on with the next helper update.</p></section>;
 if(state!=='ok')return <section className="t-card"><div className="t-head"><h3>Notes and people</h3></div><p className="t-muted">{state==='loading'?'Loading…':"Notes and people couldn't be read right now."}</p></section>;
 const notes=Array.isArray(info.notes)?info.notes:[],sos=(info.people&&Array.isArray(info.people.sos))?info.people.sos:[],added=(info.people&&Array.isArray(info.people.added))?info.people.added:[];
 const addPerson=async()=>{if(!form.name.trim())return;setBusy(true);setErr('');const r=await crmPost({action:'person',shop,...form});setBusy(false);if(r.ok){setForm(null);load();}else setErr(r.err);};
 const remove=async id=>{setBusy(true);setErr('');const r=await crmPost({action:'personRemove',id});setBusy(false);if(r.ok)load();else setErr(r.err);};
 return <>
 <section className="t-card"><div className="t-head"><h3>Notes</h3>{notes.length>0&&<small>newest first</small>}</div>
 <NoteAdder kind="Shop" who={shop} onSaved={load}/>
 {!notes.length&&<p className="t-muted">No notes yet.</p>}
 <NoteList notes={allNotes?notes:notes.slice(0,5)}/>
 {notes.length>5&&<button className="t-link" onClick={()=>setAllNotes(a=>!a)}>{allNotes?'Show fewer':'Show all '+notes.length+' notes ›'}</button>}
 </section>
 <section className="t-card"><div className="t-head"><h3>People</h3></div>
 {added.map(p=><div className="t-person" key={p.id}><span><strong>{p.name}</strong>{p.role&&<span className="t-muted"> · {p.role}</span>}{p.phone&&<><br/><a href={'tel:'+p.phone.replace(/[^\d+]/g,'')}>{p.phone}</a></>}</span><button className="t-plain" disabled={busy} onClick={()=>remove(p.id)}>Remove</button></div>)}
 {sos.length>0&&<p className="t-sub">From SOS orders</p>}
 {sos.map((c,i)=><div className="t-person" key={'s'+i}><span>{c.name&&<><strong>{c.name}</strong><br/></>}{c.email&&<a href={'mailto:'+c.email}>{c.email}</a>}{c.email&&c.phone&&<br/>}{c.phone&&<a href={'tel:'+c.phone.replace(/[^\d+]/g,'')}>{c.phone}</a>}</span><span className="t-side">{crmDay(c.last)}</span></div>)}
 {!added.length&&!sos.length&&<p className="t-muted">No contacts in SOS for this shop yet.</p>}
 {form?<div className="t-pform"><input className="t-fu-text" placeholder="Name" value={form.name} maxLength={80} onChange={e=>setForm({...form,name:e.target.value})} aria-label="Name"/><input className="t-fu-text" placeholder="Phone (optional)" value={form.phone} maxLength={40} inputMode="tel" onChange={e=>setForm({...form,phone:e.target.value})} aria-label="Phone"/><input className="t-fu-text" placeholder="Role, for example does the ordering (optional)" value={form.role} maxLength={80} onChange={e=>setForm({...form,role:e.target.value})} aria-label="Role"/><div className="t-fu-btns"><button className="t-gold" disabled={busy||!form.name.trim()} onClick={addPerson}>{busy?'Saving…':'Save person'}</button><button className="t-plain" disabled={busy} onClick={()=>setForm(null)}>Cancel</button></div></div>
  :<div className="t-fu-btns"><button className="t-plain" onClick={()=>setForm({name:'',phone:'',role:''})}>Add a person</button></div>}
 {err&&<p className="t-muted t-red" role="status">{err}</p>}
 <p className="t-muted">People you add are saved in your order sheet, not in SOS.</p>
 </section></>;
}
// Reorder list: shops past their usual time between orders, from the order history Shops already shows.
// A shop needs at least 3 orders on different days and an order in the last 2 years to have a "usual time".
function reorderList(shops,todayKey){
 const day=d=>Date.parse(d+'T12:00:00Z'),now=day(todayKey),out=[];
 for(const s of shops){try{
  const dates=[...new Set((s.orders||[]).map(o=>o.date).filter(d=>/^\d{4}-\d{2}-\d{2}$/.test(d)))].sort();
  if(dates.length<3)continue;
  const since=Math.round((now-day(dates[dates.length-1]))/864e5);if(since>730||since<0)continue;
  const gaps=[];for(let i=1;i<dates.length;i++)gaps.push((day(dates[i])-day(dates[i-1]))/864e5);
  gaps.sort((a,b)=>a-b);const m=gaps.length%2?gaps[(gaps.length-1)/2]:(gaps[gaps.length/2-1]+gaps[gaps.length/2])/2,usual=Math.max(7,Math.round(m));
  if(since>usual)out.push({name:s.name,town:s.town,state:s.state,last:dates[dates.length-1],usual,since,past:since-usual,ratio:since/usual});
 }catch(e){}}
 return out.sort((a,b)=>a.past-b.past);
}
const spanWords=d=>d<14?d+' days':d<70?Math.round(d/7)+' weeks':Math.round(d/30.4)+' months';
function ReorderView({shops,onOpen}){
 const [more,setMore]=useState(false);
 const all=reorderList(shops,nyKey(new Date())),list=all.filter(x=>x.ratio<=2),long=all.filter(x=>x.ratio>2);
 const row=x=><button className="t-shop" key={x.name} onClick={()=>onOpen(x.name)}><span className="t-shop-name"><strong>{x.name}</strong><small>Usually orders every {spanWords(x.usual)}</small></span><span className="t-side">Last order {shortDate(x.last)}<br/>{spanWords(x.since)} ago</span></button>;
 return <section className="t-card"><div className="t-head"><h3>Past their usual reorder</h3>{list.length>0&&<small>{list.length} {list.length===1?'shop':'shops'}</small>}</div>
 <p className="t-muted">Shops that have gone longer than usual since their last order, from SOS order history, the ones that just went past first. Only shops with at least 3 orders and one in the last 2 years.</p>
 {!list.length&&<p className="t-muted">No shops are just past their usual time right now.</p>}
 {list.map(row)}
 {long.length>0&&<><p className="t-sub">Gone more than twice their usual time</p>{more?long.map(row):<button className="t-link" onClick={()=>setMore(true)}>Show {long.length} {long.length===1?'shop':'shops'} ›</button>}</>}
 </section>;
}
function ProspectsView({shops,onOpen}){
 const [list,setList]=useState(null),[state,setState]=useState('loading'),[form,setForm]=useState({name:'',town:''}),[busy,setBusy]=useState(false),[err,setErr]=useState(''),[pick,setPick]=useState(null),[moving,setMoving]=useState(false),[find,setFind]=useState('');
 const load=useCallback(()=>fetch('/api/crm?want=prospects').then(r=>r.json()).then(r=>{if(r.success&&Array.isArray(r.prospects)){setList(r.prospects);setState('ok');}else setState(r.notReady?'notset':'error');}).catch(()=>setState('error')),[]);
 useEffect(()=>{load();},[load]);
 if(state==='notset')return <section className="t-card"><div className="t-head"><h3>Prospects</h3></div><p className="t-muted">Prospects come on with the next helper update.</p></section>;
 if(state!=='ok')return <section className="t-card"><div className="t-head"><h3>Prospects</h3></div><p className="t-muted">{state==='loading'?'Loading your prospects…':"Your prospects couldn't be read right now."}</p></section>;
 const add=async()=>{if(form.name.trim().length<2)return;setBusy(true);setErr('');const r=await crmPost({action:'prospect',...form});setBusy(false);if(r.ok){setForm({name:'',town:''});load();}else setErr(r.err);};
 const p=pick&&list.find(x=>x.id===pick);
 if(p){
  const q=find.trim().toLowerCase(),matches=q?shops.filter(x=>x.name.toLowerCase().includes(q)).slice(0,8):[];
  const move=async name=>{setBusy(true);setErr('');const r=await crmPost({action:'prospectMove',id:p.id,shop:name});setBusy(false);if(r.ok){setMoving(false);setFind('');load();}else setErr(r.err);};
  return <><button className="t-back" onClick={()=>{setPick(null);setMoving(false);setErr('');}}>‹ All prospects</button>
  <section className="t-card"><div className="t-head"><h3>{p.name}</h3>{p.town&&<small>{p.town}</small>}</div>
  {p.status==='Customer'?<p className="t-muted">Became a customer: {p.becameShop}{p.moved?' ('+crmDay(p.moved)+')':''}. Its notes show on that shop's page too.</p>:<p className="t-muted">Added {crmDay(p.added)}</p>}
  <NoteAdder kind="Prospect" who={p.id} onSaved={load}/>
  {!p.notes.length&&<p className="t-muted">No notes yet.</p>}
  <NoteList notes={p.notes}/>
  {p.status==='Customer'&&shops.some(x=>x.name===p.becameShop)&&<button className="t-link" onClick={()=>onOpen(p.becameShop)}>Open {p.becameShop} ›</button>}
  </section>
  {p.status!=='Customer'&&<section className="t-card"><div className="t-head"><h3>It ordered?</h3></div>
  {!moving?<><p className="t-muted">Once its first order reaches SOS, it shows in Shops. Then you can move it to customers, and its notes go with it.</p><button className="t-plain" onClick={()=>setMoving(true)}>Move to customers</button></>
   :<><input className="t-search t-boxed" type="search" placeholder="Find the shop it became" value={find} onChange={e=>setFind(e.target.value)} aria-label="Find the shop it became"/>
   {q&&!matches.length&&<p className="t-muted">No shop by that name in Shops yet. It shows up once its first order reaches SOS.</p>}
   {matches.map(x=><button className="t-shop" key={x.name} disabled={busy} onClick={()=>move(x.name)}><span className="t-shop-name"><strong>{x.name}</strong>{(x.town||x.state)&&<small>{[x.town,x.state].filter(Boolean).join(', ')}</small>}</span><span className="t-side">Pick</span></button>)}
   <div className="t-fu-btns"><button className="t-plain" onClick={()=>{setMoving(false);setFind('');}}>Cancel</button></div></>}
  {err&&<p className="t-muted t-red" role="status">{err}</p>}</section>}
  </>;
 }
 const open=list.filter(x=>x.status!=='Customer'),done=list.filter(x=>x.status==='Customer');
 return <>
 <section className="t-card"><div className="t-head"><h3>Add a prospect</h3></div><p className="t-muted">A place you'd like to sell to.</p>
 <input className="t-fu-text" placeholder="Name" value={form.name} maxLength={100} onChange={e=>setForm({...form,name:e.target.value})} aria-label="Prospect name"/>
 <input className="t-fu-text" placeholder="Town (optional)" value={form.town} maxLength={60} onChange={e=>setForm({...form,town:e.target.value})} aria-label="Town"/>
 <div className="t-fu-btns"><button className="t-gold" disabled={busy||form.name.trim().length<2} onClick={add}>{busy?'Saving…':'Add prospect'}</button></div>
 {err&&<p className="t-muted t-red" role="status">{err}</p>}</section>
 <section className="t-card"><div className="t-head"><h3>Prospects</h3>{open.length>0&&<small>{open.length}</small>}</div>
 {!open.length&&<p className="t-muted">No prospects yet.</p>}
 {open.map(x=><button className="t-shop" key={x.id} onClick={()=>{setPick(x.id);window.scrollTo(0,0);}}><span className="t-shop-name"><strong>{x.name}</strong>{x.town&&<small>{x.town}</small>}</span><span className="t-side">{x.notes.length?'Last note '+crmDay(x.notes[0].added):'No notes yet'}</span></button>)}
 </section>
 {done.length>0&&<section className="t-card"><div className="t-head"><h3>Became customers</h3></div>{done.map(x=><button className="t-shop" key={x.id} onClick={()=>{setPick(x.id);window.scrollTo(0,0);}}><span className="t-shop-name"><strong>{x.name}</strong><small>Now {x.becameShop}</small></span><span className="t-side">{crmDay(x.moved)}</span></button>)}</section>}
 </>;
}
// Dec 27: when a reorder is about due, worked out from the shop's own order history (same idea as Reorder).
function dueLine(s,todayKey){try{
 const day=d=>Date.parse(d+'T12:00:00Z'),dates=[...new Set((s.orders||[]).map(o=>o.date).filter(d=>/^\d{4}-\d{2}-\d{2}$/.test(d)))].sort();
 if(dates.length<3)return '';
 const gaps=[];for(let i=1;i<dates.length;i++)gaps.push((day(dates[i])-day(dates[i-1]))/864e5);gaps.sort((a,b)=>a-b);
 const m=gaps.length%2?gaps[(gaps.length-1)/2]:(gaps[gaps.length/2-1]+gaps[gaps.length/2])/2,usual=Math.max(7,Math.round(m));
 const last=dates[dates.length-1],since=Math.round((day(todayKey)-day(last))/864e5);if(since<0||since>730)return '';
 if(since>=usual*2)return 'well past their usual reorder';if(since>=usual)return 'reorder due';
 return 'next order around '+new Date(day(last)+usual*864e5).toLocaleDateString('en-US',{timeZone:'UTC',month:'short',day:'numeric'});
}catch(e){return '';}}
const monthDay=d=>{if(!d)return '';const [y,m,day]=d.split('-').map(Number);return new Date(Date.UTC(y,m-1,day,12)).toLocaleDateString('en-US',{timeZone:'UTC',month:'short',day:'numeric'});};
function ShopsView(){
 const [shops,setShops]=useState(null),[state,setState]=useState('loading'),[find,setFind]=useState(''),[open,setOpen]=useState(null);
 const fu=useFollowUps();
 const [tab,setTab]=useState('shops'),[who,setWho]=useState({}),[openOrders,setOpenOrders]=useState({});
 const wide=useWide();
 useEffect(()=>{fetch('/api/shops').then(r=>r.json()).then(r=>{if(r.success){setShops(r.shops);setState('ok');}else setState(r.notSetUp?'notset':'error');}).catch(()=>setState('error'));
  fetch('/api/crm?want=contacts').then(r=>r.json()).then(r=>{if(r&&r.success&&r.contacts&&typeof r.contacts==='object')setWho(r.contacts);}).catch(()=>{});
  loadOrders().then(r=>{const o={};(r.orders||[]).forEach(x=>{if(x.status==='Open'){const k=fuKey(x.customer);o[k]=(o[k]||0)+1;}});setOpenOrders(o);}).catch(()=>{});},[]);
 useEffect(()=>{if(state!=='ok'||!SHOP_TO_OPEN)return;const want=SHOP_TO_OPEN;SHOP_TO_OPEN=null;const hit=shops.find(x=>fuKey(x.name)===fuKey(want));if(hit)setOpen(hit.name);else setFind(want);},[state,shops]);
 if(state==='loading')return <div className="today"><h2 className="t-hello">Shops</h2><section className="t-card"><p className="t-muted">Loading your shops…</p></section></div>;
 if(state!=='ok')return <div className="today"><h2 className="t-hello">Shops</h2><section className="t-card"><p className="t-muted">{state==='notset'?"Shops isn't set up yet.":"Your shops couldn't be read right now. Try again in a minute."}</p></section></div>;
 const shop=open&&shops.find(x=>x.name===open);
 const detail=shop&&<div className="today">
 <button className="t-back" onClick={()=>setOpen(null)}>{wide?'‹ Back to all shops':'‹ Back to Shops'}</button>
 <h2 className="t-hello">{shop.name}</h2>
 {(shop.town||shop.state)&&<p className="t-where">{[shop.town,shop.state].filter(Boolean).join(', ')}</p>}
 <section className="t-card"><div className="t-facts"><div><span>First order</span><strong>{shortDate(shop.firstOrder)}</strong></div><div><span>Last order</span><strong>{shortDate(shop.lastOrder)}</strong></div><div><span>Orders</span><strong>{shop.orderCount}</strong></div><div><span>Total spent</span><strong>{money(shop.totalSpent)}</strong></div></div>
 {shop.topItems.length>0&&<p className="t-muted t-top">Buys most: {shop.topItems.map(i=>i.name).join(', ')}</p>}</section>
 <FollowUpBox shop={shop.name} fu={fu}/>
 <ShopCrm shop={shop.name}/>
 <ShopMail shop={shop.name}/>
 <section className="t-card"><div className="t-head"><h3>Orders</h3></div>{shop.orders.map((o,i)=><div className="t-order" key={o.number+':'+i}><div className="t-order-top"><strong>{shortDate(o.date)}</strong><span className="t-side">{o.number} · {money(o.total)}</span></div><div className="t-muted">{o.items.map(it=>it.qty+' '+it.name).join(' · ')||'No items listed'}</div></div>)}</section>
 </div>;
 if(shop&&!wide)return detail;
 const q=find.trim().toLowerCase();
 const list=q?shops.filter(x=>x.name.toLowerCase().includes(q)||(x.town||'').toLowerCase().includes(q)):shops;
 const openShop=n=>{setOpen(n);if(!wide)window.scrollTo(0,0);};
 const todayKey=nyKey(new Date()),marked=new Set(fu.state==='ok'?fu.list.map(f=>fuKey(f.shop)):[]);
 const split=el=>wide&&detail?<div className="sh-split"><div className="sh-list">{el}</div><div className="sh-detail">{detail||<div className="today"><section className="t-card t-empty"><p className="t-muted">Tap a shop to see its full details here.</p></section></div>}</div></div>:el;
 const sw=<ViewSwitch label="Shops view" value={tab} onPick={setTab} options={[['shops','Shops'],['reorder','Reorder'],['prospects','Prospects']]}/>;
 if(tab==='reorder')return split(<div className="today"><h2 className="t-hello">Shops</h2>{sw}<ReorderView shops={shops} onOpen={openShop}/></div>);
 if(tab==='prospects')return split(<div className="today"><h2 className="t-hello">Shops</h2>{sw}<ProspectsView shops={shops} onOpen={openShop}/></div>);
 return split(<div className="today"><h2 className="t-hello">Shops</h2>{sw}
 <FollowUpList fu={fu} shops={shops} onOpen={openShop}/>
 <input className="t-search" type="search" placeholder="Find a shop or town" value={find} onChange={e=>setFind(e.target.value)} aria-label="Find a shop or town"/>
 {!list.length&&<section className="t-card"><p className="t-muted">No shops match that.</p></section>}
 <div className="sh-cards">{list.map(x=>{const k=fuKey(x.name),contact=who[k],due=dueLine(x,todayKey),buys=(x.topItems||[]).slice(0,2).map(i=>i.name);
  return <button type="button" className={'sh-card'+(open===x.name?' sh-on':'')} key={x.name} onClick={()=>openShop(x.name)}>
  <span className="sh-top"><strong>{x.name}</strong><span className="sh-last">Last order {monthDay(x.lastOrder)}{due&&<> · {due}</>}</span></span>
  <span className="sh-line">{[(x.town||x.state)?[x.town,x.state].filter(Boolean).join(', '):'',contact?'Talk to: '+contact:''].filter(Boolean).join(' · ')}</span>
  {buys.length>0&&<span className="sh-line">Usually buys: {buys.join(', ')}</span>}
  {(openOrders[k]||marked.has(k))&&<span className="sh-tags">{openOrders[k]?<em className="sh-tag sh-open">{openOrders[k]>1?openOrders[k]+' open orders':'Open order'}</em>:null}{marked.has(k)?<em className="sh-tag">Follow up</em>:null}</span>}
  </button>;})}</div>
 </div>);
}
// Projects: Kevin's project list as a board, read fresh each time from the "Projects" tab of the order sheet.
const PJ_STAGES=[
 {k:'build',n:'Being built',w:'Under way, including ones waiting on someone',has:['make','wait'],open:true},
 {k:'tune',n:'Tune-ups',w:'Done and working, with improvements to make',has:['tune']},
 {k:'run',n:'Done and working',w:'Up and running, nothing left to do',has:['run']},
 {k:'idea',n:'Ideas, not started',w:'Thought about, not begun yet',has:['idea']},
 {k:'aside',n:'Paused or finished',w:'On hold, shelved or completed',has:['aside']}];
const PJ_BIZ_ORDER=["Jack's Crackers",'Matilda family','Three Cats','Personal / admin'];
const PJ_BIZ_CLASS={"jack's crackers":'jc','matilda family':'mf','three cats':'tc','personal / admin':'ct'};
const PJ_CLOSE={'early days':1,'midway':2,'nearly there':3};
const PJ_VIEW_KEY='jc-projects-view-v1';
const pjLow=s=>String(s||'').trim().toLowerCase();
function pjStage(p){
 const s=pjLow(p.status);
 if(['done','parked','shelved','inactive','finished','cancelled','canceled'].includes(s))return 'aside';
 if((s==='active'||s==='in process')&&/^parked/i.test(String(p.next||'').trim()))return 'aside';
 if(s==='idea')return 'idea';
 // Waiting on others means someone outside; a Waiting row that waits on Kevin is his to work on now.
 if(s==='waiting')return pjLow(p.waitingOn)==='you'?'make':'wait';
 if(s==='live'||s==='running')return 'run';
 // Dec 27 (his call): Status "Tune-up" = done and working, with improvements to make.
 if(/^tune[\s-]?ups?$|^tweaks?$/.test(s))return 'tune';
 return 'make';
}
const pjKnownStatus=s=>['idea','active','in process','waiting','live','tune-up','tune up','tune-ups','tweak'].includes(pjLow(s));
const pjDay=s=>{const m=String(s||'').match(/^(\d{4})-(\d{2})-(\d{2})/);return m?new Date(Number(m[1]),Number(m[2])-1,Number(m[3])):null;};
const pjShort=s=>{const d=pjDay(s);return d?d.toLocaleDateString('en-US',{month:'short',day:'numeric'}):String(s||'');};
const pjMine=p=>pjLow(p.waitingOn)==='you';
function pjReadView(){try{const v=JSON.parse(localStorage.getItem(PJ_VIEW_KEY)||'{}');return {biz:typeof v.biz==='string'?v.biz:'ALL',onlyMe:!!v.onlyMe};}catch(e){return {biz:'ALL',onlyMe:false};}}
const pjWho=p=>{const w=String(p.waitingOn||'').trim();return w&&pjLow(w)!=='nobody'&&pjLow(w)!=='you'?w:'';};
function ProjectCard({p,sunday,stage}){
 const close=PJ_CLOSE[pjLow(p.closeness)]||0,day=pjDay(p.last),week=!!(day&&day>=sunday),mine=pjMine(p),who=pjWho(p);
 const statusWord=stage==='aside'?(pjLow(p.status)==='active'||pjLow(p.status)==='in process'?'Parked':p.status):(!pjKnownStatus(p.status)?(p.status||'No status yet'):'');
 return <article className={'pj-card'+(close?' pj-c'+close:'')}>
  <h3>{p.name}</h3>
  {stage==='wait'?<p className="pj-wait"><strong>{who?'Waiting for '+who+':':'Waiting:'}</strong> {p.next||'no detail given yet'}</p>:p.next&&<p>{p.next}</p>}
  <div className="pj-meta">
   {close>0&&<span className="pj-near">{p.closeness}</span>}
   {p.business&&<span className={'pj-biz pj-'+(PJ_BIZ_CLASS[pjLow(p.business)]||'xx')}>{p.business}</span>}
   {statusWord&&<span className="pj-tag pj-oth">{statusWord}</span>}
   {mine&&stage!=='aside'&&<span className="pj-tag pj-you">Your move</span>}
   {who&&stage!=='wait'&&stage!=='aside'&&<span className="pj-tag pj-oth">Waiting for {who}</span>}
   {week&&<span className="pj-tag pj-wk">Moved this week</span>}
   {p.last&&<span>Last moved {pjShort(p.last)}</span>}
  </div>
  {p.where&&<div className="pj-where">{p.where}</div>}
 </article>;
}
// Projects area (Kevin, Dec 16: "There are ideas to develop, ideas in development that need further thought,
// and active projects"): three groups. Active projects is the Projects tab of the order sheet. Ideas to develop
// and In development both come from the separate "In Development" tab, split by its Stage column.
const PJ_TABS=[['projects','Active projects'],['ideas','Ideas to develop'],['dev','In development']];
function ProjectsArea({tab,setTab}){
 return <><div className="today pj-switch"><ViewSwitch label="Which projects" value={tab} onPick={setTab} options={PJ_TABS}/></div>{tab==='projects'?<ProjectsView/>:<InDevView stage={tab}/>}</>;
}
const DEV_KINDS=[['flavor','Flavors'],['packaging','Packaging'],['other','Products and other']];
const devKind=p=>{const k=pjLow(p.kind);return k.startsWith('flavor')?'flavor':k.startsWith('packag')?'packaging':'other';};
const devStage=p=>pjLow(p.stage)==='idea to develop'?'ideas':'dev';
function InDevView({stage}){
 const [list,setList]=useState(null),[state,setState]=useState('loading');
 useEffect(()=>{fetch('/api/planner?want=indev').then(r=>r.json()).then(r=>{if(r.success&&Array.isArray(r.items)){setList(r.items);setState('ok');}else setState(r.notReady?'notready':r.notSetUp?'notset':'error');}).catch(()=>setState('error'));},[]);
 const title=stage==='ideas'?'Ideas to develop':'In development';
 const what=stage==='ideas'?'Ideas you haven’t started yet, like new flavors.':'Started, but still needs more thought before it becomes a project.';
 const mine=state==='ok'?list.filter(p=>devStage(p)===stage):[];
 return <div className="today pj">
  <h2 className="t-hello">{title}</h2>
  <p className="pj-note">{what} From the In Development tab of your order sheet, kept apart from your active projects.</p>
  {state==='loading'&&<section className="t-card"><p className="t-muted">Loading…</p></section>}
  {state==='notready'&&<section className="t-card"><p className="t-muted">This list is set up in your order sheet (the In Development tab). Shop Book needs a small helper update before it can show it here.</p></section>}
  {state==='notset'&&<section className="t-card"><p className="t-muted">This list isn't connected yet.</p></section>}
  {state==='error'&&<section className="t-card"><p className="t-muted">This list couldn't be read right now. Try again in a minute.</p></section>}
  {state==='ok'&&!mine.length&&<section className="t-card"><p className="t-muted">Nothing here right now.</p></section>}
  {state==='ok'&&DEV_KINDS.map(([k,name])=>{const items=mine.filter(p=>devKind(p)===k);if(!items.length)return null;
   return <section key={k} className="dev-group"><h3 className="dev-title">{name} <small>{items.length}</small></h3><div className="pj-cards">{items.map((p,i)=><article className="pj-card dev-card" key={p.name+':'+i}>
    <h3>{p.name}</h3>
    {p.where&&<p className="dev-stage">{p.where}</p>}
    {p.next&&<p><strong>Next step:</strong> {p.next}</p>}
    <div className="pj-meta"><span className="pj-tag pj-oth">{p.kind||'Other'}</span>{p.last&&<span>Last moved {pjShort(p.last)}</span>}</div>
    {p.note&&<a className="recipe-btn dev-btn" href={'https://hjarni.com/notes/'+p.note} target="_blank" rel="noopener noreferrer">Open punch list</a>}
   </article>)}</div></section>;})}
 </div>;
}
function ProjectsView(){
 const [list,setList]=useState(null),[state,setState]=useState('loading'),[view,setView]=useState(pjReadView);
 useEffect(()=>{fetch('/api/planner?want=projects').then(r=>r.json()).then(r=>{if(r.success&&Array.isArray(r.projects)){setList(r.projects);setState('ok');}else setState(r.notSetUp||r.notReady?'notset':'error');}).catch(()=>setState('error'));},[]);
 useEffect(()=>{try{localStorage.setItem(PJ_VIEW_KEY,JSON.stringify(view));}catch(e){}},[view]);
 if(state!=='ok')return <div className="today"><h2 className="t-hello">Projects</h2><section className="t-card"><p className="t-muted">{state==='loading'?'Loading your projects…':state==='notset'?"Your project list isn't connected yet.":"Your projects couldn't be read right now. Try again in a minute."}</p></section></div>;
 return <ProjectsBoard list={list} view={view} setView={setView}/>;
}
function ProjectsBoard({list,view,setView,today}){
 const now=today||new Date(),sunday=new Date(now.getFullYear(),now.getMonth(),now.getDate()-now.getDay());
 const present=[...new Set(list.map(p=>p.business).filter(Boolean))];
 const bizList=[...PJ_BIZ_ORDER.filter(b=>present.includes(b)),...present.filter(b=>!PJ_BIZ_ORDER.includes(b)).sort()];
 const biz=view.biz==='ALL'||bizList.includes(view.biz)?view.biz:'ALL';
 const inBiz=p=>biz==='ALL'||p.business===biz;
 const live=list.filter(p=>pjStage(p)!=='aside'&&inBiz(p)),need=live.filter(pjMine);
 const order=(a,b)=>((PJ_CLOSE[pjLow(b.closeness)]||0)-(PJ_CLOSE[pjLow(a.closeness)]||0))||((pjDay(b.last)||0)-(pjDay(a.last)||0));
 const byDate=(a,b)=>(pjDay(b.last)||0)-(pjDay(a.last)||0);
 return <div className="today pj">
  <div className="pj-top"><h2 className="t-hello">Active projects</h2>
   <div className="pj-tally"><div><b>{need.length}</b><span>your move next</span></div><div><b>{live.filter(p=>pjStage(p)==='wait').length}</b><span>waiting on others</span></div><div><b>{live.filter(p=>{const d=pjDay(p.last);return d&&d>=sunday;}).length}</b><span>moved this week</span></div></div></div>
  <div className="pj-bar" role="toolbar" aria-label="Filter the board">
   {['ALL',...bizList].map(b=><button key={b} type="button" aria-pressed={biz===b} onClick={()=>setView(v=>({...v,biz:b}))}>{b==='ALL'?'All':b}</button>)}
   <button type="button" className="pj-me" aria-pressed={view.onlyMe} onClick={()=>setView(v=>({...v,onlyMe:!v.onlyMe}))}>Only my moves</button>
  </div>
  <div className="pj-key"><span>Card color shows how close each project is to done:</span><span><i className="pj-k1"/>Early days</span><span><i className="pj-k2"/>Midway</span><span><i className="pj-k3"/>Nearly there</span></div>
  <div className="pj-groups">{PJ_STAGES.map(st=>{let items=list.filter(p=>inBiz(p)&&st.has.includes(pjStage(p)));if(view.onlyMe&&st.k!=='aside')items=items.filter(pjMine);items=[...items].sort(st.k==='aside'?byDate:order);
   return <details className="pj-group" key={st.k} open={!!st.open}><summary><span className="pj-gname">{st.n}</span><small>{items.length}</small><span className="pj-what">{st.w}</span></summary>
    <div className="pj-cards">{items.length?items.map((p,i)=><ProjectCard key={p.name+':'+i} p={p} sunday={sunday} stage={pjStage(p)}/>):<p className="pj-empty">Nothing here.</p>}</div></details>;})}</div>
  <p className="pj-note">Tap a group's name to open or fold it. From the Projects tab of your order sheet: change a row there and the board shows it the next time you open Projects.</p>
 </div>;
}
const ORDER_MAIN=['Red Wine','White Wine','Tomato Basil','Garlic Herb','Buttermilk Bacon','Lavender Rosemary','Cracked Pepper & Sage','Spicy Chocolate Mint','Chocolate Graham','Graham Crackers'];
const newOrderId=()=>'SB-'+new Date().toISOString().slice(0,10).replace(/-/g,'')+'-'+Math.random().toString(36).slice(2,8);
const priceText=p=>'$'+(Math.round(p*100)/100).toFixed(2);
const takenText=t=>{const m=String(t||'').match(/^(\d{4}-\d{2}-\d{2})[ T](\d{1,2}):(\d{2})/);if(!m)return t||'';const h=Number(m[2]);return shortDate(m[1]).replace(/, \d{4}$/,'')+', '+((h%12)||12)+':'+m[3]+(h<12?' AM':' PM');};
// Quick order (Dec 30, 2026): an order can start with no shop, and a Wholesale or Retail choice sets the prices
// (Wholesale counts bags by the case, Retail by the bag). An order saved with no shop waits in the Shop Book Orders
// tab marked "Needs shop" (helper version 22) and goes to SOS only once a shop is added.
const NOSHOP='__noshop__';
const RETAIL_PRICE={bag:7.00,s15:19.95}; // Kevin's retail list (Hjarni 70930, Nov 25); the helper uses the same numbers
let QUICK_START=false; // set by Today's Quick order button: Take an order opens with no shop
const needsShop=o=>o.status==='Needs shop'||(o.status==='Practice'&&!o.shop);
function BookStatus({o}){
 if(o.status==='Practice')return <span className="t-pill">Practice</span>;
 if(o.status==='In SOS')return <span className="t-pill t-ok">In SOS{o.sosNumber?' · '+o.sosNumber:''}</span>;
 if(o.status==='Problem')return <span className="t-pill to-bad">Problem</span>;
 if(o.status==='Sending')return <span className="t-pill">Sending</span>;
 if(o.status==='Cancelled')return <span className="t-pill">Removed</span>;
 return <span className="t-pill">Waiting to go to SOS</span>;
}
const NS_BLANK={name:'',contact:'',street:'',town:'',state:'NH',zip:'',email:'',phone:'',website:''};
const shopKey=s=>String(s||'').toLowerCase().replace(/&/g,' and ').replace(/[^a-z0-9]+/g,' ').trim();
const nsAddress=n=>[n.street,n.town,(n.state+' '+n.zip).trim()].filter(Boolean).join(', ');
function TakeOrderView(){
 const [shops,setShops]=useState(null),[shopErr,setShopErr]=useState(''),[find,setFind]=useState('');
 const [shop,setShop]=useState(null),[menu,setMenu]=useState(null),[menuErr,setMenuErr]=useState('');
 const [qty,setQty]=useState({}),[note,setNote]=useState(''),[more,setMore]=useState(false),[typed,setTyped]=useState({});
 const [saving,setSaving]=useState(false),[saveErr,setSaveErr]=useState(''),[saved,setSaved]=useState(null);
 const [book,setBook]=useState(null),[bookErr,setBookErr]=useState(''),[practice,setPractice]=useState(false);
 const [newForm,setNewForm]=useState(null),[formErr,setFormErr]=useState(null),[newShop,setNewShop]=useState(null);
 const [unit,setUnitState]=useState(()=>{try{return localStorage.getItem('sb-order-unit')==='bags'?'bags':'cases';}catch(e){return 'cases';}});
 const setUnit=u=>{setUnitState(u);try{localStorage.setItem('sb-order-unit',u);}catch(e){}};
 const orderId=useRef(newOrderId());
 const [kind,setKind]=useState('wholesale'),[addingTo,setAddingTo]=useState(null),[quickMsg,setQuickMsg]=useState(''),[busy,setBusy]=useState(false);
 const pickKind=k=>{setKind(k);setUnit(k==='retail'?'bags':'cases');};
 const quick=(book||[]).filter(needsShop);
 async function sendAction(body,okText){setBusy(true);setQuickMsg('');
  try{const r=await fetch('/api/takeorder',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}).then(r=>r.json());
   setQuickMsg(r.success?okText(r):(r.error||'That didn’t work. Nothing changed.'));}catch(e){setQuickMsg('The order sheet couldn’t be reached. Nothing changed.');}
  setBusy(false);loadBook();}
 const loadBook=useCallback(()=>{fetch('/api/takeorder?want=list').then(r=>r.json()).then(r=>{if(r.success){setPractice(!!r.practice);setBook((r.orders||[]).filter(o=>r.practice||o.status!=='Practice'));setBookErr('');}else setBookErr(r.notSetUp?'':'Saved orders couldn’t be read right now.');}).catch(()=>setBookErr('Saved orders couldn’t be read right now.'));},[]);
 useEffect(()=>{if(QUICK_START){QUICK_START=false;pick(NOSHOP);}},[]);
 useEffect(()=>{fetch('/api/takeorder?want=shops').then(r=>r.json()).then(r=>{if(r.success)setShops(r.shops||[]);else setShopErr(r.notSetUp?'Take an order isn’t set up yet.':'Your shops couldn’t be read right now. Try again in a minute.');}).catch(()=>setShopErr('Your shops couldn’t be read right now. Try again in a minute.'));loadBook();},[loadBook]);
 function pick(name,details){
  if(addingTo){const id=addingTo;setAddingTo(null);setNewForm(null);setFormErr(null);setFind('');window.scrollTo(0,0);
   sendAction({action:'addShop',id,shop:name,newShop:details||undefined},r=>r.status==='Practice'?'Added '+(r.shop||name)+' to the practice order. Practice orders never go to SOS.':'Added '+(r.shop||name)+'. The order now goes to SOS on its own, within a few minutes.');return;}
  setShop(name);setNewShop(details||null);setMenu(null);setMenuErr('');setQty({});setTyped({});setNote('');setMore(false);setSaveErr('');setSaved(null);setQuickMsg('');pickKind('wholesale');orderId.current=newOrderId();window.scrollTo(0,0);
  fetch('/api/takeorder?want=prices&shop='+encodeURIComponent(name===NOSHOP?'No shop yet':name)+(details||name===NOSHOP?'&new=1':'')).then(r=>r.json()).then(r=>{if(r.success)setMenu(r.items||[]);else setMenuErr(r.error||'Prices couldn’t be read right now.');}).catch(()=>setMenuErr('Prices couldn’t be read right now.'));}
 // An item with no price anywhere (price null) gets a price typed once here (Dec 24, 2026).
 const typedPrice=s=>{const n=Math.round(Number(typed[s.itemId])*100)/100;return n>0&&n<=500?n:null;};
 const basePrice=s=>kind==='retail'?(RETAIL_PRICE[s.size]??null):s.price;
 const priceOf=s=>basePrice(s)==null?typedPrice(s):basePrice(s);
 const noShop=shop===NOSHOP;
 const sizes=(menu||[]).flatMap(f=>f.sizes.map(s=>({...s,flavor:f.flavor})));
 const chosen=sizes.filter(s=>(qty[s.itemId]||0)>0);
 const needPrice=chosen.filter(s=>priceOf(s)==null);
 const total=Math.round(chosen.reduce((t,s)=>t+Math.round(qty[s.itemId]*(priceOf(s)||0)*100)/100,0)*100)/100;
 const bump=(s,d)=>setQty(q=>({...q,[s.itemId]:Math.max(0,(q[s.itemId]||0)+d)}));
 const type=(s,v)=>{const n=v===''?0:Math.floor(Number(v));if(Number.isFinite(n)&&n>=0&&n<=5000)setQty(q=>({...q,[s.itemId]:n}));};
 function startNew(){setNewForm({...NS_BLANK,name:find.trim().slice(0,80)});setFormErr(null);setSaved(null);window.scrollTo(0,0);}
 function formNext(){
  const f=Object.fromEntries(Object.entries(newForm).map(([k,v])=>[k,String(v).replace(/\s+/g,' ').trim()]));
  if(f.name.length<2)return setFormErr({text:'Type the shop’s name.'});
  const same=(shops||[]).find(x=>shopKey(x.name)===shopKey(f.name));
  if(same)return setFormErr({text:same.name+' is already in your list.',use:same.name});
  if(!f.street||!f.town||!f.state||!f.zip)return setFormErr({text:'Fill in the street, town, state and ZIP.'});
  if(f.email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email))return setFormErr({text:'That email address doesn’t look right.'});
  if(f.website&&!/^(https?:\/\/)?[^\s\/]+\.[^\s]+$/i.test(f.website))return setFormErr({text:'That website doesn’t look right.'});
  setNewForm(null);setFormErr(null);pick(f.name,f);
 }
 async function save(){
  if(!chosen.length||saving)return;
  if(needPrice.length){setSaveErr('Type a price for '+needPrice.map(s=>s.flavor===s.label?s.label:s.flavor+' '+s.label).join(', ')+'.');return;}
  setSaving(true);setSaveErr('');
  try{const r=await fetch('/api/takeorder',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:orderId.current,shop:noShop?'':shop,kind,note,newShop:newShop||undefined,lines:chosen.map(s=>basePrice(s)==null?{itemId:s.itemId,qty:qty[s.itemId],price:typedPrice(s)}:{itemId:s.itemId,qty:qty[s.itemId]})})}).then(r=>r.json());
   if(r.success){setSaved({shop:r.shop||shop,total:r.total??total,isNew:!!newShop,practice:r.status==='Practice',noShop});setShop(null);setNewShop(null);setFind('');setMenu(null);setQty({});setTyped({});setNote('');orderId.current=newOrderId();loadBook();window.scrollTo(0,0);}
   else setSaveErr(r.error||'The order wasn’t saved. Try again.');}
  catch(e){setSaveErr('The order wasn’t saved. Check the connection and try again.');}
  setSaving(false);
 }
 const removeQuick=id=>{if(window.confirm('Remove this order? It stays in the order sheet marked Cancelled, and never goes to SOS.'))sendAction({action:'cancel',id},()=>'Removed. It won’t go to SOS.');};
 const quickList=quick.length>0&&<section className="t-card" id="to-kept"><div className="t-head"><h3>Orders that need a shop</h3></div>
  <p className="t-muted to-hint">These wait here and don’t go to SOS until you add the shop.</p>
  {quick.map(o=><div className="t-order" key={o.id}><div className="t-order-top"><strong>No shop yet</strong><span className="t-pill to-bad">{o.status==='Practice'?'Practice · needs shop':'Needs shop'}</span></div>
   <div className="t-muted">{o.retail?'Retail':'Wholesale'} · {takenText(o.taken)} · {money(o.total)} · {o.lines.map(l=>l.qty+' '+l.label).join(' · ')}</div>
   {o.note&&<div className="t-muted">Note: {o.note}</div>}
   <div className="to-quick-btns"><button className="t-gold" disabled={busy} onClick={()=>{setAddingTo(o.id);setQuickMsg('');setShop(null);setFind('');window.scrollTo(0,0);}}>Add shop</button><button className="t-link" disabled={busy} onClick={()=>removeQuick(o.id)}>Remove</button></div></div>)}</section>;
 const bookList=<section className="t-card"><div className="t-head"><h3>Orders taken here</h3><button className="t-link" onClick={loadBook}>Refresh</button></div>
  {bookErr&&<p className="t-muted">{bookErr}</p>}{!book&&!bookErr&&<p className="t-muted">Loading…</p>}{book&&!book.filter(o=>!needsShop(o)&&o.status!=='Cancelled').length&&<p className="t-muted">No orders taken here yet.</p>}
  {book&&book.filter(o=>!needsShop(o)&&o.status!=='Cancelled').map(o=><div className="t-order" key={o.id}><div className="t-order-top"><strong>{o.shop}</strong><BookStatus o={o}/></div>
   <div className="t-muted">{o.newShop?'New shop · ':''}{takenText(o.taken)} · {money(o.sosTotal??o.total)} · {o.lines.map(l=>l.qty+' '+l.label).join(' · ')}</div>
   {o.status==='Problem'&&o.message&&<p className="to-msg">{o.message}</p>}</div>)}</section>;
 const testNote=practice&&<p className="to-test">Test copy: orders saved here are practice only. They never go to SOS.</p>;
 if(!shop&&newForm){
  const field=(k,label,props)=><label className="pl-label" key={k}>{label}<input className="to-field" value={newForm[k]} onChange={e=>setNewForm(f=>({...f,[k]:e.target.value}))} {...props}/></label>;
  return <div className="today"><button className="t-back" onClick={()=>{setNewForm(null);setFormErr(null);}}>‹ Back to your shops</button>
   <h2 className="t-hello">New shop</h2>{testNote}
   <section className="t-card to-form"><p className="t-muted to-hint">For a shop that isn’t in SOS yet. It’s added to SOS along with its first order.</p>
    {field('name','Shop name',{maxLength:80,autoComplete:'organization'})}
    {field('contact','Contact name (optional)',{maxLength:80,autoComplete:'name'})}
    {field('street','Street address',{maxLength:100,autoComplete:'street-address'})}
    <div className="to-row3">{field('town','Town',{maxLength:60,autoComplete:'address-level2'})}{field('state','State',{maxLength:30,autoComplete:'address-level1'})}{field('zip','ZIP',{maxLength:12,inputMode:'numeric',autoComplete:'postal-code'})}</div>
    {field('email','Email (optional)',{maxLength:100,type:'email',autoComplete:'email'})}
    {field('phone','Phone (optional)',{maxLength:30,type:'tel',autoComplete:'tel'})}
    {field('website','Website (optional)',{maxLength:150,type:'url',inputMode:'url',autoComplete:'url',placeholder:'example.com'})}
    {formErr&&<p className="to-msg" role="alert">{formErr.text}{formErr.use&&<> <button className="t-link" onClick={()=>{const u=formErr.use;setNewForm(null);setFormErr(null);pick(u);}}>Use {formErr.use}</button></>}</p>}
    <button className="t-gold to-next" onClick={formNext}>{addingTo?'Add this shop to the order':'Next: pick crackers'}</button></section></div>;
 }
 if(!shop){
  const q=find.trim().toLowerCase();
  const list=(shops||[]).filter(x=>!q||x.name.toLowerCase().includes(q)||(x.company||'').toLowerCase().includes(q)||(x.town||'').toLowerCase().includes(q));
  const adding=addingTo&&quick.find(o=>o.id===addingTo);
  return <div className="today"><h2 className="t-hello">{adding?'Which shop is this order for?':'Take an order'}</h2>
   {testNote}
   {adding&&<p className="pl-saved">{adding.lines.map(l=>l.qty+' '+l.label).join(' · ')} · {money(adding.total)}. Pick the shop below, or add a new one. <button className="t-link" onClick={()=>setAddingTo(null)}>Cancel</button></p>}
   {quickMsg&&<p className="pl-saved">{quickMsg}</p>}
   {saved&&saved.noShop&&<p className="pl-saved">Saved {saved.practice?'a practice order':'the order'} with no shop yet ({money(saved.total)}). It waits under Orders that need a shop and won’t go to SOS until you add the shop.</p>}
   {saved&&!saved.noShop&&<p className="pl-saved">{saved.practice?<>Saved a practice order for {saved.shop} ({money(saved.total)}). It won’t go to SOS.</>:<>Saved the order for {saved.shop} ({money(saved.total)}). {saved.isNew?saved.shop+' is added to SOS when the order is sent. ':''}Its status below changes to In SOS once it’s sent.</>}</p>}
   {shopErr?<section className="t-card"><p className="t-muted">{shopErr}</p></section>:!shops?<section className="t-card"><p className="t-muted">Loading your shops…</p></section>:<>
   <input className="t-search" type="search" placeholder="Which shop? Type a name or town" value={find} onChange={e=>setFind(e.target.value)} aria-label="Find a shop or town"/>
   <div className="to-start">{!adding&&<button className="t-gold to-newbtn" onClick={()=>pick(NOSHOP)}>Quick order</button>}<button className="t-gold to-newbtn" onClick={startNew}>+ New shop</button>{!adding&&(()=>{const n=quick.length;return <button className="t-gold to-newbtn" disabled={!n} onClick={()=>{const el=document.getElementById('to-kept');if(el)el.scrollIntoView({behavior:'smooth',block:'start'});}}>{n?n+(n===1?' order needs':' orders need')+' a shop':'No orders need a shop'}</button>;})()}</div>
   <section className="t-card">{!list.length&&<p className="t-muted">No shops match that. <button className="t-link" onClick={startNew}>Add “{find.trim()}” as a new shop</button></p>}{list.slice(0,q?60:25).map(x=><button className="t-shop" key={x.name} onClick={()=>pick(x.name)}><span className="t-shop-name"><strong>{x.name}</strong>{(x.town||x.state||x.company)&&<small>{[x.company,[x.town,x.state].filter(Boolean).join(', ')].filter(Boolean).join(' · ')}</small>}</span><span className="t-side">Last order<br/>{shortDate(x.last)}</span></button>)}
   {!q&&list.length>25&&<p className="t-muted">Type to find the other {list.length-25} shops.</p>}</section></>}
   {!adding&&quickList}{!adding&&bookList}</div>;
 }
 const rows=f=><div className="to-flavor" key={f.flavor}><strong className="to-name">{f.flavor}</strong><div className="to-sizes">{f.sizes.map(s=>{const n=qty[s.itemId]||0,bag=s.size==='bag',step=bag&&unit==='cases'?CASE:1;return <div className={'to-size'+(n?' to-on':'')} key={s.itemId}>
  <span className="to-size-top">{bag?'Bags':s.label}<small>{basePrice(s)==null?(kind==='retail'?'No retail price yet':'No price yet'):priceText(basePrice(s))+(bag?' a bag':' each')}</small></span>
  {basePrice(s)==null&&<label className="to-typed">Price each $<input inputMode="decimal" value={typed[s.itemId]||''} placeholder="0.00" onChange={e=>{const v=e.target.value.replace(/[^0-9.]/g,'').slice(0,7);setTyped(t=>({...t,[s.itemId]:v}));}} aria-label={'Price each for '+f.flavor+' '+s.label}/></label>}
  <span className="to-step"><button type="button" onClick={()=>bump(s,-step)} aria-label={'Fewer '+f.flavor+' '+s.label} disabled={!n}>−</button>
  <input inputMode="numeric" pattern="[0-9]*" value={n||''} placeholder="0" onChange={e=>type(s,e.target.value.replace(/[^0-9]/g,''))} aria-label={f.flavor+' '+s.label+' quantity'}/>
  <button type="button" onClick={()=>bump(s,step)} aria-label={'More '+f.flavor+' '+s.label}>+</button></span>
  {bag&&n>0&&<small className="to-case">{bagsText(n)}</small>}</div>;})}</div></div>;
 const main=(menu||[]).filter(f=>ORDER_MAIN.includes(f.flavor)),others=(menu||[]).filter(f=>!ORDER_MAIN.includes(f.flavor));
 const otherOn=others.some(f=>f.sizes.some(s=>(qty[s.itemId]||0)>0));
 return <div className="today to-page">
  <button className="t-back" onClick={()=>{if(!chosen.length||window.confirm('Leave this order without saving it?')){setShop(null);setNewShop(null);}}}>{noShop?'‹ Back':'‹ Pick another shop'}</button>
  <h2 className="t-hello">{noShop?'No shop yet':shop}</h2>{noShop&&<p className="to-sub">Add the crackers now. You can add the shop after you save.</p>}{newShop&&<p className="to-sub">New shop · {nsAddress(newShop)}</p>}{testNote}
  {menuErr&&<section className="t-card"><p className="t-muted">{menuErr}</p></section>}
  {!menu&&!menuErr&&<section className="t-card"><p className="t-muted">Loading prices…</p></section>}
  {menu&&<>
   {<ViewSwitch label="Prices" value={kind} onPick={pickKind} options={[['wholesale','Wholesale'],['retail','Retail']]}/>}
   <ViewSwitch label="Count bags by" value={unit} onPick={setUnit} options={[['cases','Cases of 6'],['bags','Single bags']]}/>
   <section className="t-card"><p className="t-muted to-hint">{unit==='cases'?'Bags go up a case (6) at a time.':'Bags go up one at a time.'} The box always shows bags. Tap the number to type any amount.</p>{main.map(rows)}
    {others.length>0&&(more||otherOn?others.map(rows):<button className="t-link" onClick={()=>setMore(true)}>More flavors ({others.length})</button>)}</section>
   <section className="t-card"><label className="pl-label">Note for this order (optional)<textarea className="to-note" rows="2" maxLength="300" value={note} onChange={e=>setNote(e.target.value)} placeholder="Delivery day, who to ask for…"/></label>
    <p className="t-muted to-hint">{kind==='retail'?'Retail prices: $7.00 a bag and $19.95 for 15 oz. Other sizes have no retail price yet, so you type it.':noShop?'No shop yet, so prices are your wholesale list.':newShop?'This is a new shop, so prices are your wholesale list. It’s added to SOS along with this order.':'Prices are what this shop paid in SOS last time, or your wholesale list if they haven’t bought that size before. For items like S’mores or shortbread it’s what another shop paid last; if no shop has bought it yet, you type the price once.'}</p></section>
   <div className="to-bar">{saveErr&&<p className="pl-note pl-note-dark" role="alert">{saveErr}</p>}
    <div className="to-bar-row"><span><strong>{chosen.length?money(total):'Nothing added yet'}</strong>{chosen.length>0&&<small>{chosen.reduce((t,s)=>t+qty[s.itemId],0)} items</small>}</span>
    <button className="t-gold" disabled={!chosen.length||saving} onClick={save}>{saving?'Saving…':noShop?'Save, add shop later':'Save order'}</button></div></div>
  </>}
 </div>;
}
const nyKey=d=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).format(d);
const keyDate=k=>{const [y,m,d]=k.split('-').map(Number);return new Date(Date.UTC(y,m-1,d,12));};
const addDays=(k,n)=>new Date(keyDate(k).getTime()+n*864e5).toISOString().slice(0,10);
const weekStart=k=>addDays(k,-keyDate(k).getUTCDay());
const fmtKey=(k,o)=>keyDate(k).toLocaleDateString('en-US',{timeZone:'UTC',...o});
function nightKind(n){const t=(n.title||'').trim();if(/^no[\s-]*bake\b/i.test(t))return {kind:'nobake',flavor:null};const m=t.match(/^bake\b\s*[—–:\-]*\s*(.*)$/i);const f=m?m[1].trim():t;return f?{kind:'planned',flavor:f}:{kind:'open',flavor:null};}
function planRange(view,anchor){
 if(view==='day')return {from:anchor,to:anchor,days:[anchor]};
 if(view==='week'){const from=weekStart(anchor);return {from,to:addDays(from,6),days:[0,1,2,3,4,5,6].map(i=>addDays(from,i))};}
 const first=anchor.slice(0,8)+'01';const from=weekStart(first);const d=keyDate(first);const last=new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+1,0,12)).toISOString().slice(0,10);const to=addDays(weekStart(last),6);const days=[];for(let k=from;k<=to;k=addDays(k,1))days.push(k);return {from,to,days};
}
// Planning flavor picker: the fixed list plus every SOS product group it doesn't have yet (S'Mores, a new
// flavor), read once from SOS through the helper (Dec 24, 2026). If that can't be read, the fixed list is used.
let extraPlanFlavors=null;
function usePlanFlavors(){
 const [extra,setExtra]=useState(extraPlanFlavors||[]);
 useEffect(()=>{if(extraPlanFlavors)return;fetch('/api/planner?want=products').then(r=>r.json()).then(r=>{if(!r.success)return;
  const have=PLAN_FLAVORS.map(flavorKey);
  extraPlanFlavors=(r.groups||[]).filter(g=>!g.known).map(g=>g.name).filter(n=>{const k=flavorKey(n);return k&&!have.some(h=>h.includes(k)||k.includes(h));});
  setExtra(extraPlanFlavors);}).catch(()=>{});},[]);
 return [...PLAN_FLAVORS,...extra];
}
function NightEditor({night,live,onClose,onSaved,preset,size,onSize}){
 const info=nightKind(night);const parts=(info.flavor||preset||'').split(' and ');
 const planFlavors=usePlanFlavors();
 const [one,setOne]=useState(planFlavors.includes(parts[0])?parts[0]:''),[two,setTwo]=useState(planFlavors.includes(parts[1])?parts[1]:''),[busy,setBusy]=useState(false),[msg,setMsg]=useState('');
 useEffect(()=>{if(!one&&parts[0]&&planFlavors.includes(parts[0]))setOne(parts[0]);if(!two&&parts[1]&&planFlavors.includes(parts[1]))setTwo(parts[1]);},[planFlavors.length]);
 const save=async title=>{setBusy(true);setMsg('');try{const r=await fetch('/api/planner',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:night.id,title})}).then(r=>r.json());if(r.success){onSaved(night.id,r.night?.title||title);}else setMsg(r.notSetUp?'Saving isn’t switched on yet.':(r.error||'That didn’t save. Nothing was changed.'));}catch(e){setMsg('That didn’t save. Nothing was changed.');}setBusy(false);};
 const canSave=live&&night.id;
 const picked=[one,two].filter(Boolean);
 return <div className="pl-sheet" role="dialog" aria-modal="true" aria-label="Plan this night" onClick={e=>{if(e.target===e.currentTarget)onClose();}}><div className="pl-sheet-box">
 <div className="t-head"><h3>{fmtKey(night.date,{weekday:'long',month:'short',day:'numeric'})}</h3><button className="pl-x" onClick={onClose} aria-label="Close">✕</button></div>
 <p className="t-muted">{night.start?night.start+(night.end?' – '+night.end:''):''} · Now: <strong>{info.kind==='nobake'?'No bake':info.kind==='planned'?info.flavor:'Open, no flavor yet'}</strong></p>
 {!canSave&&<p className="pl-note">Saving switches on after the one-time setup. Until then this is view only.</p>}
 {canSave&&info.kind!=='nobake'&&<>
 <label className="pl-label">Flavor<select value={one} onChange={e=>setOne(e.target.value)}><option value="">Pick a flavor</option>{planFlavors.map(f=><option key={f}>{f}</option>)}</select></label>
 <label className="pl-label">Second flavor (optional)<select value={two} onChange={e=>setTwo(e.target.value)}><option value="">None</option>{planFlavors.filter(f=>f!==one).map(f=><option key={f}>{f}</option>)}</select></label>
 <div className="pl-actions"><button className="t-gold" disabled={busy||!one} onClick={()=>save('Bake: '+picked.join(' and '))}>{busy?'Saving…':'Save to Bake Days'}</button>
 {info.kind==='planned'&&<button className="pl-plain" disabled={busy} onClick={()=>save('Bake')}>Clear flavor</button>}
 <button className="pl-plain" disabled={busy} onClick={()=>save('No bake')}>Mark No bake</button></div>
 {info.kind==='planned'&&onSize&&<><div className="pl-label">Batch size for this bake</div>
 <div className="pl-size" role="group" aria-label="Batch size">{BATCH_CHOICES.map(n=><button key={n} className={size===n?'on':''} aria-pressed={size===n} disabled={busy} onClick={async()=>{setBusy(true);setMsg('');const r=await saveNightSize(night.id,n);setBusy(false);if(r.ok)onSize(night.id,n,r.shared);else setMsg(r.error);}}>{n}</button>)}</div>
 <p className="t-muted">Tap a size to save it straight away. You can change it any time, before or after baking.</p></>}</>}
 {canSave&&info.kind==='nobake'&&<div className="pl-actions"><button className="t-gold" disabled={busy} onClick={()=>save('Bake')}>{busy?'Saving…':'Reopen this night'}</button></div>}
 {msg&&<p role="alert" className="pl-note">{msg}</p>}
 </div></div>;
}
// Step 2: grey suggested bakes. Open nights from today on (not on a market or event day) get the cracker
// flavors with the most still to bake in What needs baking, one batch a night. Within each Sun–Sat week
// they follow Kevin's flavor order (his words, Dec 3): red wine first if it's needed, then white wine or
// lavender, then the other flavors, then chocolates, Fire and Ranch; buttermilk bacon, garlic herb and dill always last,
// because strong flavors stay on the silpats. Bakes already planned count against what is still needed
// and against the order. Nothing is saved until Accept.
const SKIP_KEY='jc-skipped-suggestions-v1';
const readSkips=()=>{try{const v=JSON.parse(localStorage.getItem(SKIP_KEY)||'[]');return Array.isArray(v)?v:[];}catch(e){return [];}};
// Batch size per night (32, 40 or 50), kept on this device only. Bake Days holds just the flavor.
const BATCH_CHOICES=[32,40,50],USUAL_BATCH=40,SIZE_KEY='jc-night-batch-sizes-v1';
const readSizes=()=>{try{const v=JSON.parse(localStorage.getItem(SIZE_KEY)||'{}');return v&&typeof v==='object'&&!Array.isArray(v)?v:{};}catch(e){return {};}};
// Dec 16: a bake night's batch size is saved with that night on Bake Days ("Batch size: 50" in the event's
// notes, by helper version 13), so every device agrees and it can change any time. Until that helper
// version is installed, the size is kept on this device, as before.
const saveDeviceSize=(id,size)=>{const s=readSizes();if(size)s[id]=size;else delete s[id];try{localStorage.setItem(SIZE_KEY,JSON.stringify(s));}catch(e){}};
async function saveNightSize(id,size){
 try{const r=await fetch('/api/planner',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({setSize:id,size})}).then(r=>r.json());
  if(r.success){saveDeviceSize(id,0);return {ok:true,shared:true};}
  if(r.notReady){saveDeviceSize(id,size);return {ok:true,shared:false};}
  return {ok:false,error:r.error||'That batch size didn’t save. Nothing was changed.'};
 }catch(e){return {ok:false,error:'That batch size didn’t save. Try again in a minute.'};}
}
const nightSize=(n,device)=>(n&&BATCH_CHOICES.includes(Number(n.size))?Number(n.size):null)||(n&&(device||{})[n.id])||null;
function SizeSheet({night,flavor,current,onClose,onSaved}){
 const [busy,setBusy]=useState(false),[msg,setMsg]=useState('');
 const pick=async size=>{setBusy(true);setMsg('');const r=await saveNightSize(night.id,size);setBusy(false);if(r.ok)onSaved(size,r.shared);else setMsg(r.error);};
 return <div className="pl-sheet" role="dialog" aria-modal="true" aria-label="Batch size for this bake" onClick={e=>{if(e.target===e.currentTarget)onClose();}}><div className="pl-sheet-box">
 <div className="t-head"><h3>{flavor}</h3><button className="pl-x" onClick={onClose} aria-label="Close">✕</button></div>
 <p className="t-muted">{fmtKey(night.date,{weekday:'long',month:'short',day:'numeric'})}. Pick the batch size for this bake. You can change it any time, before or after baking.</p>
 <div className="pl-size" role="group" aria-label="Batch size">{BATCH_CHOICES.map(n=><button key={n} className={current===n?'on':''} aria-pressed={current===n} disabled={busy} onClick={()=>pick(n)}>{n}</button>)}</div>
 {busy&&<p className="t-muted" role="status">Saving…</p>}{msg&&<p role="alert" className="pl-note">{msg}</p>}
 </div></div>;
}
function flavorStep(f){const t=(f||'').toLowerCase();
 if(/bacon|garlic|dill/.test(t))return 4;
 if(/chocolate/.test(t)||t==='fire'||t==='ranch')return 3; // Fire and Ranch go later too (his Dec 3 answer)
 if(t==='red wine')return 0;
 if(t==='white wine'||/lavender/.test(t))return 1;
 return 2;}
const STEP_WHY=['Red wine goes first in the week.','White wine and lavender come early in the week.','','Chocolates, Fire and Ranch come later in the week.','Buttermilk bacon, garlic herb and dill always go last in the week.'];
function suggestBakes(nights,events,plan,todayKey,skips,sizes){
 const need={},sizeOf=id=>(sizes&&sizes[id])||USUAL_BATCH;
 (plan||[]).forEach(r=>{if(SHORTBREAD.includes(r.flavor)||typeof r.needed!=='number')return;need[r.flavor]=r.needed;});
 const all=[...nights].sort((a,b)=>a.date<b.date?-1:a.date>b.date?1:0);
 all.forEach(n=>{if(n.date<todayKey)return;const k=nightKind(n);if(k.kind!=='planned')return;const parts=k.flavor.split(' and ');parts.forEach(f=>{if(f in need)need[f]-=sizeOf(n.id)/parts.length;});});
 const busyDays=new Set();(events||[]).forEach(e=>{for(let d=e.date;d<=(e.lastDate||e.date);d=addDays(d,1))busyDays.add(d);});
 const isOpen=n=>n.date>=todayKey&&nightKind(n).kind==='open'&&!busyDays.has(n.date)&&!skips.includes(n.id);
 const stepsOf=n=>{const k=nightKind(n);return k.kind==='planned'?k.flavor.split(' and ').map(flavorStep):[];};
 const weeks={};all.forEach(n=>{const w=weekStart(n.date);(weeks[w]=weeks[w]||[]).push(n);});
 const out={};
 Object.keys(weeks).sort().forEach(w=>{const list=weeks[w];
  // Which flavors this week: most still to bake first, one batch per open night.
  const picks=[];list.filter(isOpen).forEach(()=>{const best=Object.keys(need).filter(f=>need[f]>0).sort((a,b)=>need[b]-need[a])[0];if(!best)return;picks.push({flavor:best,stillToBake:Math.round(need[best])});need[best]-=USUAL_BATCH;});
  // Which night each goes on: earliest step first, after the bakes already planned earlier in the week
  // and before the ones planned later. If nothing fits, it still goes in, marked as out of order.
  let floor=0;
  list.forEach((n,i)=>{const st=stepsOf(n);if(st.length){floor=Math.max(floor,...st);return;}
   if(!isOpen(n)||!picks.length)return;
   const later=list.slice(i+1).flatMap(stepsOf),ceil=later.length?Math.min(...later):4;
   let pick=-1;picks.forEach((p,j)=>{const s=flavorStep(p.flavor);if(s>=floor&&s<=ceil&&(pick<0||s<flavorStep(picks[pick].flavor)))pick=j;});
   let p=pick>=0?picks.splice(pick,1)[0]:null;
   // None of this week's picks fits here: use another flavor that still needs baking and fits, if any.
   if(!p){const alt=Object.keys(need).filter(f=>need[f]>0&&flavorStep(f)>=floor&&flavorStep(f)<=ceil).sort((a,b)=>need[b]-need[a])[0];if(alt){p={flavor:alt,stillToBake:Math.round(need[alt])};need[alt]-=USUAL_BATCH;}}
   const fits=!!p;if(!p){picks.forEach((q,j)=>{if(pick<0||flavorStep(q.flavor)<flavorStep(picks[pick].flavor))pick=j;});p=picks.splice(pick,1)[0];}
   const s=flavorStep(p.flavor);
   out[n.id]={...p,batch:USUAL_BATCH,why:fits?STEP_WHY[s]:'',offOrder:!fits};floor=Math.max(floor,s);});
  picks.forEach(q=>{need[q.flavor]+=USUAL_BATCH;}); // picks not used this week stay needed for later weeks
 });
 return out;
}
function SuggestionSheet({night,s,busy,onAccept,onChange,onSkip,onClose}){
 const [size,setSize]=useState(s.batch);
 return <div className="pl-sheet" role="dialog" aria-modal="true" aria-label="Suggested bake" onClick={e=>{if(e.target===e.currentTarget)onClose();}}><div className="pl-sheet-box">
 <div className="t-head"><h3>{fmtKey(night.date,{weekday:'long',month:'short',day:'numeric'})}</h3><button className="pl-x" onClick={onClose} aria-label="Close">✕</button></div>
 <p className="t-muted">Suggested: <strong>{s.flavor}</strong>. About {s.stillToBake} bags of {s.flavor} are still to bake for orders, from What needs baking.</p>
 {s.why&&<p className="t-muted">{s.why}</p>}
 {s.offOrder&&<p className="pl-note">This doesn’t fit your usual flavor order with the bakes already planned this week.</p>}
 <div className="pl-label">Batch size</div>
 <div className="pl-size" role="group" aria-label="Batch size">{BATCH_CHOICES.map(n=><button key={n} className={size===n?'on':''} aria-pressed={size===n} disabled={busy} onClick={()=>setSize(n)}>{n}</button>)}</div>
 <div className="pl-actions"><button className="t-gold" disabled={busy} onClick={()=>onAccept(size)}>{busy?'Saving…':'Accept'}</button><button className="pl-plain" disabled={busy} onClick={onChange}>Change</button><button className="pl-plain" disabled={busy} onClick={onSkip}>Skip</button></div>
 <p className="t-muted">Accept saves the flavor and the batch size with this night on Bake Days. Skip leaves this night open with no suggestion.</p>
 </div></div>;
}
// Press and hold (or drag with a mouse) to pick something up on the Planning calendar.
// A short tap still opens it. api.current.start/move/end get the item and finger position.
function useHoldDrag(ref,enabled,payload,dragApi){
 const st=useRef({}),api=useRef(dragApi),pay=useRef(payload);api.current=dragApi;pay.current=payload;
 useEffect(()=>{const el=ref.current;if(!el||!enabled)return;const s=st.current;
 const begin=(x,y)=>{s.dragging=true;api.current.start(pay.current,x,y);};
 const finish=(x,y)=>{s.dragging=false;s.endedAt=Date.now();api.current.end(x,y);};
 const tStart=e=>{const t=e.touches[0];s.sx=t.clientX;s.sy=t.clientY;s.dragging=false;clearTimeout(s.timer);s.timer=setTimeout(()=>{begin(s.sx,s.sy);try{navigator.vibrate&&navigator.vibrate(10);}catch(e){}},300);};
 const tMove=e=>{const t=e.touches[0];if(s.dragging){e.preventDefault();api.current.move(t.clientX,t.clientY);}else if(Math.abs(t.clientX-s.sx)>10||Math.abs(t.clientY-s.sy)>10)clearTimeout(s.timer);};
 const tEnd=e=>{clearTimeout(s.timer);if(s.dragging){e.preventDefault();const t=e.changedTouches[0];finish(t.clientX,t.clientY);}};
 const tCancel=()=>{clearTimeout(s.timer);if(s.dragging)finish(null,null);};
 const mMove=e=>{if(!s.down)return;if(!s.dragging&&(Math.abs(e.clientX-s.sx)>5||Math.abs(e.clientY-s.sy)>5))begin(e.clientX,e.clientY);if(s.dragging)api.current.move(e.clientX,e.clientY);};
 const mUp=e=>{s.down=false;window.removeEventListener('mousemove',mMove);window.removeEventListener('mouseup',mUp);if(s.dragging)finish(e.clientX,e.clientY);};
 const mDown=e=>{if(e.button!==0)return;s.down=true;s.sx=e.clientX;s.sy=e.clientY;s.dragging=false;window.addEventListener('mousemove',mMove);window.addEventListener('mouseup',mUp);};
 el.addEventListener('touchstart',tStart,{passive:true});el.addEventListener('touchmove',tMove,{passive:false});el.addEventListener('touchend',tEnd,{passive:false});el.addEventListener('touchcancel',tCancel);el.addEventListener('mousedown',mDown);
 return()=>{clearTimeout(s.timer);el.removeEventListener('touchstart',tStart);el.removeEventListener('touchmove',tMove);el.removeEventListener('touchend',tEnd);el.removeEventListener('touchcancel',tCancel);el.removeEventListener('mousedown',mDown);window.removeEventListener('mousemove',mMove);window.removeEventListener('mouseup',mUp);};
 },[ref,enabled]);
 return ()=>Date.now()-(st.current.endedAt||0)<600;
}
// A bake night on the Planning calendar. A planned (green) bake can be picked up and slid onto an open night.
function NightChip({n,kd,view,canDrag,onTap,dragApi,suggestion,size,dropId,over,lifted}){
 const ref=useRef(null);const justDragged=useHoldDrag(ref,canDrag,{type:'night',item:n},dragApi);
 return <button ref={ref} data-drop-id={dropId||undefined} onContextMenu={e=>{if(canDrag)e.preventDefault();}} className={'pl-night pl-'+kd.kind+(canDrag?' pl-drag':'')+(suggestion?' pl-suggest':'')+(dropId?' pl-chip-target':'')+(over?' pl-chip-over':'')+(lifted?' pl-lifted':'')} onClick={()=>{if(justDragged())return;onTap(n);}}>{suggestion&&<em>Suggested</em>}<span>{kd.kind==='nobake'?'No bake':kd.kind==='planned'?kd.flavor:suggestion?suggestion.flavor:'Open night'}</span>{view!=='month'&&n.start&&<small>{n.start}</small>}{kd.kind==='planned'&&size&&<small>{view==='month'?size:'Batch of '+size}</small>}</button>;
}
// A market or event. It can be picked up and slid onto any other day; it keeps its time of day.
function EventChip({e,day,view,canDrag,dragApi}){
 const ref=useRef(null);useHoldDrag(ref,canDrag,{type:'event',item:e,from:day},dragApi);
 return <div ref={ref} onContextMenu={ev=>{if(canDrag)ev.preventDefault();}} className={'pl-event'+(canDrag?' pl-drag':'')} title={e.title}><span>{e.title}</span>{view!=='month'&&e.start&&<small>{e.start}–{e.end}</small>}</div>;
}
function PlanningView({workspace,heading='Planning'}){
 const todayKey=nyKey(new Date());
 const [view,setView]=useState('week'),[showHidden,setShowHidden]=useState(false),[anchor,setAnchor]=useState(todayKey),[data,setData]=useState(null),[state,setState]=useState('loading'),[open,setOpen]=useState(null),[saved,setSaved]=useState(''),[drag,setDrag]=useState(null),[busy,setBusy]=useState(false),[undo,setUndo]=useState(null),[skips,setSkips]=useState(readSkips),[offer,setOffer]=useState(null),[preset,setPreset]=useState(''),[sizes,setSizes]=useState(readSizes);
 const dataRef=useRef(null),dragRef=useRef(null),scrollRef=useRef({});dataRef.current=data;
 useEffect(()=>()=>clearInterval(scrollRef.current.t),[]);
 const range=planRange(view,anchor);
 // Day view still reads the whole Sun–Sat week, so suggestions follow the week's flavor order.
 // A later week or month also reads back to the start of this week, so bakes already planned in
 // between count against what is still needed (up to the 62-day limit the calendar reader allows).
 const viewFrom=view==='day'?weekStart(anchor):range.from,fetchTo=view==='day'?addDays(weekStart(anchor),6):range.to;
 const thisWeek=weekStart(todayKey),reach=Math.round((keyDate(fetchTo)-keyDate(thisWeek))/864e5);
 const fetchFrom=viewFrom>thisWeek&&reach<=62?thisWeek:viewFrom;
 const load=useCallback(()=>{setState('loading');fetch(`/api/planner?from=${fetchFrom}&to=${fetchTo}`).then(r=>r.json()).then(r=>{if(r.success){setData(r);setState('ok');}else setState(r.notSetUp?'notset':'error');}).catch(()=>setState('error'));},[fetchFrom,fetchTo]);
 useEffect(()=>{load();},[load]);
 const step=dir=>setAnchor(a=>view==='day'?addDays(a,dir):view==='week'?addDays(a,7*dir):(()=>{const d=keyDate(a.slice(0,8)+'01');return new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth()+dir,1,12)).toISOString().slice(0,10);})());
 const label=view==='day'?fmtKey(anchor,{weekday:'long',month:'long',day:'numeric'}):view==='week'?fmtKey(range.from,{month:'short',day:'numeric'})+' – '+fmtKey(range.to,{month:'short',day:'numeric',year:'numeric'}):fmtKey(anchor.slice(0,8)+'01',{month:'long',year:'numeric'});
 const nights=data?.nights||[],events=data?.events||[];
 const hiddenCount=nights.filter(n=>range.days.includes(n.date)&&nightKind(n).kind==='nobake').length;
 const saveSizes=next=>{setSizes(next);try{localStorage.setItem(SIZE_KEY,JSON.stringify(next));}catch(e){}};
 const onDay=k=>({nights:nights.filter(n=>n.date===k&&(showHidden||nightKind(n).kind!=='nobake')),events:events.filter(e=>e.date<=k&&(e.lastDate||e.date)>=k)});
 const sizeMap={};nights.forEach(n=>{const z=nightSize(n,sizes);if(z)sizeMap[n.id]=z;});
 const onSaved=(id,title)=>{const cleared=title==='Bake'||title==='No bake';const old=nights.find(x=>x.id===id);if(cleared&&sizes[id]){const next={...sizes};delete next[id];saveSizes(next);}if(cleared&&old&&old.size)saveNightSize(id,0);setData(d=>({...d,nights:d.nights.map(n=>n.id===id?{...n,title,size:cleared?null:n.size}:n)}));const n=old;const when=n?fmtKey(n.date,{weekday:'short',month:'short',day:'numeric'}):'That night';setSaved(title==='No bake'?`${when} is off the plan and hidden. Show hidden nights brings it back.`:`Saved: ${when} is now “${title}”.`);setOpen(null);};
 const dayName=n=>fmtKey(n.date,{weekday:'short',month:'short',day:'numeric'});
 const keyName=k=>fmtKey(k,{weekday:'short',month:'short',day:'numeric'});
 const onSize=(id,size,shared)=>{if(shared)setData(d=>({...d,nights:d.nights.map(x=>x.id===id?{...x,size}:x)}));setSizes(readSizes());const n=nights.find(x=>x.id===id);setUndo(null);setSaved(`${n?(nightKind(n).flavor||'That bake')+' on '+dayName(n):'That bake'} is now a batch of ${size}.`+(shared?'':' Saved on this phone or iPad only for now; it shows on every device once the helper update is installed.'));setOpen(null);};
 const saveTitle=async(id,title)=>{try{const r=await fetch('/api/planner',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id,title})}).then(r=>r.json());if(r.success){setData(d=>({...d,nights:d.nights.map(x=>x.id===id?{...x,title}:x)}));return true;}}catch(e){}return false;};
 // Moving bakes (Kevin, Dec 16: "I want to be able to move things around. And I also want to be able to have
 // more than one bake in a day."). A bake dropped on another bake swaps the two. Dropped on a day with an
 // open night, it takes that night and its old night opens up. Dropped on any other day, the bake itself
 // moves there, keeping its time, even if that day already has a bake (helper version 13).
 // A night's batch size moves with its bake.
 const canon=n=>{const k=nightKind(n);return k.kind==='nobake'?'No bake':k.kind==='planned'?'Bake: '+k.flavor:'Bake';};
 const swapDevice=(a,b)=>{const kept=readSizes(),sa=kept[a],sb=kept[b];if(sb)kept[a]=sb;else delete kept[a];if(sa)kept[b]=sa;else delete kept[b];saveSizes(kept);};
 const swapNights=async(aId,bId)=>{const list=dataRef.current?.nights||[];const a=list.find(x=>x.id===aId),b=list.find(x=>x.id===bId);if(!a||!b)return {ok:false};
  let r=null;try{r=await fetch('/api/planner',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({swap:[aId,bId]})}).then(x=>x.json());}catch(e){return {ok:false};}
  if(r&&r.success){setData(d=>({...d,nights:d.nights.map(x=>x.id===aId?{...x,title:b.title,size:b.size||null}:x.id===bId?{...x,title:a.title,size:a.size||null}:x)}));swapDevice(aId,bId);return {ok:true};}
  if(!r||!r.notReady)return {ok:false,error:r&&r.error};
  // The helper before version 13 can only rename nights: change the two names one at a time.
  if(!await saveTitle(bId,canon(a)))return {ok:false};
  if(!await saveTitle(aId,canon(b)))return {ok:false,partial:true};
  swapDevice(aId,bId);return {ok:true};};
 const dropNight=async(aId,target)=>{const list=dataRef.current?.nights||[];const a=list.find(x=>x.id===aId);if(!a||nightKind(a).kind!=='planned')return;
  let bId=target.night||null;
  if(!bId){const open=list.find(x=>x.date===target.day&&x.id!==aId&&nightKind(x).kind==='open');if(open)bId=open.id;else{if(target.day!==a.date)moveNightBy(aId,Math.round((keyDate(target.day)-keyDate(a.date))/864e5));return;}}
  const b=list.find(x=>x.id===bId);if(!b||bId===aId)return;
  const flavor=nightKind(a).flavor,other=nightKind(b);
  setBusy(true);setSaved('');setUndo(null);const r=await swapNights(aId,bId);setBusy(false);
  if(!r.ok){setSaved(r.partial?`${flavor} is now on both ${dayName(b)} and ${dayName(a)}. Tap ${dayName(a)} to change it back.`:(r.error||'That move didn’t save. Nothing was changed.'));return;}
  setSaved(other.kind==='planned'?`Swapped: ${flavor} is now on ${dayName(b)}, and ${other.flavor} is on ${dayName(a)}.`:`Moved ${flavor} from ${dayName(a)} to ${dayName(b)}.`);setUndo({swap:[aId,bId]});};
 const moveNightBy=async(id,days,isUndo)=>{const a=(dataRef.current?.nights||[]).find(x=>x.id===id);if(!a||!days)return;const flavor=nightKind(a).flavor||'The bake',to=addDays(a.date,days);
  setBusy(true);setSaved('');setUndo(null);let r=null;try{r=await fetch('/api/planner',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({moveNight:id,days})}).then(x=>x.json());}catch(e){}
  setBusy(false);
  if(r&&r.success){setData(d=>({...d,nights:d.nights.map(x=>x.id===id?{...x,date:to,lastDate:to}:x)}));load();setSaved(isUndo?'Put back the way it was.':`Moved ${flavor} from ${dayName(a)} to ${keyName(to)}.`);if(!isUndo)setUndo({moveNight:id,days:-days});return;}
  if(r&&r.notReady){setSaved(`${keyName(to)} has no open bake night. Moving a bake to a day like that needs the small helper update, which isn’t installed yet. For now, drop it on an open night, or on another bake to swap the two. Nothing was changed.`);return;}
  setSaved((r&&r.error)||'That move didn’t save. Nothing was changed.');};
 const undoIt=async()=>{const u=undo;if(!u)return;setUndo(null);if(u.event)return moveEvent(u.event,u.from,u.to);if(u.moveNight)return moveNightBy(u.moveNight,u.days,true);
  if(u.swap){setBusy(true);setSaved('');const r=await swapNights(u.swap[0],u.swap[1]);setBusy(false);setSaved(r.ok?'Put back the way it was.':'That didn’t undo. Check those two nights.');}};
 const dropAt=(x,y,type)=>{if(x===null)return null;const el=document.elementFromPoint(x,y);if(!el)return null;
  if(type==='night'){const chip=el.closest('[data-drop-id]');if(chip)return {night:chip.getAttribute('data-drop-id')};}
  const day=el.closest('[data-drop-day]');return day?{day:day.getAttribute('data-drop-day')}:null;};
 const overKey=t=>t?(t.night?'n:'+t.night:'d:'+t.day):null;
 // While something is held near the top or bottom of the screen, the page scrolls, so any day can be reached.
 const dragApi={start:(p,x,y)=>{dragRef.current=p;const sc=scrollRef.current;sc.x=x;sc.y=y;clearInterval(sc.t);
   sc.t=setInterval(()=>{const edge=80,h=window.innerHeight;if(sc.y<edge)window.scrollBy(0,-14);else if(sc.y>h-edge)window.scrollBy(0,14);else return;const q=dragRef.current;if(q){const o=overKey(dropAt(sc.x,sc.y,q.type));setDrag(d=>d&&{...d,over:o});}},30);
   setDrag({...p,x,y,over:null});setSaved('');setUndo(null);},
  move:(x,y)=>{const sc=scrollRef.current;sc.x=x;sc.y=y;const p=dragRef.current;const over=p?overKey(dropAt(x,y,p.type)):null;setDrag(d=>d&&{...d,x,y,over});},
  end:(x,y)=>{clearInterval(scrollRef.current.t);const p=dragRef.current;dragRef.current=null;setDrag(null);if(!p)return;const t=dropAt(x,y,p.type);
   if(!t){if(x!==null)setSaved('Drop it on a day to move it. Nothing was changed.');return;}
   if(p.type==='night')dropNight(p.item.id,t);
   if(p.type==='event'&&t.day&&t.day!==p.from)moveEvent(p.item,p.from,t.day);}};
 // Move one market or event (just that one date, if it repeats) by whole days, keeping its time.
 const moveEvent=async(ev,fromDay,toDay,isUndo)=>{const days=Math.round((keyDate(toDay)-keyDate(fromDay))/864e5);if(!days)return;setBusy(true);setSaved('');setUndo(null);
  let ok=false;try{const r=await fetch('/api/planner',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({moveEvent:ev.id,days})}).then(r=>r.json());ok=!!r.success;}catch(e){}
  setBusy(false);if(!ok){setSaved(`${ev.title} didn’t move. Nothing was changed.`);return;}
  load();setSaved(`Moved ${ev.title} from ${fmtKey(fromDay,{weekday:'short',month:'short',day:'numeric'})} to ${fmtKey(toDay,{weekday:'short',month:'short',day:'numeric'})}.`);setUndo({event:ev,from:toDay,to:fromDay});};
 const canDrag=!!data?.live&&!busy&&view!=='day';
 const plan=workspace?.data?.plan?.filter(r=>shown(workspace.data,r.flavor));
 const suggestions=data?.live&&plan?suggestBakes(nights,events,plan,todayKey,skips,sizeMap):{};
 const tapNight=n=>{if(suggestions[n.id])setOffer(n);else{setPreset('');setOpen(n);}};
 const skipNight=id=>{const next=[...new Set([...skips,id])].slice(-200);setSkips(next);try{localStorage.setItem(SKIP_KEY,JSON.stringify(next));}catch(e){}setOffer(null);};
 const acceptOffer=async(n,size)=>{const sg=suggestions[n.id];if(!sg)return;setBusy(true);setSaved('');setUndo(null);const ok=await saveTitle(n.id,'Bake: '+sg.flavor);if(ok){const z=await saveNightSize(n.id,size);if(z.ok&&z.shared)setData(d=>({...d,nights:d.nights.map(x=>x.id===n.id?{...x,size}:x)}));setSizes(readSizes());}setBusy(false);setOffer(null);setSaved(ok?`Saved: ${dayName(n)} is now “Bake: ${sg.flavor}”, a batch of ${size}.`:'That didn’t save. Nothing was changed.');};
 const month=anchor.slice(0,7);
 return <div className="today planning">
 {heading&&<h2 className="t-hello">{heading}</h2>}
 <div className="pl-bar">
 <div className="pl-seg" role="group" aria-label="Calendar view">{[['day','Day'],['week','Week'],['month','Month']].map(([k,l])=><button key={k} className={view===k?'on':''} aria-pressed={view===k} onClick={()=>setView(k)}>{l}</button>)}</div>
 <div className="pl-nav"><button onClick={()=>step(-1)} aria-label="Earlier">‹</button><button onClick={()=>setAnchor(todayKey)}>Today</button><button onClick={()=>step(1)} aria-label="Later">›</button></div>
 </div>
 <p className="pl-range">{label}</p>
 {busy&&<p className="pl-saved" role="status">Saving…</p>}
 {!busy&&saved&&<p className="pl-saved" role="status">{saved}{undo&&<button className="pl-undo" onClick={undoIt}>Undo</button>}</p>}
 {state==='ok'&&!data.live&&<p className="pl-note pl-note-dark">{data.helperTrouble?'Market days and saving couldn’t be reached just now, so this shows Bake Days only.':'This shows Bake Days only. Market days and saving switch on after a one-time setup.'}</p>}
 {state==='notset'&&<section className="t-card"><p className="t-muted">Bake Days isn’t set up for this copy of the app.</p></section>}
 {state==='error'&&<section className="t-card"><p className="t-muted">Your calendars couldn’t be read right now. Try again in a minute.</p></section>}
 {(state==='ok'||(state==='loading'&&data))&&<div className={'pl-grid pl-'+view+(state==='loading'?' pl-loading':'')}>
 {view==='month'&&['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].map(d=><div className="pl-dow" key={d}>{d}</div>)}
 {range.days.map(k=>{const {nights:ns,events:es}=onDay(k);const other=view==='month'&&k.slice(0,7)!==month;const blocked=es.length>0;const dropDay=drag&&(drag.type==='night'||k!==drag.from)?k:null;
 return <div key={k} data-drop-day={dropDay||undefined} className={'pl-day'+(k===todayKey?' pl-today':'')+(other?' pl-other':'')+(blocked?' pl-blocked':'')+(dropDay?' pl-target':'')+(dropDay&&drag.over==='d:'+k?' pl-over':'')}>
 <div className="pl-date">{view==='month'?<strong>{Number(k.slice(8))}</strong>:<><strong>{fmtKey(k,{weekday:'short'})}</strong> <span>{fmtKey(k,{month:'short',day:'numeric'})}</span></>}</div>
 {es.map((e,i)=><EventChip key={(e.id||'e'+i)+k} e={e} day={k} view={view} canDrag={canDrag&&!!e.id} dragApi={dragApi}/>)}
 {ns.map((n,i)=>{const kd=nightKind(n);const dropId=drag&&drag.type==='night'&&n.id&&n.id!==drag.item.id&&kd.kind!=='nobake'?n.id:null;return <NightChip key={n.id||'n'+i} n={n} kd={kd} view={view} canDrag={canDrag&&!!n.id&&kd.kind==='planned'} onTap={tapNight} dragApi={dragApi} suggestion={suggestions[n.id]} size={sizeMap[n.id]} dropId={dropId} over={!!dropId&&drag.over==='n:'+n.id} lifted={!!drag&&drag.type==='night'&&drag.item.id===n.id}/>;})}
 {view!=='month'&&!ns.length&&!es.length&&<p className="pl-empty">Nothing planned</p>}
 </div>;})}
 </div>}
 {state==='loading'&&!data&&<section className="t-card"><p className="t-muted">Loading your calendars…</p></section>}
 <p className="pl-key"><span className="pl-k pl-planned">Bake planned</span><span className="pl-k pl-open">Open night</span>{showHidden&&<span className="pl-k pl-nobake">No bake</span>}<span className="pl-k pl-ev">Market or event</span></p>
 {skips.length>0&&<button className="pl-hidden" onClick={()=>{setSkips([]);try{localStorage.removeItem(SKIP_KEY);}catch(e){}}}>Bring back skipped suggestions</button>}
 {state==='ok'&&(hiddenCount>0||showHidden)&&<button className="pl-hidden" onClick={()=>setShowHidden(v=>!v)}>{showHidden?'Hide No bake nights':`Show hidden nights (${hiddenCount})`}</button>}
 {canDrag&&(nights.some(n=>nightKind(n).kind==='planned')||events.length>0)&&<p className="pl-tip">To move a bake, press and hold it until it lifts, then slide it onto any day. Drop it on another bake to swap the two. Hold it near the top or bottom of the screen to scroll. Markets and events can be slid onto any day and keep their time. Undo puts a move back.</p>}
 {drag&&<div className={'pl-ghost'+(drag.type==='event'?' pl-ghost-ev':'')} style={{left:drag.x,top:drag.y}}>{drag.type==='event'?drag.item.title:nightKind(drag.item).flavor}</div>}
 {nights.some(n=>range.days.includes(n.date)&&suggestions[n.id])&&<p className="pl-tip">Grey boxes are suggested bakes from What needs baking, in your usual flavor order for the week. Tap one to pick a batch size and Accept, Change or Skip. Nothing is saved until you choose.</p>}
 {offer&&suggestions[offer.id]&&<SuggestionSheet night={offer} s={suggestions[offer.id]} busy={busy} onAccept={size=>acceptOffer(offer,size)} onChange={()=>{setPreset(suggestions[offer.id].flavor);setOpen(offer);setOffer(null);}} onSkip={()=>skipNight(offer.id)} onClose={()=>setOffer(null)}/>}
 {open&&<NightEditor night={open} preset={preset} live={!!data?.live} size={sizeMap[open.id]} onSize={onSize} onClose={()=>{setOpen(null);setPreset('');}} onSaved={(id,t)=>{setPreset('');onSaved(id,t);}}/>}
 </div>;
}
// Six areas (Kevin, Dec 15, plan version 2): Today, Bake, Orders, Shops, Kitchen, Projects.
// Bake holds the calendar (old Planning) and What needs baking as two views, Recent bakes underneath,
// and the Products shown setting behind a small link. Orders holds Take an order and the open and
// recent order list. Stock by size sits on each flavor card under "Package quantities".
const AREAS=[['today','Today'],['bake','Bake'],['orders','Orders'],['shops','Shops'],['kitchen','Kitchen'],['projects','Projects']];
// "Can I fill it?" (Dec 28): stock is handed out one order at a time, in a line. Oldest order first;
// "Move up" puts an order at the front (several stack in the order tapped); "Set aside" takes an order out
// of the line until it's put back. Both are kept on this device only. Nothing is written to SOS.
const FILL_KEY='sb-fill-line-v1';
// Set-aside orders keep the time they were set aside, so they can't be forgotten: Today shows how many there
// are, and one set aside for 10 days or more turns gold.
const FILL_OLD_DAYS=10;
function readFill(){try{const x=JSON.parse(localStorage.getItem(FILL_KEY)||'{}')||{};const now=Date.now();
 const aside=(Array.isArray(x.aside)?x.aside:[]).map(a=>typeof a==='string'?{n:a,at:now}:a).filter(a=>a&&typeof a.n==='string').map(a=>({n:a.n,at:Number(a.at)||now}));
 return {front:Array.isArray(x.front)?x.front.filter(n=>typeof n==='string'):[],aside};}catch(e){return {front:[],aside:[]};}}
function fillDays(at){return Math.max(0,Math.floor((Date.now()-at)/86400000));}
function fillAsideCount(){const a=readFill().aside;return {count:a.length,old:a.filter(x=>fillDays(x.at)>=FILL_OLD_DAYS).length};}
function saveFill(x){try{localStorage.setItem(FILL_KEY,JSON.stringify(x));}catch(e){}}
// Items made fresh (like s'mores) don't sit on a shelf, so they aren't checked against stock.
function fillUnchecked(st){return !st||st.onHand===null||/s'?mores/i.test((st.category||'')+' '+(st.label||''));}
function fillLine(orders,stock,front,aside){
 const byNo={};orders.forEach(o=>{byNo[o.number]=o;});
 const set=new Set(aside.map(a=>a.n)),up=front.filter(n=>byNo[n]&&!set.has(n)),upSet=new Set(up);
 const line=up.map(n=>byNo[n]).concat(orders.filter(o=>!upSet.has(o.number)&&!set.has(o.number)));
 const left={};Object.keys(stock).forEach(id=>{left[id]=Math.max(0,Number(stock[id].onHand)||0);});
 const rows=line.map(o=>{
  let checked=0,full=0,gotAny=false;const short=[],skip=[];
  o.lines.forEach(l=>{const st=stock[l.itemId];
   if(fillUnchecked(st)){skip.push((st&&st.label)||l.item);return;}
   checked++;const take=Math.min(left[l.itemId]||0,l.qty);left[l.itemId]=(left[l.itemId]||0)-take;
   if(take>0)gotAny=true;if(take>=l.qty)full++;else short.push({label:st.label||l.item,need:l.qty-take,of:l.qty});});
  const state=o.unreadable?'unread':!checked?'unchecked':full===checked?'ready':gotAny?'partly':'bake';
  return {...o,state,short,skip,up:upSet.has(o.number)};});
 return {rows,aside:aside.filter(a=>byNo[a.n]).map(a=>({...byNo[a.n],days:fillDays(a.at)}))};
}
// Dec 30: the cards are shown in groups by status; inside each group they keep their place in the line.
const FILL_GROUPS=['ready','partly','bake','unchecked','unread'];
const FILL_WORDS={ready:'Ready to ship',partly:'Partly covered',bake:'Waits on a bake',unchecked:'Not checked',unread:"Couldn't read this order"};
function FillView({orders,fromSos}){
 const [data,setData]=useState(null),[state,setState]=useState('loading'),[pick,setPick]=useState(readFill),[showAside,setShowAside]=useState(false),[openNo,setOpenNo]=useState(null);
 useEffect(()=>{fetch('/api/planner?want=fill').then(r=>r.json()).then(r=>{if(r.success&&Array.isArray(r.orders)){setData(r);setState('ok');
  // An order that's no longer open in SOS drops off the set-aside list (not on the made-up example).
  if(!r.example){const open=new Set(r.orders.map(o=>o.number)),cur=readFill(),keep={front:cur.front.filter(n=>open.has(n)),aside:cur.aside.filter(a=>open.has(a.n))};if(keep.front.length!==cur.front.length||keep.aside.length!==cur.aside.length){setPick(keep);saveFill(keep);}}}else setState(r.notReady?'notready':'error');}).catch(()=>setState('error'));},[]);
 const change=x=>{setPick(x);saveFill(x);};
 // Until the stock check answers (or if it can't), the plain list shows as before, so no order goes missing.
 const plain=<section className="panel">{state==='loading'&&<p className="t-muted">Checking open orders against stock…</p>}{state==='error'&&<p className="t-muted">The stock check couldn't be read right now. Your orders are below as usual.</p>}{orders&&orders.length>0?<OrderList orders={orders} fromSos={fromSos}/>:<p>No orders supplied by this view.</p>}</section>;
 if(state!=='ok')return plain;
 const closed=fromSos&&orders?orders.filter(o=>o.status==='Closed'):[];
 const {rows,aside}=fillLine(data.orders,data.stock,pick.front,pick.aside);
 const count=k=>rows.filter(r=>r.state===k).length;
 const moveUp=n=>change({...pick,front:pick.front.filter(x=>x!==n).concat(n)});
 const moveBack=n=>change({...pick,front:pick.front.filter(x=>x!==n)});
 const setAside=n=>change({front:pick.front.filter(x=>x!==n),aside:pick.aside.filter(a=>a.n!==n).concat({n,at:Date.now()})});
 const putBack=n=>change({...pick,aside:pick.aside.filter(a=>a.n!==n)});
 const oldAside=aside.filter(o=>o.days>=FILL_OLD_DAYS).length;
 const when=t=>{const d=Date.parse(t);return Number.isFinite(d)?new Date(d).toLocaleString('en-US',{timeZone:'America/New_York',weekday:'short',hour:'numeric',minute:'2-digit'}):'';};
 return <><section className="t-card"><div className="t-head"><h3>Open orders: can I fill them?</h3><small>{rows.length} open {rows.length===1?'order':'orders'}</small></div>
 {data.example&&<p className="t-muted t-red">Example only: made-up shops, shown on this practice copy until the helper update is in.</p>}
 <p className="t-muted">Stock goes to the orders in this line, top first, and each order only gets what's left after the ones above it. Oldest first, unless you move one up. Nothing here changes SOS.</p>
 <p className="t-muted"><strong>{count('ready')}</strong> ready to ship · <strong>{count('partly')}</strong> partly covered · <strong>{count('bake')}</strong> wait on a bake{count('unchecked')?<> · {count('unchecked')} not checked</>:null}</p>
 {!data.example&&data.stockSynced&&<p className="t-muted">Stock last copied from SOS {when(data.stockSynced)}. A bake or shipment since then shows after the next copy.</p>}
 {pick.front.length>0&&<div className="t-fu-btns"><button className="t-plain" onClick={()=>change({...pick,front:[]})}>Back to oldest first</button></div>}
 </section>
 {FILL_GROUPS.map(g=>{const grp=rows.map((o,i)=>({o,i})).filter(x=>x.o.state===g);if(!grp.length)return null;return <div key={g}><h4 className="fill-group">{FILL_WORDS[g]} ({grp.length})</h4><div className="pc-list fill-cards">{grp.map(({o,i})=>{const open=openNo===o.number,ls=o.lines.map(l=>{const st=data.stock[l.itemId],label=(st&&st.label)||l.item,bag=/\bbag$/i.test(label)&&!fillUnchecked(st);return {label,qty:Number(l.qty)||0,bag};});
  const total=ls.reduce((t,l)=>t+l.qty,0),cases=ls.reduce((t,l)=>t+(l.bag?Math.floor(l.qty/CASE):0),0),rest=total-cases*CASE,allBags=ls.every(l=>l.bag),unit=allBags?'bags':'items';
  const toShip=cases?cases+' '+plural(cases,'case','cases')+(rest?' + '+rest+' '+(allBags?plural(rest,'bag','bags'):plural(rest,'item','items')):'')+' ('+total+' '+unit+')':total+' '+(allBags?plural(total,'bag','bags'):plural(total,'item','items'));
  return <article className={'pc-line fill-card'+(open?' pc-open fill-wide':'')} key={o.number}>
  <button type="button" className="pc-head" aria-expanded={open} onClick={()=>setOpenNo(n=>n===o.number?null:o.number)}><span className="fill-top"><span className="fill-pos">{i+1}</span><span className="t-shop-name"><strong>{o.shop||o.number}</strong><small>{o.number} · ordered {shortDate(o.date.slice(0,10))}{o.up?' · moved up':''}</small></span><span className={'fill-tag fill-'+o.state}>{FILL_WORDS[o.state]}</span></span><span className="fill-ship">To ship: <b>{toShip}</b>{o.short.length>0&&<span className="fill-shortn">· short on {o.short.length} {plural(o.short.length,'item','items')}</span>}<span className="pc-chev" aria-hidden="true">{open?'▴':'▾'}</span></span></button>
  {open&&<div className="pc-more">{o.short.length>0&&<p className="t-muted">Short: {o.short.map(x=>`${x.need} of ${x.of} ${x.label}`).join(', ')}</p>}<div className="fill-lines">{ls.map((l,k)=><p key={k}><span>{l.label}</span><b>{l.bag?bagsText(l.qty):l.qty}</b></p>)}</div>
  {o.skip.length>0&&<p className="t-muted">Not checked: {o.skip.join(', ')}</p>}
  <div className="t-fu-btns">{o.up?<button className="t-plain" onClick={()=>moveBack(o.number)}>Back to its place</button>:<button className="t-plain" onClick={()=>moveUp(o.number)}>Move up</button>}<button className="t-plain" onClick={()=>setAside(o.number)}>Set aside</button></div></div>}
 </article>;})}</div></div>;})}
 <section className="t-card"> {!rows.length&&<p className="t-muted">No open orders in the line.</p>}
 {aside.length>0&&<><p className="t-sub">Set aside ({aside.length}){oldAside>0&&<span className="fill-tag fill-partly fill-inline">{oldAside} over 10 days</span>}</p>{showAside||oldAside>0?aside.map(o=><div className="fill-row" key={o.number}><div className="fill-top"><span className="t-shop-name"><strong>{o.shop||o.number}</strong><small>{o.number} · ordered {shortDate(o.date.slice(0,10))}</small></span><span className={'fill-tag '+(o.days>=FILL_OLD_DAYS?'fill-partly':'fill-unchecked')}>{o.days>=FILL_OLD_DAYS?`Set aside ${o.days} days, check on it`:o.days===0?'Set aside today':`Set aside ${o.days} ${o.days===1?'day':'days'}`}</span><button className="t-plain" onClick={()=>putBack(o.number)}>Put back</button></div></div>):<button className="t-link" onClick={()=>setShowAside(true)}>Show set aside orders ›</button>}</>}
 </section>
 {closed.length>0&&<section className="panel"><h3 className="order-group">Recently closed</h3>{closed.map((o,i)=><div className="order-row" key={`${o.id}:${i}`}><span>{o.id}</span><strong>{o.customer}</strong><span>{o.status}</span></div>)}</section>}</>;
}
// A safety net for the Dec 30 screens: if one of them fails to draw, the rest of Shop Book keeps working.
class Safe extends React.Component{constructor(p){super(p);this.state={bad:false};}static getDerivedStateFromError(){return {bad:true};}componentDidCatch(e){try{console.error('Shop Book screen error',e);}catch(x){}}render(){return this.state.bad?this.props.fallback:this.props.children;}}
const safeNote=what=><section className="t-card"><p className="t-muted">{what} couldn't show just now. The rest of Shop Book is fine. Reloading the page may fix it.</p></section>;
function ViewSwitch({label,value,options,onPick}){return <div className="pl-bar area-switch"><div className="pl-seg" role="group" aria-label={label}>{options.map(([k,l])=><button key={k} className={value===k?'on':''} aria-pressed={value===k} onClick={()=>onPick(k)}>{l}</button>)}</div></div>;}
function OrderList({orders,fromSos}){
 const row=(o,i)=><div className="order-row" key={`${o.id}:${i}`}><span>{o.id}</span><strong>{o.customer}</strong><span>{o.status}</span></div>;
 if(!fromSos)return orders.map(row);
 const open=orders.filter(o=>o.status!=='Closed'),closed=orders.filter(o=>o.status==='Closed');
 return <><h3 className="order-group">Open ({open.length})</h3>{open.length?open.map(row):<p className="help">No open orders.</p>}
 <h3 className="order-group">Recently closed</h3>{closed.length?closed.map(row):<p className="help">None to show.</p>}</>;
}
const PJ_TAB_KEY='jc-projects-tab-v1';
// Section colors (Kevin, Dec 31, 2026): each area tints its cards' raised edge and the selected tab's underline.
// Change a color here only. These are for knowing where you are, never for warnings (red and orange stay for problems).
// Kept soft and dusty on purpose (Kevin, Dec 31: bright warm tones read as warnings).
// Round 3 (Kevin, Dec 31): still soft, but six clearly different hues so each area is easy to tell apart.
// Round 4: Today moved to sea glass so it stands apart from Shops; all six one step stronger, still soft.
const AREA_COLORS={today:'#86cfc9',bake:'#d99a86',orders:'#8bb4e6',shops:'#a99ee6',kitchen:'#e5c67a',projects:'#d892c0'};
function Dashboard({workspace,onKitchen,onHelper}){
 const [projTab,setProjTabState]=useState(()=>{try{const t=localStorage.getItem(PJ_TAB_KEY);return t==='dev'||t==='ideas'?t:'projects';}catch(e){return 'projects';}}),[orderOpen,setOrderOpen]=useState(0);
 const setProjTab=t=>{setProjTabState(t);try{localStorage.setItem(PJ_TAB_KEY,t);}catch(e){}};
 const [more,setMore]=useState(false),[area,setArea]=useState('today'),[kitchenView,setKitchenView]=useState('supplies'),[bakeView,setBakeView]=useState('what'),[orderView,setOrderView]=useState('take'),[settings,setSettings]=useState(false);
 const [orders,setOrders]=useState(null),[orderError,setOrderError]=useState(''),[orderNote,setOrderNote]=useState(''),[fromSos,setFromSos]=useState(false);
 const showList=area==='orders'&&orderView==='list';
 useEffect(()=>{if(!showList||orders)return;loadOrders().then(r=>{setOrders(r.orders);setFromSos(!!r.fromSos);const when=r.fromSos?syncedAt(r.synced):'';setOrderNote(r.fromSos?('Open or closed comes from SOS'+(when?', last updated '+when+'.':'.')):'Open or closed couldn’t be read from SOS just now, so these may be out of date.');}).catch(()=>setOrderError('Orders could not be loaded. No example orders are displayed.'));},[showList,orders]);
 // Links from Today still use the old names: 'planning' opens the Bake calendar, 'orders' the order list.
 function go(key){if(key==='planning'){setArea('bake');setBakeView('when');}else if(key==='orders'){setArea('orders');setOrderView('list');}else if(key==='fill'){setArea('orders');setOrderView('list');}else if(key==='take'){setArea('orders');setOrderView('take');}else if(key==='plan'){setArea('bake');setBakeView('what');}else if(key==='supplies'){setArea('kitchen');setKitchenView('supplies');setOrderOpen(n=>n+1);}else if(key==='projects'){setArea('projects');setProjTab('projects');}else setArea(key);setMore(false);window.scrollTo(0,0);}
 return <div className={'content today-mode sb-area area-'+area} style={{'--area':AREA_COLORS[area]||'transparent'}}><div className="form-hdr"><h2>Your bake overview</h2><p>See what is needed, then record what you actually made.</p></div><nav className="nav" aria-label="Shop Book areas">{AREAS.map(([key,label])=><button key={key} className={'nav-btn '+(area===key?'active':'')} aria-current={area===key?'page':undefined} onClick={()=>go(key)}>{label}</button>)}</nav>
 {/* On a phone (under 700 px wide) the areas sit along the bottom; Kitchen and Projects are under More. */}
 {more&&<div className="phone-more" role="menu">{[['kitchen','Kitchen'],['projects','Projects']].map(([key,label])=><button key={key} role="menuitem" className={area===key?'on':''} onClick={()=>go(key)}>{label}</button>)}</div>}
 <nav className="phone-nav" aria-label="Shop Book areas on a phone">{[['today','Today'],['bake','Bake'],['orders','Orders'],['shops','Shops']].map(([key,label])=><button key={key} className={area===key?'on':''} aria-current={area===key?'page':undefined} onClick={()=>go(key)}>{label}</button>)}<button className={area==='kitchen'||area==='projects'||more?'on':''} aria-expanded={more} onClick={()=>setMore(v=>!v)}>More</button></nav>
 {area==='today'&&<TodayView workspace={workspace} onKitchen={onKitchen} onView={go}/>}
 {area==='bake'&&<><div className="today"><div className="t-record"><h2 className="t-hello">Bake</h2><button className="t-gold" onClick={onKitchen}>Record a completed bake</button></div><ViewSwitch label="Bake view" value={bakeView} onPick={setBakeView} options={[['what','What to bake'],['stock','In stock'],['count','Count'],['when','When to bake']]}/></div>
  {bakeView==='when'?<PlanningView workspace={workspace} heading={null}/>:bakeView==='stock'?<section className="bake-what"><Safe fallback={safeNote('In stock')}><StockView workspace={workspace}/></Safe></section>:bakeView==='count'?<section className="bake-what"><Safe fallback={safeNote('Count')}><ProductCountView workspace={workspace}/></Safe></section>:<section className="bake-what"><Safe fallback={safeNote('What to bake')}><PlanView workspace={workspace} onKitchen={onKitchen}/></Safe></section>}
  <RecentBakes workspace={workspace}/>
  <div className="area-settings"><button className="t-link" onClick={()=>setSettings(v=>!v)}>{settings?'Hide settings':'Settings: which products show'}</button>{settings&&<ProductVisibility workspace={workspace}/>}</div></>}
 {area==='orders'&&<><div className="today"><h2 className="t-hello">Orders</h2><ViewSwitch label="Orders view" value={orderView} onPick={setOrderView} options={[['take','Take an order'],['list','Open and recent']]}/></div>
  {orderView==='take'?<Safe fallback={safeNote('Take an order')}><TakeOrderView/></Safe>:(!orders||orderError)?<section className="panel">{orderError&&<p role="alert">{orderError}</p>}{!orders&&!orderError&&<p>Loading orders…</p>}</section>:<>{orderNote&&<p className="t-muted">{orderNote}</p>}<Safe fallback={<section className="panel"><p className="t-muted">The order cards couldn't show just now, so here is the plain list.</p><OrderList orders={orders} fromSos={fromSos}/></section>}><FillView orders={orders} fromSos={fromSos}/></Safe></>}</>}
 {area==='shops'&&<ShopsView/>}
 {area==='kitchen'&&<div className="today"><h2 className="t-hello">Kitchen</h2>
  <ViewSwitch label="Kitchen view" value={kitchenView} onPick={setKitchenView} options={[['supplies','Supplies'],['count','Count'],['recipes','Recipes']]}/>
  {kitchenView==='supplies'?<SuppliesView workspace={workspace} openOrder={orderOpen}/>:kitchenView==='count'?<CountView/>:<RecipeList/>}
  <section className="t-card"><div className="t-head"><h3>Helper screens</h3></div><p className="t-muted">For anyone helping in the kitchen. Each one has a button to come back here.</p><div className="t-bake"><button className="t-gold" onClick={()=>onHelper('baker')}>Kitchen: log a completed bake</button><button className="t-link" onClick={()=>onHelper('bagger')}>Bag Construction: log empty bags made</button></div></section></div>}
 {area==='projects'&&<ProjectsArea tab={projTab} setTab={setProjTab}/>}
 <p className="helper-links">Helper screens: <button className="t-link" onClick={()=>onHelper('baker')}>Kitchen</button> · <button className="t-link" onClick={()=>onHelper('bagger')}>Bag Construction</button></p>
 </div>;
}
async function sendSavedBake(){const payload=pendingBake();const result=await sendExistingBake();try{rememberReceipt(payload,result);}catch(e){}return result;}

const APPS_SCRIPT_URL = "/api/proxy";
const FLAVORS = ["Red Wine","White Wine","Tomato Basil","Garlic Herb","Buttermilk Bacon","Lavender Rosemary","Cracked Pepper & Sage","Spicy Chocolate Mint","Chocolate Graham","Graham Crackers"];
const PLAN_FLAVORS=[...FLAVORS.filter(f=>f!=='Graham Crackers'),'Cluck Yeah!','Clementine Basil','Coffee','Cranberry Cornbread','Dill','Fire','Lemon Pistachio','Maple Apple','Ranch','Blueberry','Egg Nog','Mulled Wine','Pumpkin','Roasted Peach','Spinach','Strawberry','Spent Grain','Graham Crackers','Lavender Shortbread','Shortbread Cookies'];
const SHORTBREAD = ["Lavender Shortbread Single","Lavender Shortbread 6-Pack","Shortbread Cookies, Individually Packaged"];
const SIZES = [{key:"s45",label:"4.5oz",oz:4.5,mult:1},{key:"s15",label:"15oz",oz:15,mult:4},{key:"s450",label:"45oz",oz:45,mult:10}];
const SHORTBREAD_PACKS={"Lavender Shortbread Single":{"packageOz":2.3,"label":"single packs"},"Lavender Shortbread 6-Pack":{"packageOz":12,"label":"6-packs"},"Shortbread Cookies, Individually Packaged":{"packageOz":2.3,"label":"cookie packs"}};
const KITCHEN_FLAVORS=[...[...FLAVORS,'Cluck Yeah!',...["Clementine Basil", "Coffee", "Cranberry Cornbread", "Dill", "Fire", "Lemon Pistachio", "Maple Apple", "Ranch", "Blueberry", "Egg Nog", "Mulled Wine", "Pumpkin", "Roasted Peach", "Spinach", "Strawberry", "Spent Grain"]],...SHORTBREAD];
const KITCHEN_BATCH_SIZES={...{...batchSizes,...{"Clementine Basil":[{"size":30,"recipeId":993491,"name":"Clementine Basil Crackers 30"}],"Coffee":[{"size":20,"recipeId":750240,"name":"Coffee  Crackers  20"},{"size":40,"recipeId":750238,"name":"Coffee  Crackers  40 (copy)"}],"Cranberry Cornbread":[{"size":30,"recipeId":881949,"name":"Cranberry Cornbread Crackers 30"},{"size":40,"recipeId":881948,"name":"Cranberry Cornbread Crackers 40 (copy)"}],"Dill":[{"size":30,"recipeId":933459,"name":"Dill Cracker 30"},{"size":40,"recipeId":1276038,"name":"Dill Cracker 40"}],"Fire":[{"size":30,"recipeId":1302811,"name":"Fire Crackers 30 2022"},{"size":40,"recipeId":1291132,"name":"Fire Crackers * 40 2022"}],"Lemon Pistachio":[{"size":30,"recipeId":1015290,"name":"Lemon Pistachio Crackers  30"}],"Maple Apple":[{"size":30,"recipeId":1909745,"name":"Apple Maple Crackers  30 2024"},{"size":40,"recipeId":1880952,"name":"Apple Maple Crackers  40 2024"}],"Ranch":[{"size":32,"recipeId":1971629,"name":"Ranch Crackers"}],"Blueberry":[{"size":15,"recipeId":157779,"name":"Blueberry Crackers"}],"Egg Nog":[{"size":20,"recipeId":941922,"name":"Egg Nog Cracker"}],"Mulled Wine":[{"size":30,"recipeId":963285,"name":"Mulled Wine Crackers  30"}],"Pumpkin":[{"size":30,"recipeId":317972,"name":"Pumpkin Crackers 30"}],"Roasted Peach":[{"size":30,"recipeId":957183,"name":"Smoked Peach Crackers 30"}],"Spinach":[{"size":30,"recipeId":957725,"name":"Spinach  Crackers 30"},{"size":40,"recipeId":677262,"name":"Spinach  Cracker 40"}],"Strawberry":[{"size":30,"recipeId":863050,"name":"Strawberry Crackers 30"}],"Spent Grain":[{"size":40,"recipeId":1881830,"name":"Spent Grain Beer Cracker"}],"Cluck Yeah!":[{"size":40,"recipeId":2940474,"name":"Cluck Yeah! Crackers. 40"}]}},...{"Lavender Shortbread Single":[{"size":160,"recipeId":2897855,"name":"(Metric) Lavender Fields Shortbread Cookies Individual v3.0   70 Cookies  2x (copy) 1.25x"}],"Lavender Shortbread 6-Pack":[{"size":21.5,"recipeId":2813266,"name":"(Metric) Lavender Fields Shortbread Cookies 6Pack v3.0   70 Bars (copy) 2.15x"}],"Shortbread Cookies, Individually Packaged":[{"size":16,"recipeId":2007335,"name":"Shortbread Cookies"}]}};
const shown=(data,name)=>data?.productVisibility?.[name]!==false;
const TWO_OZ_FLAVORS = ['Buttermilk Bacon','Red Wine','White Wine','Garlic Herb','Cracked Pepper & Sage','Coffee'];
const TWO_OZ_SIZE={key:'s2',label:'2oz',oz:2,mult:2/4.5};
// Regular bag size by flavor. Graham bags hold 4.25 oz because the crackers are bigger (Kevin, Dec 16, 2026).
// Change sizes here only. A flavor matches when its name contains the word, so "Graham Crackers" and "Chocolate Graham" both match.
// The bake script "Complete Bake and Archive FINAL" (ProductionCore) uses the same rule and must be kept in step.
const REGULAR_BAG_OZ={graham:4.25};
const regularBagOz=flavor=>{const k=flavorKey(flavor),hit=Object.keys(REGULAR_BAG_OZ).find(w=>k.includes(w));return hit?REGULAR_BAG_OZ[hit]:4.5;};
const sizesFor=flavor=>{const r=regularBagOz(flavor);return r===4.5?SIZES:[{...SIZES[0],label:r+'oz',oz:r},...SIZES.slice(1)];};
const kitchenSizes=flavor=>SHORTBREAD_PACKS[flavor]?[{key:'s45',label:SHORTBREAD_PACKS[flavor].label,oz:SHORTBREAD_PACKS[flavor].packageOz,mult:1}]:TWO_OZ_FLAVORS.includes(flavor)?[...sizesFor(flavor),TWO_OZ_SIZE]:sizesFor(flavor);
function computeKitchenFlavor(fd,flavor){
 const result=computeFlavor(fd,flavor),oz=fd.split.s2||0;
 result.bags.s2=floorBags(oz,2);result.rems.s2=remOz(oz,2);
 result.totalBags+=result.bags.s2;result.totalRetail+=result.bags.s2*2/4.5;
 result.allocOz+=oz;result.unalloc=Number((fd.totalOz-result.allocOz).toFixed(2));
 return result;
}
function computeKitchenProduct(flavor,data){
 if(!SHORTBREAD_PACKS[flavor])return computeKitchenFlavor(data,flavor);
 const count=data.packages||0;return {bags:{s45:count,s15:0,s450:0,s2:0},rems:{s45:0,s15:0,s450:0,s2:0},totalBags:count,totalRetail:0,allocOz:data.totalOz,unalloc:0};
}
const ROLES = [{id:"admin",icon:"🧑‍💼",name:"Kevin",desc:"Full dashboard"},{id:"baker",icon:"🥐",name:"Kitchen",desc:"Log completed bakes"},{id:"bagger",icon:"📦",name:"Bag Construction",desc:"Log bags made"}];
const floorBags=(oz,sizeOz)=>oz<=0?0:Math.floor(oz/sizeOz);
const remOz=(oz,sizeOz)=>oz<=0?0:parseFloat((oz-floorBags(oz,sizeOz)*sizeOz).toFixed(2));

function computeFlavor(fd,flavor){
  const bags={},rems={};let totalBags=0,totalRetail=0;const SIZES=sizesFor(flavor);
  SIZES.forEach(sz=>{bags[sz.key]=floorBags(fd.split[sz.key],sz.oz);rems[sz.key]=remOz(fd.split[sz.key],sz.oz);totalBags+=bags[sz.key];totalRetail+=bags[sz.key]*sz.mult;});
  const allocOz=parseFloat(SIZES.reduce((s,sz)=>s+(fd.split[sz.key]||0),0).toFixed(2));
  const unalloc=parseFloat((fd.totalOz-allocOz).toFixed(2));
  return{bags,rems,totalBags,totalRetail,allocOz,unalloc};
}

const emptyFD=()=>({totalOz:0,split:{s45:0,s15:0,s450:0}});
const emptyQtys=()=>Object.fromEntries(FLAVORS.map(f=>[f,0]));
const barColor=(b,m)=>{const p=b/m;return p>0.4?"var(--gn-m)":p>0.2?"var(--am-m)":"var(--co-m)";};
const chStyle=ch=>ch==="Faire"?{bg:"var(--tl-bg)",color:"var(--tl)"}:ch==="WooCommerce"?{bg:"var(--co-bg)",color:"var(--co)"}:{bg:"var(--bl-bg)",color:"var(--bl)"};
const today=()=>new Date().toLocaleDateString("en-US",{month:"short",day:"numeric",year:"numeric"});

async function apiCall(action, payload={}) {
  try {
    if (action === "verifyPin") {
      const params = new URLSearchParams({action, role: payload.role, pin: payload.pin});
      const res = await fetch(`${APPS_SCRIPT_URL}?${params}`);
      return await res.json();
    }
    const res = await fetch(APPS_SCRIPT_URL, {
      method: "POST",
      headers: {"Content-Type": "application/json"},
      body: JSON.stringify({action, ...payload})
    });
    return await res.json();
  } catch(e) {
    return {success: false, error: e.message};
  }
}

const CSS=`
@import url('https://fonts.googleapis.com/css2?family=Mulish:wght@400;600;700&family=Patrick+Hand+SC&display=swap');

@import url('https://fonts.googleapis.com/css2?family=DM+Mono:wght@400;500&family=Fraunces:opsz,wght@9..144,400;9..144,500&display=swap');
*,*::before,*::after{box-sizing:border-box;margin:0;padding:0}
:root{--bg:#faf9f6;--surf:#fff;--surf2:#f4f3ef;--bdr:rgba(0,0,0,0.08);--bdr2:rgba(0,0,0,0.15);--tx:#1a1a18;--mu:#6b6b65;--hi:#9b9b94;--gn:#3B6D11;--gn-bg:#EAF3DE;--gn-m:#639922;--am:#854F0B;--am-bg:#FAEEDA;--am-m:#BA7517;--co:#993C1D;--co-bg:#FAECE7;--co-m:#D85A30;--bl:#185FA5;--bl-bg:#E6F1FB;--bl-m:#378ADD;--tl:#0F6E56;--tl-bg:#E1F5EE;--tl-m:#1D9E75;--mono:'DM Mono',monospace;--serif:'Fraunces',serif;--r:10px;--rl:14px}
@media(prefers-color-scheme:dark){:root{--bg:#1c1c1a;--surf:#242422;--surf2:#2c2c2a;--bdr:rgba(255,255,255,0.08);--bdr2:rgba(255,255,255,0.15);--tx:#f0efe8;--mu:#9b9b94;--hi:#5f5e5a;--gn:#C0DD97;--gn-bg:#173404;--gn-m:#639922;--am:#FAC775;--am-bg:#412402;--am-m:#BA7517;--co:#F5C4B3;--co-bg:#4A1B0C;--co-m:#D85A30;--bl:#B5D4F4;--bl-bg:#042C53;--bl-m:#378ADD;--tl:#9FE1CB;--tl-bg:#04342C;--tl-m:#1D9E75}}
html,body{height:100%;background:var(--bg);font-family:var(--mono);color:var(--tx);-webkit-font-smoothing:antialiased}
.role-screen{min-height:100svh;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:40px;padding:32px 20px}
.brand h1{font-family:var(--serif);font-size:28px;font-weight:500;text-align:center;letter-spacing:-0.3px}
.brand p{font-size:11px;color:var(--hi);text-transform:uppercase;letter-spacing:1.5px;margin-top:6px;text-align:center}
.role-cards{display:flex;gap:12px;flex-wrap:wrap;justify-content:center;width:100%;max-width:420px}
.role-card{flex:1;min-width:110px;background:var(--surf);border:0.5px solid var(--bdr2);border-radius:var(--rl);padding:24px 16px;cursor:pointer;text-align:center;transition:transform 0.15s;-webkit-tap-highlight-color:transparent}
.role-card:active{transform:scale(0.97)}
.role-icon{font-size:28px;margin-bottom:10px}.role-name{font-size:13px;font-weight:500}.role-desc{font-size:11px;color:var(--hi);margin-top:3px}
.shell{max-width:680px;margin:0 auto;padding:0 0 80px}
.topbar{position:sticky;top:0;z-index:10;background:var(--bg);border-bottom:0.5px solid var(--bdr);padding:14px 16px 12px}
.topbar-inner{display:flex;align-items:center;gap:8px}
.topbar h1{font-family:var(--serif);font-size:18px;font-weight:500;flex:1;letter-spacing:-0.2px}
.topbar-role{font-size:11px;color:var(--hi)}.topbar-date{font-size:11px;color:var(--hi);margin-left:auto}
.switch-btn{font-family:var(--mono);font-size:11px;padding:5px 10px;border:0.5px solid var(--bdr2);border-radius:20px;background:transparent;color:var(--mu);cursor:pointer;-webkit-tap-highlight-color:transparent}
.nav{display:flex;gap:6px;padding:12px 16px 0;overflow-x:auto;scrollbar-width:none}.nav::-webkit-scrollbar{display:none}
.nav-btn{font-family:var(--mono);font-size:11px;padding:6px 14px;border-radius:6px;border:0.5px solid var(--bdr);background:transparent;color:var(--mu);cursor:pointer;white-space:nowrap;text-transform:uppercase;letter-spacing:0.8px;transition:all 0.1s;-webkit-tap-highlight-color:transparent;flex-shrink:0}
.nav-btn.active{background:var(--tx);color:var(--bg);border-color:var(--tx)}
.content{padding:14px 16px}
.metrics{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:14px}
.metric{background:var(--surf2);border-radius:var(--r);padding:14px 14px 12px}
.m-label{font-size:10px;color:var(--hi);text-transform:uppercase;letter-spacing:1px;margin-bottom:5px}
.m-val{font-size:24px;font-weight:500;font-family:var(--serif);line-height:1}.m-delta{font-size:10px;margin-top:4px;color:var(--hi)}
.m-green .m-val{color:var(--gn-m)}.m-amber .m-val{color:var(--am-m)}.m-coral .m-val{color:var(--co-m)}.m-blue .m-val{color:var(--bl-m)}
.panel{background:var(--surf);border:0.5px solid var(--bdr);border-radius:var(--rl);padding:16px;margin-bottom:12px}
.panel-title{font-size:10px;text-transform:uppercase;letter-spacing:1.2px;color:var(--hi);margin-bottom:14px;display:flex;align-items:center;gap:7px}
.pdot{width:6px;height:6px;border-radius:50%;flex-shrink:0}
.order-row{display:grid;grid-template-columns:68px 1fr auto;align-items:center;gap:8px;padding:9px 0;border-bottom:0.5px solid var(--bdr);font-size:12px}
.order-row:last-child{border-bottom:none}
.o-id{color:var(--hi);font-size:11px}.o-name{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.o-right{display:flex;align-items:center;gap:6px}.o-amt{font-size:12px;color:var(--mu)}
.badge{font-size:10px;padding:3px 8px;border-radius:20px;font-weight:500;white-space:nowrap}
.b-ship{background:var(--gn-bg);color:var(--gn)}.b-pend{background:var(--am-bg);color:var(--am)}.b-new{background:var(--bl-bg);color:var(--bl);margin-left:6px}
.inv-row{display:grid;grid-template-columns:1fr 44px 80px;align-items:center;gap:10px;padding:8px 0;border-bottom:0.5px solid var(--bdr);font-size:12px}
.inv-row:last-child{border-bottom:none}.i-qty{text-align:right;color:var(--mu);font-size:11px}
.bar-wrap{height:5px;background:var(--bdr);border-radius:3px;overflow:hidden}
.bar-fill{height:100%;border-radius:3px;transition:width 0.4s ease}
.ch-row{display:flex;align-items:center;justify-content:space-between;padding:9px 0;border-bottom:0.5px solid var(--bdr);font-size:12px}
.ch-row:last-child{border-bottom:none}.ch-left{display:flex;align-items:center;gap:8px}
.ch-icon{width:24px;height:24px;border-radius:6px;display:flex;align-items:center;justify-content:center;font-size:9px;font-weight:500;flex-shrink:0}
.a-row{display:flex;align-items:flex-start;gap:10px;padding:9px 0;border-bottom:0.5px solid var(--bdr);font-size:12px}
.a-row:last-child{border-bottom:none}
.a-icon{width:20px;height:20px;border-radius:5px;display:flex;align-items:center;justify-content:center;font-size:10px;flex-shrink:0;margin-top:1px}
.a-warn{background:var(--am-bg);color:var(--am)}.a-err{background:var(--co-bg);color:var(--co)}.a-info{background:var(--bl-bg);color:var(--bl)}
.int-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}
.int-card{background:var(--surf2);border-radius:8px;padding:10px 12px}
.int-name{font-size:11px;font-weight:500;margin-bottom:3px}
.int-st{display:flex;align-items:center;gap:5px;font-size:10px;color:var(--hi)}
.d-live{width:5px;height:5px;border-radius:50%;background:var(--gn-m)}.d-warn{width:5px;height:5px;border-radius:50%;background:var(--am-m)}
.form-hdr{margin-bottom:20px}
.form-hdr h2{font-family:var(--serif);font-size:20px;font-weight:500;margin-bottom:4px}
.form-hdr p{font-size:12px;color:var(--mu);line-height:1.6}
.step-bar{display:flex;align-items:center;margin-bottom:24px}
.step-item{display:flex;align-items:center;gap:6px;font-size:11px}
.step-num{width:22px;height:22px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:10px;font-weight:500;flex-shrink:0}
.step-num.done{background:var(--gn-m);color:#fff}.step-num.active{background:var(--tx);color:var(--bg)}.step-num.todo{background:var(--surf2);color:var(--hi)}
.step-lbl{color:var(--mu)}.step-lbl.active{color:var(--tx);font-weight:500}
.step-sep{flex:1;height:0.5px;background:var(--bdr);margin:0 8px}
.flavor-grid{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-bottom:20px}
.f-chip{display:flex;align-items:center;gap:8px;background:var(--surf);border:0.5px solid var(--bdr2);border-radius:var(--r);padding:11px 12px;cursor:pointer;-webkit-tap-highlight-color:transparent;transition:border-color 0.1s}
.f-chip.sel{border-color:var(--gn-m);background:var(--gn-bg)}
.f-chip.sel .chip-lbl{color:var(--gn)}
.chip-chk{width:16px;height:16px;border-radius:4px;border:0.5px solid var(--bdr2);flex-shrink:0;display:flex;align-items:center;justify-content:center;font-size:10px}
.f-chip.sel .chip-chk{background:var(--gn-m);border-color:var(--gn-m);color:#fff}
.chip-lbl{font-size:12px;color:var(--tx);line-height:1.3}
.f-block{background:var(--surf);border:0.5px solid var(--bdr);border-radius:var(--rl);padding:14px;margin-bottom:10px}
.fb-hdr{display:flex;align-items:center;justify-content:space-between;margin-bottom:12px}
.fb-name{font-size:13px;font-weight:500}
.fb-tot{font-size:11px;color:var(--hi)}.fb-tot.ok{color:var(--gn-m);font-weight:500}.fb-tot.over{color:var(--co-m);font-weight:500}
.oz-row{display:flex;align-items:center;gap:10px;margin-bottom:8px}.oz-row:last-child{margin-bottom:0}
.oz-lbl{font-size:11px;color:var(--mu);width:38px;flex-shrink:0}
.oz-ctrl{display:flex;align-items:center;gap:8px;flex:1}
.q-btn{width:30px;height:30px;border-radius:7px;border:0.5px solid var(--bdr2);background:var(--surf2);color:var(--tx);cursor:pointer;font-size:16px;display:flex;align-items:center;justify-content:center;-webkit-tap-highlight-color:transparent;flex-shrink:0}
.q-btn:active{background:var(--bdr2)}
.q-val{font-size:15px;font-weight:500;font-family:var(--serif);min-width:36px;text-align:center}
.q-val.nz{color:var(--gn-m)}
.oz-conv{font-size:15px;text-align:right;min-width:80px;color:var(--hi)}
.oz-conv .bags{color:var(--gn-m);font-weight:500}.oz-conv .rem{color:var(--am-m);font-size:12px}
.ab-wrap{height:4px;background:var(--bdr);border-radius:2px;overflow:hidden;margin-top:10px}
.ab{height:100%;border-radius:2px;transition:width 0.2s ease}
.ab.ok{background:var(--gn-m)}.ab.over{background:var(--co-m)}.ab.partial{background:var(--am-m)}
.ab-lbl{font-size:10px;margin-top:4px;color:var(--hi)}.ab-lbl.ok{color:var(--gn-m)}.ab-lbl.over{color:var(--co-m)}.ab-lbl.partial{color:var(--am-m)}
.sum-panel{background:var(--surf2);border-radius:var(--r);padding:14px 16px;margin-bottom:16px}
.sum-row{display:flex;justify-content:space-between;font-size:12px;padding:4px 0}
.sum-row .lbl{color:var(--mu)}.sum-row .val{font-weight:500}
.sum-div{border:none;border-top:0.5px solid var(--bdr);margin:8px 0}
.sum-warn{font-size:11px;color:var(--am);margin-top:8px;padding-top:8px;border-top:0.5px solid var(--bdr)}
.bf-row{background:var(--surf);border:0.5px solid var(--bdr);border-radius:var(--r);padding:12px 14px;display:flex;align-items:center;gap:10px;margin-bottom:8px}
.bf-name{flex:1;font-size:13px}
.action-row{display:flex;gap:10px;margin-bottom:16px}
.sec-btn{flex:1;padding:13px;border-radius:var(--r);border:0.5px solid var(--bdr2);background:transparent;font-family:var(--mono);font-size:12px;color:var(--mu);cursor:pointer;-webkit-tap-highlight-color:transparent}
.sub-btn{flex:2;padding:14px;border-radius:var(--r);border:none;background:var(--tx);color:var(--bg);font-family:var(--mono);font-size:13px;font-weight:500;cursor:pointer;-webkit-tap-highlight-color:transparent;transition:opacity 0.15s}
.sub-btn:disabled{opacity:0.35;cursor:not-allowed}.sub-btn:active:not(:disabled){opacity:0.8}
.sub-btn.full{flex:unset;width:100%}
.suc-box{background:var(--gn-bg);color:var(--gn);border-radius:var(--r);padding:14px 16px;font-size:13px;text-align:center;margin-top:14px}
.err-box{background:var(--co-bg);color:var(--co);border-radius:var(--r);padding:14px 16px;font-size:13px;text-align:center;margin-top:14px}
.pc-toggle{display:flex;gap:6px;margin-bottom:16px}
.pc-toggle-btn{flex:1;padding:8px;border-radius:var(--r);border:0.5px solid var(--bdr2);background:transparent;font-family:var(--mono);font-size:12px;color:var(--mu);cursor:pointer;-webkit-tap-highlight-color:transparent;transition:all 0.1s}
.pc-toggle-btn.active{background:var(--tx);color:var(--bg);border-color:var(--tx)}
.pc-total-badge{margin-left:auto;background:var(--am-m);color:#fff;font-size:12px;font-weight:500;padding:5px 12px;border-radius:20px;font-family:var(--mono)}
.pc-total-badge.has-count{background:var(--gn-m)}
.pc-flavor-block{background:var(--surf);border:0.5px solid var(--bdr);border-radius:var(--rl);padding:14px;margin-bottom:10px}
.pc-flavor-name{font-size:13px;font-weight:500;margin-bottom:12px;color:var(--tx)}
.pc-input-row{display:flex;align-items:center;gap:10px;margin-bottom:8px}
.pc-input-row:last-of-type{margin-bottom:0}
.pc-input-lbl{font-size:11px;color:var(--mu);flex:1}
.pc-counter{display:flex;align-items:center;gap:8px}
.pc-bag-total{font-size:11px;color:var(--gn-m);font-weight:500;text-align:right;margin-top:8px;padding-top:8px;border-top:0.5px solid var(--bdr)}
.pc-bag-total.zero{color:var(--hi)}
.pc-summary-row{display:flex;justify-content:space-between;align-items:center;padding:10px 0;border-bottom:0.5px solid var(--bdr);font-size:12px}
.pc-summary-row:last-child{border-bottom:none}
.pc-summary-flavor{color:var(--tx)}
.pc-summary-bags{font-weight:500;color:var(--gn-m)}
.pc-summary-bags.zero{color:var(--hi);font-weight:400}
.pc-warn-box{background:var(--am-bg);color:var(--am);border-radius:var(--r);padding:12px 14px;font-size:12px;margin-bottom:14px;line-height:1.5}
@media(min-width:540px){.metrics{grid-template-columns:repeat(4,1fr)}.flavor-grid{grid-template-columns:repeat(3,1fr)}}
body .visibility-row{display:flex;gap:12px;align-items:center;min-height:56px;padding:12px 0;border-bottom:1px solid var(--bdr)}body .visibility-row input{width:24px;height:24px;accent-color:#e8be35}body .visibility-row small{display:block;font-size:13px;margin-top:4px;color:var(--mu)}
body .planning-row{display:grid;grid-template-columns:minmax(140px,2fr) 1fr 1fr;gap:12px;align-items:center;padding:12px 0;border-bottom:1px solid var(--bdr)}
body .planning-row label{display:flex;flex-direction:column;gap:6px;font-size:14px}
body .planning-row input,body .planning-row select{width:100%;min-height:48px;padding:10px;border:1px solid var(--bdr2);border-radius:8px;font:inherit;background:var(--surf);color:var(--tx)}
body .plan-editor .sub-btn{margin-top:16px}
.size-pick{border:1px solid var(--bdr2);border-radius:12px;background:var(--surf);padding:14px 16px;margin-bottom:12px}
.size-pick>span{display:block;font-weight:600;margin-bottom:10px}
.size-pick>div{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}
.size-btn{display:flex;flex-direction:column;align-items:center;gap:2px;min-height:60px;border:1px solid var(--bdr2);border-radius:10px;background:var(--surf);color:var(--tx);font:inherit;cursor:pointer;padding:8px}
.size-btn strong{font-size:22px}
.size-btn small{font-size:13px;color:var(--mu)}
.size-btn.on{border:2px solid var(--gn);background:#EAF3DE}
.size-btn.on small{color:var(--gn)}
.sos-time{font-size:16px}
.plan-card .planning-row{grid-template-columns:1fr 1fr;border-bottom:0;padding:4px 0 8px}
@media(max-width:539px){body .planning-row{grid-template-columns:1fr 1fr}body .planning-row strong{grid-column:1/-1}}
/* Additive sizing/layout only: bake arithmetic and bulk controls are unchanged. */
html body{font-family:'Mulish',sans-serif;font-size:16px}
body .shell{max-width:1280px;padding-bottom:48px}
body .topbar h1,body .form-hdr h2,body h2,body h3,body .brand h1{font-family:'Patrick Hand SC',sans-serif;font-weight:bold}
body .topbar h1{font-size:28px}body .form-hdr h2,body h2{font-size:30px}body h3{font-size:24px}
body .topbar-role,body .topbar-date{font-size:13px;color:var(--mu)}
body .section-nav{position:sticky;top:63px;z-index:9;display:flex;gap:8px;padding:10px 16px;background:var(--bg);border-bottom:1px solid var(--bdr)}
body button,body input,body select{font-family:'Mulish',sans-serif}
body .section-nav button{flex:1;min-height:48px;padding:8px;border:1px solid var(--bdr2);background:var(--surf);color:var(--tx);border-radius:8px;font-size:16px;font-weight:700}
body .section-nav button.active,body .sub-btn,body .nav-btn.active{background:#e8be35;color:#262626;border-color:#e8be35}
body .q-btn{width:46px;height:46px;font-size:22px}body .q-val{font-family:'Mulish',sans-serif;font-size:18px;min-width:40px}
body .nav{padding:0 0 16px;flex-wrap:wrap;overflow:visible}
body .nav-btn{min-height:44px;font-size:14px;letter-spacing:0;text-transform:none;white-space:normal;padding:8px 12px}
body .sec-btn,body .sub-btn{min-height:48px;font-size:16px;flex:initial;padding:12px 16px}
body .action-row .sub-btn{flex:2}body .action-row .sec-btn{flex:1}
body .form-hdr p,body .help{font-size:16px;line-height:1.55;color:var(--mu);margin:8px 0 16px}
body .f-chip{min-height:56px;text-align:left;font-size:16px;color:var(--tx)}body .chip-lbl{font-size:16px}
body .step-item,body .step-lbl{font-size:14px}body .step-num{width:28px;height:28px;font-size:14px}
body .fb-name,body .bf-name{font-size:17px}body .fb-tot{font-size:14px}
body .oz-lbl{font-size:15px;width:52px}body .oz-conv{font-size:17px;min-width:88px}
body .oz-row input{font-size:18px!important;min-height:48px}body .oz-row{gap:8px}
body .sum-row{font-size:16px}body .sum-warn{font-size:15px;line-height:1.5}
body .draft-note{font-size:14px;padding:12px;border-left:3px solid #e8be35;background:var(--surf2);margin-bottom:16px;line-height:1.5}
body .read-status{padding:12px;background:var(--surf2);border-radius:8px;margin-bottom:14px;font-size:14px;line-height:1.5}
body .read-status button{margin-top:8px;background:var(--surf);font-size:14px}
body .feed-status{font-size:14px;line-height:1.6;margin-bottom:16px}
body .plan-card,body .receipt{border:1px solid var(--bdr2);border-radius:12px;background:var(--surf);padding:16px;margin-bottom:12px;overflow-wrap:anywhere}
body .plan-name{display:flex;align-items:center;gap:10px;justify-content:space-between;margin-bottom:12px;flex-wrap:wrap}
body .plan-numbers{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px;margin-bottom:12px}
body .plan-numbers span{display:block;font-size:14px;color:var(--mu)}body .plan-numbers strong{display:block;font-size:23px;font-variant-numeric:tabular-nums;margin-top:4px}
body .badge{font-size:13px;white-space:normal}
body details summary{cursor:pointer;min-height:44px;padding:10px 0;font-size:15px}
body .package-details{font-size:14px;line-height:1.65}
body .notice{color:var(--co);background:var(--co-bg);padding:10px;border-radius:8px;font-size:15px;line-height:1.5;margin:8px 0}
body .receipt p,body .receipt li{font-size:15px;line-height:1.6;margin-bottom:8px}body .receipt ul{padding-left:20px}
body .receipt small{color:var(--mu);font-size:12px}body .recent-bakes h2{margin-bottom:10px}
body .running-row{padding:12px 0;border-bottom:1px solid var(--bdr)}body .running-row p{line-height:1.6;font-size:15px}
body .order-row{grid-template-columns:minmax(70px,1fr) minmax(0,2fr) auto;font-size:15px}
body [hidden]{display:none!important}body .kitchen-aside{margin-top:24px}
@media(min-width:850px){body .content{padding:24px}body .kitchen-layout{display:grid;grid-template-columns:minmax(0,1.4fr) minmax(0,1fr);gap:28px;align-items:start}body .kitchen-aside{margin-top:0;position:sticky;top:135px;max-height:calc(100vh - 150px);overflow-y:auto}body .dashboard-grid{display:grid;grid-template-columns:minmax(0,1.5fr) minmax(0,1fr);gap:28px;align-items:start}body .plan-numbers{grid-template-columns:repeat(4,minmax(0,1fr))}}
@media(max-width:400px){body .oz-row{flex-wrap:wrap}body .oz-conv{margin-left:auto}body .section-nav{gap:4px;padding:8px}body .section-nav button{font-size:14px;padding:6px}body .step-item{gap:4px}body .step-sep{margin:0 4px}body .topbar-date{display:none}}
body .content p,body .content label{font-size:16px!important}
body .content button{min-height:44px}
body .content button:not(.q-btn):not(.f-chip){font-size:15px!important}
body .ab-lbl{font-size:14px}body .chip-lbl{color:var(--tx)}
.today-mode{background:#285f39;min-height:100svh}
.today-mode .form-hdr{display:none}
.today-mode .nav-btn{background:transparent;color:#fff;border:1px solid rgba(255,255,255,0.55)}
.today-mode .nav-btn.active{background:#e8be35;color:#262626;border-color:#e8be35}
.today{display:grid;gap:12px}
.today-mode .panel,.today-mode .plan-card,.today-mode .receipt,.today-mode .read-status,.today-mode .size-pick{--bg:#faf9f6;--surf:#fff;--surf2:#f4f3ef;--bdr:rgba(0,0,0,0.08);--bdr2:rgba(0,0,0,0.15);--tx:#1a1a18;--mu:#6b6b65;--gn:#3B6D11;--gn-bg:#EAF3DE;--am:#854F0B;--am-bg:#FAEEDA;--co:#993C1D;--co-bg:#FAECE7;background:#faf9f6;color:#262626;border:0;border-radius:12px}
.today-mode .plan-editor{background:transparent;padding:0;border:0}
.today-mode .plan-editor>h3,.today-mode .recent-bakes>h2{color:#fff}
.today-mode .t-hello{margin-bottom:12px}
.today-mode .read-status{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px 12px;padding:10px 14px}
.today-mode .read-status .sos-time{margin:0;font-size:15px}
.today-mode .read-status .sec-btn{flex:0 0 auto;color:#262626;border-color:rgba(0,0,0,0.2)}
.today-mode .read-status .notice{flex-basis:100%;margin:0}
.today-mode .panel .help,.today-mode .receipt .help{margin:4px 0 8px}
.today-mode>.notice,.today-mode section>.notice{margin:0 0 12px}
.today .t-hello{color:#fff;font-size:28px;margin:2px 0 2px}
.t-card{background:#faf9f6;color:#262626;border-radius:12px;padding:14px 16px}
.t-head{display:flex;justify-content:space-between;align-items:baseline;gap:8px;margin-bottom:8px}
.t-head h3{font-size:22px;color:#262626}
.t-head small{font-size:12px;color:#6b6b65}
.t-row{display:flex;align-items:baseline;gap:12px;padding:9px 0;border-bottom:1px solid rgba(0,0,0,0.08);font-size:15px}
.t-row:last-of-type{border-bottom:0}
.t-day{min-width:64px}
.t-main{flex:1;font-weight:600}
.t-side{color:#6b6b65;font-size:13px;text-align:right}
.t-fig{display:block;font-weight:400;color:#4a4a44;font-size:13px;margin-top:2px}
.t-sum{margin-top:10px;padding-top:10px;border-top:1px solid rgba(0,0,0,0.08);font-size:14px;line-height:1.5}
.t-sum p{margin:0 0 6px}
.t-today{background:rgba(232,190,53,0.18);margin:0 -8px;padding:9px 8px;border-radius:8px}
.t-muted{color:#6b6b65;font-size:14px;line-height:1.5}
.t-pair{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:12px}
.t-link{background:none;border:0;color:#bf972b;font-weight:700;font-size:14px;padding:8px 0 0;cursor:pointer;min-height:0!important}
.t-bake{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:12px;margin-top:10px}
.t-gold{background:#e8be35;color:#262626;border:0;border-radius:999px;padding:12px 20px;font-weight:800;font-size:15px;cursor:pointer}
.t-last{display:flex;flex-direction:column;align-items:flex-end;gap:4px;font-size:14px;font-weight:600}
.t-pill{border-radius:999px;padding:3px 10px;font-size:12px;font-weight:700;background:#f4f3ef;color:#6b6b65}
.t-pill.t-ok{background:#EAF3DE;color:#3B6D11}
.t-mail{display:flex;flex-direction:column;gap:2px;padding:10px 0;border-bottom:1px solid rgba(0,0,0,0.08);text-decoration:none;color:#262626}
.t-mail:last-of-type{border-bottom:0}
.t-mail-top{display:flex;justify-content:space-between;gap:10px}
.t-mail-subj{font-size:15px}
.t-mail-snip{font-size:14px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.t-fu-note{font-size:15px;white-space:pre-wrap;margin-bottom:8px}
.t-fu-btns{display:flex;gap:10px;flex-wrap:wrap;margin-top:8px}
.t-plain{background:#fff;color:#262626;border:1px solid #d8d4c8;border-radius:999px;padding:10px 16px;font-weight:700;font-size:14px;cursor:pointer}
.t-fu-text{width:100%;font-size:16px;padding:10px 12px;border:1px solid #d8d4c8;border-radius:10px;font-family:inherit;resize:vertical}
.t-fu-row{display:flex;align-items:center;gap:10px;padding:10px 0;border-bottom:1px solid rgba(0,0,0,0.08)}
.t-fu-row:last-of-type{border-bottom:0}
.t-fu-open{flex:1;display:flex;flex-direction:column;gap:2px;text-align:left;background:none;border:0;font:inherit;color:#262626;cursor:pointer;padding:0}
.t-fu-open:disabled{cursor:default}
.t-note{padding:9px 0;border-bottom:1px solid rgba(0,0,0,0.08)}
.t-note:last-of-type{border-bottom:0}
.t-note p{font-size:15px;white-space:pre-wrap;margin-top:2px}
.t-person{display:flex;justify-content:space-between;align-items:center;gap:10px;padding:9px 0;border-bottom:1px solid rgba(0,0,0,0.08);font-size:15px}
.t-person a{color:#2d6a3f;word-break:break-all}
.t-pform{display:flex;flex-direction:column;gap:8px;margin-top:8px}
.t-boxed{border:1px solid #d8d4c8}
.t-search{width:100%;font-size:16px;padding:12px 14px;border-radius:10px;border:0;font-family:inherit}
.t-shop{display:flex;justify-content:space-between;align-items:center;gap:12px;width:100%;text-align:left;background:none;border:0;border-bottom:1px solid rgba(0,0,0,0.08);padding:12px 0;font:inherit;color:#262626;cursor:pointer}
.t-shop:last-child{border-bottom:0}
.t-shop-name{display:flex;flex-direction:column;gap:2px}
.t-shop-name small{color:#6b6b65;font-size:13px}
.t-back{background:none;border:0;color:#fff;font-weight:700;font-size:15px;padding:4px 0;cursor:pointer;text-align:left}
.t-where{color:#e8f0ea;margin-top:-8px}
.t-facts{display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:10px}
.t-facts div{display:flex;flex-direction:column;gap:2px}
.pj-top{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:flex-end;gap:10px 24px}
.pj-tally{display:flex;gap:20px;flex-wrap:wrap}
.pj-tally div{line-height:1.1;display:flex;flex-direction:column}
.pj-tally b{font-size:30px;color:#e8be35}
.pj-tally span{font-size:14px;color:#e6efe8}
.pj-bar{display:flex;flex-wrap:wrap;gap:8px}
.pj-bar button{font-weight:700;font-size:15px;min-height:44px;padding:0 16px;border-radius:22px;border:1.5px solid rgba(255,255,255,0.45);background:transparent;color:#fff;cursor:pointer}
.pj-bar button[aria-pressed=true]{background:#fff;color:#1d4429;border-color:#fff}
.pj-bar .pj-me{margin-left:auto}
.pj-bar .pj-me[aria-pressed=true]{background:#e8be35;color:#262626;border-color:#e8be35}
.pj-key{display:flex;flex-wrap:wrap;gap:6px 16px;align-items:center;font-size:14px;color:#e6efe8}
.pj-key i{display:inline-block;width:16px;height:16px;border-radius:4px;vertical-align:-3px;margin-right:6px;border:1.5px solid}
.pj-k1{background:#e1ebfa;border-color:#b6cdee}.pj-k2{background:#fbefc6;border-color:#ead38a}.pj-k3{background:#dcf0df;border-color:#a9d5b1}
.pj-groups{display:flex;flex-direction:column;gap:10px}
.pj-group{border-bottom:1px solid rgba(255,255,255,0.25)}
.pj-group>summary{list-style:none;cursor:pointer;display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 10px;padding:10px 0 12px;min-height:44px;color:#fff}
.pj-group>summary::-webkit-details-marker{display:none}
.pj-group>summary::before{content:"▸";font-size:18px;width:16px;color:#e8be35;transition:transform 0.15s}
.pj-group[open]>summary::before{transform:rotate(90deg)}
.pj-gname{font-size:22px;font-weight:800}
.pj-group>summary small{font-size:15px;color:#e6efe8;font-weight:700}
.pj-group>summary .pj-what{flex-basis:100%;margin:0 0 0 26px;font-size:14px;color:#e6efe8}
.pj-cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:12px;align-items:start;padding:0 0 16px}
.pj-card{background:#fff;color:#262626;border:1px solid #e6e2d6;border-radius:6px 6px 10px 10px;padding:14px;box-shadow:0 3px 10px rgba(0,0,0,0.12)}
.pj-card.pj-c1{background:#e1ebfa;border-color:#b6cdee}.pj-card.pj-c2{background:#fbefc6;border-color:#ead38a}.pj-card.pj-c3{background:#dcf0df;border-color:#a9d5b1}
.pj-card h3{margin:0 0 6px;font-size:16px;line-height:1.3;font-weight:800;color:#262626}
.pj-card p{margin:0;font-size:14.5px;line-height:1.45}
.pj-card .pj-wait strong{color:#1d4429}
.pj-meta{display:flex;flex-wrap:wrap;gap:6px 10px;align-items:center;margin-top:10px;font-size:13px;color:#565656}
.pj-near{font-weight:700;color:#262626}
.pj-biz{font-weight:800}
.pj-jc{color:#b8861a}.pj-mf{color:#a3367a}.pj-tc{color:#2f5fa8}.pj-ct,.pj-xx{color:#6b6b6b}
.pj-tag{display:inline-block;font-weight:800;font-size:12.5px;padding:2px 9px;border-radius:10px;white-space:nowrap}
.pj-you{background:#e8be35;color:#262626;box-shadow:0 0 0 1.5px #262626 inset}
.pj-oth{background:#e9ecef;color:#262626;white-space:normal}
.pj-wk{background:#dcefe1;color:#1d4429}
.pj-where{font-size:12.5px;color:#565656;margin-top:6px;overflow-wrap:anywhere}
.pj-empty{font-size:14px;color:#e6efe8;padding:6px 2px;margin:0}
.pj-note{font-size:13px;color:#e6efe8;margin:0}
@media(max-width:600px){.pj-cards{grid-template-columns:minmax(0,1fr)}.pj-bar .pj-me{margin-left:0}}
.t-facts span{color:#6b6b65;font-size:13px}
.t-facts strong{font-size:17px}
.t-top{margin-top:10px}
.t-order{padding:10px 0;border-bottom:1px solid rgba(0,0,0,0.08)}
.t-order:last-child{border-bottom:0}
.t-order-top{display:flex;justify-content:space-between;gap:10px;margin-bottom:2px}
.to-bad{background:#FCEBEB;color:#A32D2D}
.to-msg{background:#FCEBEB;color:#A32D2D;border-radius:8px;padding:8px 10px;font-size:14px;margin:6px 0 0}
.to-hint{margin:0 0 6px}
.to-test{background:#FAEEDA;color:#7a4b00;border-radius:10px;padding:10px 12px;font-size:15px;font-weight:600;margin:0 0 10px}
.to-newbtn{margin:10px 0 0;width:100%}
.to-form{display:grid;gap:12px}
.to-field{width:100%;font:inherit;font-size:16px;padding:10px;border-radius:8px;border:1px solid rgba(0,0,0,0.2);font-weight:400;background:#fff;box-sizing:border-box}
.to-row3{display:grid;grid-template-columns:2fr 1fr 1fr;gap:10px}
.to-next{width:100%}
.to-sub{color:rgba(255,255,255,0.9);margin:0 0 10px;font-size:15px}
.to-flavor{display:grid;gap:6px;padding:10px 0;border-bottom:1px solid rgba(0,0,0,0.08)}
.to-name{font-size:16px}
.to-sizes{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:8px}
.to-size{display:grid;gap:6px;background:#fff;border:1px solid rgba(0,0,0,0.12);border-radius:10px;padding:8px}
.to-on{border:2px solid #3B6D11;background:#f3f8ec}
.to-size-top{display:flex;justify-content:space-between;align-items:baseline;gap:6px;font-weight:700;font-size:15px}
.to-size-top small{font-weight:400;color:#6b6b65;font-size:13px}
.to-step{display:grid;grid-template-columns:44px 1fr 44px;gap:6px;align-items:center}
.to-step button{height:44px;border-radius:8px;border:1px solid rgba(0,0,0,0.2);background:#faf9f6;font-size:22px;font-weight:700;color:#262626;cursor:pointer}
.to-step button:disabled{opacity:0.35}
.to-step input{height:44px;width:100%;min-width:0;text-align:center;font-size:18px;font-weight:700;border-radius:8px;border:1px solid rgba(0,0,0,0.2);font-family:inherit;color:#262626;background:#fff}
.to-case{color:#3B6D11;font-weight:700;font-size:13px}
.to-typed{display:flex;align-items:center;gap:6px;font-size:14px;font-weight:600}
.to-typed input{width:80px;padding:6px 8px;font-size:16px;border:1px solid #c9b98a;border-radius:8px}
.to-note{width:100%;font:inherit;font-size:16px;padding:10px;border-radius:8px;border:1px solid rgba(0,0,0,0.2);font-weight:400}
.to-page{padding-bottom:110px}
.to-bar{position:sticky;bottom:0;background:#262626;color:#fff;border-radius:12px;padding:12px 14px;display:grid;gap:8px;box-shadow:0 -4px 18px rgba(0,0,0,0.25);z-index:20}
.to-start{display:flex;flex-wrap:wrap;gap:8px}
.to-start .t-gold:disabled{opacity:0.45}
.to-quick-btns{display:flex;gap:12px;align-items:center;margin-top:8px}
.to-bar-row{display:flex;justify-content:space-between;align-items:center;gap:12px}
.to-bar-row span{display:flex;flex-direction:column;font-size:18px}
.to-bar-row small{color:#cfcfc8;font-size:13px}
.to-bar .t-gold:disabled{opacity:0.45}

.pl-bar{display:flex;flex-wrap:wrap;justify-content:space-between;gap:10px;align-items:center}
.pl-seg,.pl-nav{display:flex;gap:4px;background:rgba(255,255,255,0.12);padding:4px;border-radius:999px}
.pl-seg button,.pl-nav button{background:transparent;border:0;color:#fff;font-weight:700;font-size:15px;padding:8px 16px;border-radius:999px;cursor:pointer;min-height:40px!important}
.pl-seg button.on{background:#e8be35;color:#262626}
.area-switch{margin:0 0 12px}
.order-group{font-size:20px;margin:14px 0 4px}
.area-settings{margin-top:16px}
.area-settings .panel{margin-top:8px}
.helper-links{color:rgba(255,255,255,0.75);font-size:14px;text-align:center;padding:32px 0 12px}
.helper-links .t-link{font-size:14px;padding:0 4px}
.recipe-line{margin:10px 0 4px}
.recipe-btn{display:inline-block;background:#e8be35;color:#262626;border-radius:999px;padding:8px 16px;font-weight:700;font-size:15px;text-decoration:none;line-height:1.3}
.recipe-off{background:#ecebe6;color:#6b6b65;font-weight:600}
.recipe-row{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:center;gap:8px;padding:10px 0;border-bottom:1px solid rgba(0,0,0,0.08)}
.recipe-sizes{display:flex;flex-wrap:wrap;gap:6px}
.recipe-sizes .recipe-btn{padding:6px 14px;font-size:14px}
.sup-row{display:flex;justify-content:space-between;align-items:center;gap:10px;padding:10px 0;border-bottom:1px solid rgba(0,0,0,0.08)}
.sup-name{display:flex;flex-direction:column;min-width:0;gap:2px}
.sup-name small{color:#6b6b65;font-size:13px}
.sup-acts{display:flex;align-items:center;gap:12px;flex-shrink:0}
.sup-low{border:1px solid rgba(0,0,0,0.2);background:#fff;color:#262626;border-radius:999px;padding:8px 14px;font-weight:700;font-size:14px;cursor:pointer}
.sup-low.on{background:#e8be35;border-color:#e8be35}
.sup-hide{padding:0!important;font-size:14px}
.sup-hidden summary{cursor:pointer;font-weight:700;padding:4px 0}
.sup-recipal{color:rgba(255,255,255,0.85);font-size:15px;margin:0 0 4px}
.pl-nav button{min-width:44px}
.pl-range{color:#fff;font-size:18px;font-weight:700;margin:2px 0}
.pl-note{background:#FAEEDA;color:#854F0B;border-radius:10px;padding:10px 12px;font-size:14px;margin:8px 0 0}
.pl-note-dark{margin:0}
.pl-saved{background:#EAF3DE;color:#3B6D11;border-radius:10px;padding:10px 12px;font-size:15px;font-weight:600;margin:0}
.pl-grid{display:grid;gap:8px}
.pl-loading{opacity:0.55}
.pl-week{grid-template-columns:1fr}
.pl-day{background:#faf9f6;color:#262626;border-radius:12px;padding:10px 12px;display:flex;flex-direction:column;gap:6px;min-width:0}
.pl-week .pl-day{flex-direction:row;flex-wrap:wrap;align-items:center}
.pl-week .pl-date{min-width:110px}
.pl-date{font-size:15px}.pl-date span{color:#6b6b65}
.pl-today{box-shadow:inset 0 0 0 3px #e8be35}
.pl-blocked{background:#fdf3e1}
.pl-other{opacity:0.45}
.pl-empty{color:#9a9a94;font-size:14px;margin:0}
.pl-night,.pl-event{display:flex;flex-direction:column;align-items:flex-start;gap:1px;border-radius:8px;padding:8px 10px;font:inherit;font-size:15px;font-weight:700;text-align:left;min-width:0;max-width:100%}
.pl-night span,.pl-event span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:100%}
.pl-night small,.pl-event small{font-weight:500;font-size:12px;opacity:0.85}
.pl-night{cursor:pointer;min-height:0!important}
.pl-planned{background:#3B6D11;color:#fff;border:2px solid #3B6D11}
.pl-open{background:#fff;color:#3B6D11;border:2px dashed #3B6D11}
.pl-nobake{background:#e4e3df;color:#6b6b65;border:2px solid #e4e3df;text-decoration:line-through}
.pl-event{background:#e8a33d;color:#3d2600;border:2px solid #e8a33d}
.pl-key{display:flex;flex-wrap:wrap;gap:8px;margin:4px 0 0}
.pl-k{font-size:13px;font-weight:700;border-radius:999px;padding:4px 10px}
.pl-k.pl-ev{background:#e8a33d;color:#3d2600}
.pl-month{grid-template-columns:repeat(7,minmax(0,1fr));gap:4px}
.pl-dow{color:#fff;font-weight:700;font-size:13px;text-align:center}
.pl-month .pl-day{padding:6px;min-height:92px;gap:4px;border-radius:8px}
.pl-month .pl-night,.pl-month .pl-event{font-size:12px;padding:3px 5px;border-radius:5px;width:100%}
.pl-month .pl-date{font-size:13px}
.pl-hidden{justify-self:start;background:transparent;border:0;color:#e8f0ea;text-decoration:underline;font-size:14px;padding:4px 0;cursor:pointer;min-height:0!important}
.pl-drag{-webkit-user-select:none;user-select:none;-webkit-touch-callout:none;cursor:grab}
.pl-target{box-shadow:inset 0 0 0 2px #3B6D11}
.pl-over{background:#EAF3DE;box-shadow:inset 0 0 0 3px #3B6D11}
.pl-ghost{position:fixed;transform:translate(-50%,-120%);background:#3B6D11;color:#fff;font-weight:700;font-size:15px;padding:8px 12px;border-radius:8px;pointer-events:none;z-index:60;box-shadow:0 6px 18px rgba(0,0,0,0.3);white-space:nowrap}
.pl-tip{color:#e8f0ea;font-size:14px;margin:0}
.pl-undo{margin-left:10px;background:#fff;color:#3B6D11;border:1px solid #3B6D11;border-radius:999px;padding:2px 12px;font-weight:700;font-size:14px;cursor:pointer;min-height:0!important}
.pl-suggest{background:#f1f0ec;color:#55554f;border:2px dashed #9a9a94}
.pl-night em{font-style:normal;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.5px;color:#7a7a74}
.pl-ghost-ev{background:#e8a33d;color:#3d2600}
.pl-sheet{position:fixed;inset:0;background:rgba(0,0,0,0.45);display:flex;align-items:flex-end;justify-content:center;z-index:50;padding:12px}
.pl-sheet-box{background:#faf9f6;color:#262626;border-radius:16px;padding:16px;width:100%;max-width:520px;display:grid;gap:10px;max-height:90svh;overflow:auto}
.pl-x{background:none;border:0;font-size:20px;cursor:pointer;color:#262626;min-height:0!important}
.pl-label{display:grid;gap:4px;font-weight:700;font-size:15px}
.pl-label select{font-size:16px;padding:10px;border-radius:10px;border:1px solid rgba(0,0,0,0.2);background:#fff;font-family:inherit}
.pl-actions{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
.pl-size{display:flex;gap:8px}
.pl-size button{flex:1;background:#fff;color:#262626;border:1px solid rgba(0,0,0,0.2);border-radius:999px;padding:10px 0;font-weight:700;font-size:17px;cursor:pointer;min-height:44px}
.pl-size button.on{background:#e8be35;border-color:#e8be35}
.pl-plain{background:#fff;color:#262626;border:1px solid rgba(0,0,0,0.2);border-radius:999px;padding:10px 16px;font-weight:700;font-size:15px;cursor:pointer}
.pl-actions button:disabled{opacity:0.5;cursor:default}
/* Dec 16 practice copy */
.t-record{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px 16px}
.t-record .t-hello{margin:0}
.t-record .t-last{align-items:flex-start;color:#fff}
.t-top>.t-card{min-height:320px}
.t-tap{width:100%;background:none;border:0;border-bottom:1px solid rgba(0,0,0,0.08);font:inherit;color:#262626;text-align:left;cursor:pointer}
button.t-row.t-tap:last-of-type{border-bottom:0}
.t-size{display:block;font-style:normal;font-weight:700;color:#bf972b;font-size:13px;margin-top:2px;white-space:nowrap}
.t-saved{background:#EAF3DE;color:#3B6D11;border-radius:10px;padding:8px 10px;font-size:14px;font-weight:600;margin:0 0 6px}
.t-counts{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;margin-bottom:6px}
.t-counts button{display:flex;flex-direction:column;align-items:flex-start;gap:2px;background:#f1efe6;border:0;border-radius:10px;padding:10px;font:inherit;color:#262626;cursor:pointer;text-align:left}
.t-counts b{font-size:26px;line-height:1;color:#1d4429}
.t-counts span{font-size:13px;color:#4a4a44}
.t-sub{font-size:13px;font-weight:700;color:#6b6b65;text-transform:uppercase;letter-spacing:0.4px;margin:10px 0 2px}
.t-pj{display:flex;flex-direction:column;gap:2px;width:100%;background:none;border:0;border-bottom:1px solid rgba(0,0,0,0.08);padding:9px 0;font:inherit;color:#262626;text-align:left;cursor:pointer}
.t-pj span{font-size:13px;color:#4a4a44;line-height:1.4}
.t-red{color:#b3261e!important}
.fill-row{border-bottom:1px solid rgba(0,0,0,0.08);padding:10px 0}
.sc-tiles{display:flex;flex-wrap:wrap;gap:6px;margin-top:4px}
.sc-tile{background:#f6f1e3;border-radius:8px;padding:4px 10px;min-width:64px;display:flex;flex-direction:column;align-items:center}
.sc-tile small{font-size:12px;color:#6b6b65;font-weight:700}
.sc-tile b{font-size:18px;color:#262626}
.sc-tile.sc-gold{background:#f7e3a3}
.sc-tile.sc-neg b{color:#993C1D}
.sc-all{color:#fff}
.fill-cards{margin-bottom:12px}
.fill-card .pc-head{gap:6px}
.fill-card .fill-top{width:100%}
.fill-ship{display:flex;align-items:center;gap:6px;font-size:14px;color:#4a4a44;padding-left:32px}
.fill-ship b{color:#262626}
.fill-wide{grid-column:1/-1}
.fill-group{color:#fff;font-size:16px;font-weight:800;margin:14px 0 6px}
.fill-cards{align-items:stretch!important}
.fill-shortn{color:#854F0B;font-weight:700}
@media(min-width:900px){.sh-cards{grid-template-columns:repeat(2,minmax(0,1fr))}.sh-list .sh-cards{grid-template-columns:minmax(0,1fr)}}
.fill-lines p{display:flex;justify-content:space-between;gap:12px;margin:0;padding:4px 0;border-bottom:1px solid rgba(0,0,0,0.06);font-size:14px}
.phone-nav,.phone-more{display:none}
@media(max-width:699px){
.today-mode>.nav{display:none}
.content.today-mode{padding-bottom:calc(84px + env(safe-area-inset-bottom))}
.phone-nav{display:flex;position:fixed;left:0;right:0;bottom:0;z-index:40;background:#1f4a2c;padding:6px 6px calc(6px + env(safe-area-inset-bottom));gap:4px;box-shadow:0 -2px 10px rgba(0,0,0,0.25)}
.phone-nav button{flex:1;min-height:52px;border:0;border-radius:10px;background:transparent;color:#fff;font-weight:700;font-size:15px;cursor:pointer}
.phone-nav button.on{background:#e8be35;color:#262626}
.phone-more{display:grid;position:fixed;right:8px;bottom:calc(72px + env(safe-area-inset-bottom));z-index:41;background:#faf9f6;border-radius:12px;padding:6px;gap:4px;box-shadow:0 6px 20px rgba(0,0,0,0.3);min-width:160px}
.phone-more button{min-height:48px;border:0;border-radius:8px;background:transparent;font-weight:700;font-size:16px;color:#262626;text-align:left;padding:0 14px;cursor:pointer}
.phone-more button.on{background:#e8be35}
.to-bar{bottom:calc(70px + env(safe-area-inset-bottom))}
.cnt-save{bottom:calc(74px + env(safe-area-inset-bottom))}
}
.fill-top{display:flex;align-items:center;gap:10px}
.fill-top .t-shop-name{flex:1}
.fill-pos{font-weight:800;color:#285f39;min-width:22px}
.fill-tag{font-size:13px;font-weight:700;border-radius:999px;padding:4px 10px;white-space:nowrap}
.fill-ready{background:#285f39;color:#fff}
.fill-partly{background:#e8be35;color:#262626}
.fill-bake{background:#e9e4d6;color:#262626}
.fill-unchecked,.fill-unread{background:#fff;border:1px solid #d8d4c8;color:#6b6b65}
.fill-short{margin:6px 0 0 32px}
.fill-inline{margin-left:8px;text-transform:none;letter-spacing:0}
.t-urgent{background:#b3261e;color:#fff;border-radius:999px;padding:2px 10px;font-size:12px;font-weight:700}
.cnt-row{align-items:flex-start}
.cnt-box{width:110px;flex-shrink:0;border:1px solid rgba(0,0,0,0.25);border-radius:10px;padding:10px;font-size:16px;font-family:inherit}
.cnt-save{position:sticky;bottom:10px;display:flex;justify-content:flex-end;padding:8px 0;z-index:5}
.cnt-save .sup-low{font-size:16px;padding:12px 22px;box-shadow:0 2px 8px rgba(0,0,0,0.18)}
.cnt-inv h3{margin:0}
.cnt-match{display:flex;flex-direction:column;gap:6px;min-width:180px;max-width:260px}
.cnt-match select,.cnt-match input{font:inherit;font-size:15px;padding:8px;border:1px solid rgba(0,0,0,0.25);border-radius:8px}
.cnt-acts{display:flex;gap:14px;align-items:center;padding-top:10px}
.sup-low:disabled{opacity:.45;cursor:default}
.sup-urg.on{background:#b3261e;border-color:#b3261e;color:#fff}
.pc-tip{color:#e8f0ea;font-size:14px;margin:0 0 8px}
.pc-list{display:grid;grid-template-columns:minmax(0,1fr);gap:8px;margin-bottom:12px}
@media(min-width:900px){.pc-list{grid-template-columns:repeat(2,minmax(0,1fr));align-items:start}}
.pc-line{background:#fff;color:#262626;border-radius:10px;padding:8px 12px;border-left:5px solid #d9d6cc}
.pc-line.pc-need{border-left-color:#e8be35}
.pc-head{display:flex;flex-direction:column;gap:2px;width:100%;background:none;border:0;padding:2px 0;font:inherit;color:#262626;text-align:left;cursor:pointer;min-height:0!important}
.pc-name{display:flex;align-items:center;gap:8px;font-size:16px}
.pc-chev{margin-left:auto;color:#9a9a94;font-size:13px}
.pc-warn{background:#FAEEDA;color:#854F0B;border-radius:999px;width:20px;height:20px;display:inline-flex;align-items:center;justify-content:center;font-weight:800;font-size:13px}
.pc-nums{display:flex;flex-wrap:wrap;gap:4px 14px;font-size:13px;color:#4a4a44}
.pc-nums b{color:#262626}
.pc-ctrl{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px;margin-top:6px}
.pc-ctrl .recipe-line{margin:0}
.pc-ctrl .recipe-btn{padding:6px 12px;font-size:14px}
.pc-size{display:flex;align-items:center;gap:6px;font-size:13px;font-weight:700;color:#4a4a44}
.pc-size select,.pc-size input{font-size:15px;padding:6px 8px;border-radius:8px;border:1px solid rgba(0,0,0,0.2);background:#fff;font-family:inherit;max-width:150px}
.pc-more{border-top:1px solid rgba(0,0,0,0.08);margin-top:8px;padding-top:8px;display:grid;gap:8px}
.pc-planned{display:flex;align-items:center;gap:8px;font-size:14px;font-weight:700}
.pc-planned input{width:90px;font-size:15px;padding:6px 8px;border-radius:8px;border:1px solid rgba(0,0,0,0.2)}
.pl-chip-target{outline:2px dashed #e8be35;outline-offset:1px}
.pl-chip-over{outline:3px solid #e8be35;outline-offset:1px}
.pl-lifted{opacity:0.45}
.pj-switch .area-switch{margin:0}
.dev-group{display:grid;gap:8px}
.dev-title{color:#fff;font-size:18px}.dev-title small{color:#e6efe8;font-weight:500}
.dev-stage{font-weight:700;color:#1d4429}
.dev-btn{margin-top:10px;font-size:14px;padding:6px 14px}
@media(min-width:700px){.pl-week{grid-template-columns:repeat(7,minmax(0,1fr));gap:6px}.pl-week .pl-day{flex-direction:column;align-items:stretch;min-height:220px}.pl-week .pl-date{min-width:0}.pl-week .pl-night,.pl-week .pl-event{width:100%}.pl-sheet{align-items:center}}
@media(max-width:699px){.pl-month .pl-night span,.pl-month .pl-event span{font-size:10px}.pl-month .pl-day{min-height:70px;padding:4px}}
/* Dec 27 look update: thinner, softer index-style cards in Shop Book's own green, gold and cream */
.t-card{border:1px solid #d8d4c8;border-top:3px solid #e8be35;border-radius:8px;padding:10px 14px;box-shadow:none}
.t-head{align-items:center;margin-bottom:4px;gap:8px}
.t-head h3{font-size:17px;flex:1;margin:0;line-height:1.25}
.t-row{padding:7px 0;font-size:15px}
.t-mail{padding:7px 0}
.t-link{padding:6px 0 0}
.t-top>.t-card{min-height:0}
.t-pair{align-items:start}
.t-empty .t-head{margin:0}
.t-empty .t-link{padding:0}
.t-spot{width:36px;height:36px;object-fit:contain;flex:0 0 auto}
.t-counts button{padding:8px}
.t-counts b{font-size:22px}
.t-mail-wrap{display:flex;align-items:flex-start;gap:8px;border-bottom:1px solid rgba(0,0,0,0.08)}
.t-mail-wrap .t-mail{flex:1;border-bottom:0;min-width:0}
.t-mail-wrap:last-of-type{border-bottom:0}
.t-small{padding:6px 10px;font-size:12px;margin-top:8px;white-space:nowrap}
.sh-cards{display:grid;gap:6px}
.sh-card{display:flex;flex-direction:column;gap:2px;width:100%;text-align:left;background:#faf9f6;color:#262626;border:1px solid #d8d4c8;border-radius:8px;padding:9px 12px;font:inherit;cursor:pointer;min-height:0!important}
.sh-card.sh-on{border-color:#e8be35;box-shadow:inset 3px 0 0 #e8be35}
.sh-top{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:baseline;gap:2px 10px}
.sh-top strong{font-size:16px}
.sh-last{font-size:13px;font-weight:600;color:#4a4a44}
.sh-line{font-size:13px;color:#6b6b65}
.sh-tags{display:flex;gap:6px;margin-top:3px}
.sh-tag{font-style:normal;font-size:12px;font-weight:700;border-radius:999px;padding:2px 9px;background:#efe9d9;color:#262626}
.sh-tag.sh-open{background:#EAF3DE;color:#3B6D11}
.sh-split{display:grid;grid-template-columns:minmax(300px,2fr) 3fr;gap:16px;align-items:start}
.sh-detail{position:sticky;top:8px;max-height:calc(100svh - 16px);overflow:auto}

/* Dec 27 call: one line per project on Today, the two top boxes the same height */
.t-pjbox{display:flex;flex-direction:column}
.t-pjlist{display:flex;flex-direction:column;max-height:330px;overflow-y:auto}
.t-pjbox.pj-fit .t-pjlist{flex:1;min-height:0;max-height:none}
.t-pjline{display:block;width:100%;background:none;border:0;border-bottom:1px solid #d8d4c8;padding:7px 0;font:inherit;font-size:15px;color:#262626;text-align:left;cursor:pointer;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.t-pjline:last-child{border-bottom:0}
.t-pjfocus{color:#4a4a44}
.t-tunes{margin-top:6px}
.pj-sheet p{margin:6px 0;line-height:1.45}
.pj-sheet{max-height:85vh;overflow-y:auto}

/* Dec 27 call: the eye lands top left first, so Baking this week is the boldest box; clear gaps between boxes */
.t-top>.t-card:first-child{border-top:4px solid #285f39}
.t-top>.t-card:first-child .t-head h3{font-size:19px;font-weight:800;color:#1d4429}
.t-pair{gap:16px}
.t-pair+.t-pair{margin-top:16px}
.pck-row{display:flex;flex-wrap:wrap;align-items:center;gap:6px 14px;margin-top:4px}
.pck-flavor{display:block;font-size:16px}
.pck-step{display:flex;align-items:center;gap:6px;font-size:13px;color:#4a4a44}
.pck-ctl{display:flex;align-items:center;gap:4px}
.pck-ctl button{width:34px;height:34px;min-height:0!important;padding:0;border-radius:8px;border:1px solid #d9d6cc;background:#f5f3ec;font-size:18px;font-weight:700;color:#262626;text-align:center;cursor:pointer}
.pck-ctl input{width:48px;height:34px;text-align:center;font-size:16px;border:1px solid #d9d6cc;border-radius:8px;color:#262626;background:#fff}
.pck-total{margin:0;font-weight:700;color:#262626;font-size:14px}
.pck-saved{color:#e8f0ea;font-size:13px;margin:0 0 8px;opacity:.85}
.pck-bar{display:flex;flex-wrap:wrap;gap:10px;align-items:center;margin:10px 0}
.pck-bar .sec-btn{flex:0 0 auto;color:#e8f0ea;border-color:rgba(255,255,255,.35)}
.pck-pick{display:flex;flex-wrap:wrap;gap:8px;margin:8px 0}
.pck-chip{border:1px solid #d9d6cc;background:#fff;color:#262626;border-radius:999px;padding:6px 12px;min-height:0!important;font-size:15px;font-weight:600;text-align:center;cursor:pointer}
.pck-chip.on{background:#e8be35;border-color:#e8be35;font-weight:700}
.pck-why{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin-top:6px}
.pck-why input{flex:1 1 140px;min-width:120px;height:34px;border:1px solid #d9d6cc;border-radius:8px;padding:0 10px;font-size:15px;color:#262626}
.pck-why .pck-chip{padding:4px 10px;font-size:14px}
.pck-diff{margin:4px 0 0;color:#262626}
.pck-size{color:#6b6b64;font-size:14px}
.pck-confirm{background:#fff;color:#262626;border-radius:10px;padding:10px 12px;margin:10px 0}
.pck-confirm .sec-btn{color:#4a4a44;border-color:#d9d6cc}
/* Dec 31: section colors. Every card gets a raised edge on its left in its area's color (set in AREA_COLORS). */
.sb-area .t-card,.sb-area .panel,.sb-area .plan-card,.sb-area .receipt,.sb-area .size-pick,.sb-area .pc-line,.sb-area .sh-card{box-shadow:-5px 3px 0 0 var(--area)}
/* One edge per card: the selected shop keeps its gold outline only; Projects cards drop their old soft shadow; */
/* a plan section that only holds cards gets no edge of its own; In stock and order cards lose their gray side line, */
/* and a card that needs baking keeps its gold side line instead of the area color. */
.sb-area .sh-card.sh-on{box-shadow:-5px 3px 0 0 var(--area)}
.sb-area .pj-card{box-shadow:-5px 3px 0 0 var(--area)}
.sb-area .panel.plan-editor{box-shadow:none}
.sb-area .pc-line{border-left:0;padding-left:17px}
.sb-area .pc-line.pc-need{border-left:5px solid #e8be35;padding-left:12px;box-shadow:none}
.sb-area .area-switch .pl-seg button.on{position:relative}
.sb-area .area-switch .pl-seg button.on::after{content:"";position:absolute;left:14px;right:14px;bottom:-8px;height:3px;border-radius:2px;background:var(--area)}
.sb-area .area-switch{margin-bottom:16px}
.sb-area .pj-switch .area-switch{margin:0}
.sb-area .pj-switch{padding-bottom:10px}
`;

function Panel({title,dot,children}){
  return <div className="panel"><div className="panel-title"><span className="pdot" style={{background:dot}}/>{title}</div>{children}</div>;
}

function StepBar({steps,current}){
  return(
    <div className="step-bar">
      {steps.map((s,i)=>(
        <React.Fragment key={i}>
          {i>0&&<div className="step-sep"/>}
          <div className="step-item">
            <span className={`step-num ${i<current?"done":i===current?"active":"todo"}`}>{i<current?"✓":i+1}</span>
            <span className={`step-lbl${i===current?" active":""}`}>{s}</span>
          </div>
        </React.Fragment>
      ))}
    </div>
  );
}

function BakerForm({workspace}){
  const [draft]=useState(readDraft);
  const [step,setStep]=useState(draft.step||0);
  const [selected,setSelected]=useState(new Set((draft.selected||[]).filter(f=>KITCHEN_FLAVORS.includes(f))));
  const [fd,setFd]=useState(draft.fd||{});
  const [active,setActive]=useState(draft.active||null);
  const [draftError,setDraftError]=useState(draft.unreadable?'An unfinished entry could not be read. Keep this browser’s saved data and ask for recovery before entering another bake.':'');
  useEffect(()=>{
    if(draft.unreadable)return;
    try{writeDraft({step,selected:[...selected],fd,active});setDraftError('');}
    catch(e){setDraftError('This browser could not save your unfinished entry. Keep this page open until you submit.');}
  },[step,selected,fd,active]);
  const [status,setStatus]=useState(null);
  const [message,setMessage]=useState("");
  const [outbox,setOutbox]=useState(()=>{try{return pendingBake();}catch(e){return {invalid:true};}});
  const selFlavors=KITCHEN_FLAVORS.filter(f=>selected.has(f));

  function toggleFlavor(f){
    setSelected(s=>{const n=new Set(s);n.has(f)?n.delete(f):n.add(f);return n;});
    setFd(d=>d[f]?d:{...d,[f]:emptyFD()});
  }

  function setTotalOz(flavor,val){
    const oz=Math.max(0,val);
    setFd(d=>({...d,[flavor]:{...d[flavor],totalOz:oz,split:{s45:oz,s15:0,s450:0},size:undefined,sizeOk:false}}));
  }

  function setSplit(flavor,skey,val){
    setFd(d=>{
      const cur=d[flavor]||emptyFD();
      const newSplit={...cur.split,[skey]:Math.max(0,parseFloat(val)||0)};
      if(skey!=="s45"){
        const usedByLarger=(newSplit.s15||0)+(newSplit.s450||0)+(newSplit.s2||0);
        newSplit.s45=Math.max(0,parseFloat((cur.totalOz-usedByLarger).toFixed(2)));
      }
      return{...d,[flavor]:{...cur,split:newSplit}};
    });
  }

  function getAlloc(flavor){
    const data=fd[flavor]||emptyFD();
    const allocOz=parseFloat(kitchenSizes(flavor).reduce((s,sz)=>s+(data.split[sz.key]||0),0).toFixed(2));
    const rem=parseFloat((data.totalOz-allocOz).toFixed(2));
    const pct=data.totalOz>0?Math.min(100,Math.round(allocOz/data.totalOz*100)):0;
    return{allocOz,rem,pct,over:rem<-0.01,exact:Math.abs(rem)<0.01};
  }

  const fi=selFlavors.indexOf(active);
  const isLast=fi===selFlavors.length-1;

  function nextFlavor(){isLast?setStep(2):setActive(selFlavors[fi+1]);}
  function prevFlavor(){fi>0?setActive(selFlavors[fi-1]):setStep(0);}

  function getSummary(){
    let totOz=0,totBags={s45:0,s15:0,s450:0,s2:0},totRetail=0;const rems=[];const shortbreadPacks=[];
    selFlavors.forEach(f=>{
      const data=fd[f]||emptyFD();const comp=computeKitchenProduct(f,data);
      totOz+=data.totalOz;
      if(SHORTBREAD_PACKS[f])shortbreadPacks.push({flavor:f,count:comp.bags.s45});else kitchenSizes(f).forEach(sz=>{totBags[sz.key]+=comp.bags[sz.key];});
      totRetail+=comp.totalRetail;
      kitchenSizes(f).forEach(sz=>{if(comp.rems[sz.key]>0.01)rems.push(f+" "+sz.label);});
    });
    return{totOz:parseFloat(totOz.toFixed(2)),totBags,totRetail,rems,shortbreadPacks};
  }

  async function submit(){
    if(status==="loading")return;
    setStatus("loading");setMessage("");
    try {
      if(outbox?.invalid)throw new Error("Saved entry needs recovery; do not clear browser storage.");
      if(!pendingBake()) {
        const flavors=Object.fromEntries(selFlavors.map(f=>{
          const data=fd[f]||emptyFD(),comp=computeKitchenProduct(f,data);
          const opts=KITCHEN_BATCH_SIZES[f]||[],chosen=opts.find(o=>o.size===data.size);
          if(!data.sizeOk||!chosen)throw new Error("Confirm the batch size for "+f+".");
          if(["Chocolate Graham","Cluck Yeah!"].includes(f)&&comp.bags.s450>0)throw new Error(f+" with 45 oz bags cannot be sent automatically. Keep this entry for manual handling; do not submit it here.");
          if(data.totalOz<=0 || getAlloc(f).over || comp.totalBags<=0)throw new Error("Check the ounces and bag allocation.");
          return [f,{totalOz:data.totalOz,...(SHORTBREAD_PACKS[f]?{packages:data.packages}:{}),split:data.split,bags:comp.bags,batches:[{recipeId:chosen.recipeId,count:1}]}];
        }));
        saveBake({flavors,timestamp:new Date().toISOString()});
      }
      setOutbox(pendingBake());
      const result=await sendSavedBake();
      setStatus("success");setOutbox(null);setMessage(result.posted?"Bake already posted to SOS.":"Bake saved once. Inventory posting is pending; do not enter it again.");
      setSelected(new Set());setFd({});setStep(0);setActive(null);window.dispatchEvent(new Event("jc-bake-saved"));
    } catch(e) {setStatus("error");setMessage(e.message);try{setOutbox(pendingBake());}catch(_){}}
  }

  const summary=step===2?getSummary():null;
  const unsupportedBulk=["Chocolate Graham","Cluck Yeah!"].some(f=>selected.has(f)&&(fd[f]?.split?.s450||0)>0);

  return(
    <div className="content">
      <div className="form-hdr">
        <h2>Log completed bake</h2>
        <p>Record ounces produced per flavor—bags calculated automatically.</p>
      </div>
      <p className="draft-note" role="status">{draftError||'Unfinished entries save automatically on this device. They have not been submitted.'}</p>
      {message&&<div className={status==='error'?'err-box':'suc-box'} role="status">{message}</div>}
      {outbox&&<div className="sum-warn">A bake is saved on this device. {outbox.timestamp} {outbox.flavors&&Object.keys(outbox.flavors).join(", ")}
        <button disabled={status==="loading"||outbox.invalid} onClick={submit}>Send saved bake</button></div>}
      <div className="kitchen-layout"><section>
      <fieldset disabled={!!outbox || draft.unreadable || status==="loading"} style={{border:0,padding:0}}>
      <StepBar steps={["Flavors","Ounces","Review"]} current={step}/>
      {step===0&&(
        <>
          <p style={{fontSize:12,color:"var(--mu)",marginBottom:12}}>Which flavors were baked this session?</p>
          {workspace.data&&workspace.data.products.filter(name=>shown(workspace.data,name)&&!workspace.data.productionProducts.includes(name)).length>0&&<p className="help">Production setup is still needed for: {workspace.data.products.filter(name=>shown(workspace.data,name)&&!workspace.data.productionProducts.includes(name)).join(', ')}. Their Inventory and planning views are available.</p>}
          <div className="flavor-grid">
            {workspace.data&&KITCHEN_FLAVORS.filter(f=>shown(workspace.data,f)).map(f=>(
              <button type="button" key={f} aria-pressed={selected.has(f)} className={`f-chip${selected.has(f)?" sel":""}`} onClick={()=>toggleFlavor(f)}>
                <span className="chip-chk">{selected.has(f)?"✓":""}</span>
                <span className="chip-lbl">{f}</span>
              </button>
            ))}
          </div>
          <button className="sub-btn full" disabled={selected.size===0} onClick={()=>{setActive(selFlavors[0]);setStep(1);}}>
            Next — enter ounces ({selected.size} flavor{selected.size!==1?"s":""})
          </button>
        </>
      )}
      {unsupportedBulk&&<p className="notice" role="alert">This Chocolate Graham or Cluck entry allocates ounces to unsupported 45 oz bags. Automatic posting does not support that combination. Keep this draft; do not submit it here.</p>}
      {step===1&&active&&(()=>{
        const data=fd[active]||emptyFD();
        const alloc=getAlloc(active);
        return(
          <>
            <div style={{display:"flex",gap:6,flexWrap:"wrap",marginBottom:16}}>
              {selFlavors.map((f,i)=>{
                const done=(fd[f]||emptyFD()).totalOz>0&&i!==fi;
                return(
                  <button key={f} onClick={()=>setActive(f)} style={{fontSize:10,padding:"4px 10px",borderRadius:20,border:`0.5px solid ${f===active?"var(--tx)":"var(--bdr2)"}`,background:f===active?"var(--tx)":done?"var(--gn-bg)":"transparent",color:f===active?"var(--bg)":done?"var(--gn)":"var(--mu)",cursor:"pointer",fontFamily:"var(--mono)",WebkitTapHighlightColor:"transparent"}}>
                    {done?"✓ ":""}{f}
                  </button>
                );
              })}
            </div>
            <div className="f-block">
              <div className="fb-hdr">
                <span className="fb-name">{active}</span>
                <span className={`fb-tot${data.totalOz>0?(alloc.over?" over":alloc.exact?" ok":""):""}` }>
                  {data.totalOz>0?`${data.totalOz} oz total`:"enter total oz"}
                </span>
              </div>
              <div className="oz-row" style={{marginBottom:14,paddingBottom:12,borderBottom:"0.5px solid var(--bdr)"}}>
                <label htmlFor="bake-total-oz" style={{fontSize:16,color:"var(--tx)",fontWeight:500,marginRight:8,flexShrink:0}}>{SHORTBREAD_PACKS[active]?"Finished packs":"Total oz"}</label>
                <input id="bake-total-oz" type="number" min="0" inputMode="decimal" step={SHORTBREAD_PACKS[active]?1:"any"} value={(SHORTBREAD_PACKS[active]?data.packages:data.totalOz)||""} placeholder="0"
                  onChange={e=>{const n=Math.max(0,parseFloat(e.target.value)||0);if(SHORTBREAD_PACKS[active]){const count=Math.floor(n),oz=Number((count*SHORTBREAD_PACKS[active].packageOz).toFixed(2));setFd(d=>({...d,[active]:{...d[active],packages:count,totalOz:oz,split:{s45:oz,s15:0,s450:0},size:undefined,sizeOk:false}}));}else setTotalOz(active,n);}}
                  style={{width:80,padding:"6px 10px",border:"0.5px solid var(--bdr2)",borderRadius:"var(--r)",background:"var(--surf2)",color:"var(--tx)",fontFamily:"var(--mono)",fontSize:14,fontWeight:500,textAlign:"right"}}
                />
              </div>
              {data.totalOz>0&&(
                <>
                  <p style={{fontSize:11,color:"var(--hi)",marginBottom:10}}>{SHORTBREAD_PACKS[active]?"Enter the number of finished packs. Ingredients use the existing recipe batch confirmed on Review.":`Allocate ounces to bulk bags; ${regularBagOz(active)}oz fills automatically. Changing total ounces resets allocations.`}</p>
                  {TWO_OZ_FLAVORS.includes(active)&&<p className="help">For 2 oz bags, each + adds one bag. The control shows the bag count and the ounces used. These use standard packaging for now.</p>}
                  {kitchenSizes(active).map(sz=>{
                    const soz=data.split[sz.key]||0;
                    const b=floorBags(soz,sz.oz);const r=remOz(soz,sz.oz);
                    const isAuto=sz.key==="s45";
                    return(
                      <div className="oz-row" key={sz.key}>
                        <span className="oz-lbl">{sz.key==="s2"?"2 oz bags":sz.label}{isAuto&&<span style={{fontSize:9,color:"var(--hi)",marginLeft:4}}>auto</span>}</span>
                        {isAuto?(
                          <input type="number" readOnly value={soz||""} style={{width:80,padding:"6px 10px",border:"0.5px solid var(--bdr)",borderRadius:"var(--r)",background:"var(--surf)",color:"var(--mu)",fontFamily:"var(--mono)",fontSize:14,fontWeight:500,textAlign:"right",cursor:"default"}}/>
                        ):(
                          <div className="oz-ctrl">
                            <button className="q-btn" onClick={()=>setSplit(active,sz.key,Math.max(0,soz-sz.oz))}>−</button>
                            <span className={`q-val${soz>0?" nz":""}`}>{sz.key==="s2"?`${b} bag${b!==1?"s":""}`:soz}</span>
                            <button className="q-btn" onClick={()=>setSplit(active,sz.key,soz+sz.oz)}>+</button>
                          </div>
                        )}
                        <div className="oz-conv">
                          {soz>0&&(sz.key==="s2"?<><span className="bags">{soz} oz used</span>{r>0&&<span className="rem"> ({r} oz left over)</span>}</>:<><span className="bags">{b} bag{b!==1?"s":""}</span>{r>0&&<span className="rem"> +{r}oz</span>}</>)}
                        </div>
                      </div>
                    );
                  })}
                  <div className="ab-wrap">
                    <div className={`ab ${alloc.over?"over":alloc.exact?"ok":"partial"}`} style={{width:`${Math.min(100,alloc.pct)}%`}}/>
                  </div>
                  <div className={`ab-lbl ${alloc.over?"over":alloc.exact?"ok":"partial"}`}>
                    {alloc.over?`Over by ${Math.abs(alloc.rem).toFixed(2)} oz`:alloc.exact?"Fully allocated ✓":`${alloc.rem} oz unallocated`}
                  </div>
                </>
              )}
            </div>
            <div className="action-row">
              <button className="sec-btn" onClick={prevFlavor}>{fi===0?"← Flavors":"← Prev"}</button>
              <button className="sub-btn" disabled={data.totalOz===0} onClick={nextFlavor}>
                {isLast?"Review →":`Next: ${selFlavors[fi+1]?.split(" ")[0]} →`}
              </button>
            </div>
          </>
        );
      })()}
      {step===2&&summary&&(
        <>
          <div className="sum-panel">
            <div className="sum-row"><span className="lbl">Flavors this bake</span><span className="val">{selFlavors.length}</span></div>
            <div className="sum-row"><span className="lbl">Total ounces</span><span className="val">{summary.totOz} oz</span></div>
            <hr className="sum-div"/>
            {[...SIZES,TWO_OZ_SIZE].map(sz=>summary.totBags[sz.key]>0&&(
              <div className="sum-row" key={sz.key}><span className="lbl">{sz.key==='s45'&&selFlavors.some(f=>!SHORTBREAD_PACKS[f]&&regularBagOz(f)!==4.5)?'Regular':sz.label} bags</span><span className="val" style={{color:"var(--gn-m)"}}>{summary.totBags[sz.key]}</span></div>
            ))}
            {summary.shortbreadPacks.map(p=><div className="sum-row" key={p.flavor}><span className="lbl">{p.flavor}</span><span className="val">{p.count} packs</span></div>)}
            <hr className="sum-div"/>
            <div className="sum-row"><span className="lbl">Retail bag equivalents</span><span className="val" style={{color:"var(--bl-m)"}}>{displayNumber(summary.totRetail)}</span></div>
            {summary.rems.length>0&&<div className="sum-warn">Leftover oz (not counted): {summary.rems.join(", ")}</div>}
          </div>
          {selFlavors.map(f=>{
            const data=fd[f]||emptyFD();const comp=computeKitchenProduct(f,data);
            return(
              <div key={f} style={{background:"var(--surf)",border:"0.5px solid var(--bdr)",borderRadius:"var(--r)",padding:"10px 14px",marginBottom:8,fontSize:12}}>
                <div style={{display:"flex",justifyContent:"space-between",marginBottom:6}}>
                  <span style={{fontWeight:500}}>{f}</span><span style={{color:"var(--hi)"}}>{data.totalOz} oz</span>
                </div>
                <div style={{display:"flex",gap:12,flexWrap:"wrap"}}>
                  {kitchenSizes(f).map(sz=>comp.bags[sz.key]>0&&(
                    <span key={sz.key} style={{fontSize:11,background:"var(--gn-bg)",color:"var(--gn)",padding:"2px 8px",borderRadius:20}}>
                      {comp.bags[sz.key]} × {sz.label}
                      {comp.rems[sz.key]>0&&<span style={{color:"var(--am-m)"}}> (+{comp.rems[sz.key]}oz)</span>}
                    </span>
                  ))}
                </div>
                {(()=>{const opts=KITCHEN_BATCH_SIZES[f]||[],size=data.size??guessSize(opts,data.totalOz);return(
                  <div style={{display:"flex",gap:6,flexWrap:"wrap",alignItems:"center",marginTop:8}}>
                    <span style={{fontSize:11,color:"var(--mu)"}}>Batch size:</span>
                    {opts.map(o=>{const on=o.size===size;return(
                      <button key={o.size} onClick={()=>setFd(d=>({...d,[f]:{...d[f],size:o.size,sizeOk:true}}))}
                        style={{fontSize:12,padding:"6px 12px",borderRadius:20,border:"0.5px solid var(--bdr2)",background:on&&data.sizeOk?"var(--gn-m)":on?"var(--surf2)":"transparent",color:on&&data.sizeOk?"#fff":"var(--tx)",fontWeight:on?500:400,cursor:"pointer",fontFamily:"var(--mono)"}}>
                        {on&&data.sizeOk?"✓ ":on?"Confirm ":""}{o.size}
                      </button>);})}
                  </div>);})()}
              </div>
            );
          })}
          <div className="action-row">
            <button className="sec-btn" onClick={()=>setStep(1)}>← Edit</button>
            <button className="sub-btn" disabled={unsupportedBulk||status==="loading"||selFlavors.some(f=>!(fd[f]||{}).sizeOk)} onClick={submit}>
              {status==="loading"?"Submitting…":"Submit bake"}
            </button>
          </div>
          
          
        </>
      )}
      </fieldset>
      </section><aside className="kitchen-aside"><div className="panel"><h3>This unfinished bake</h3>{selFlavors.length===0?<p>No flavors selected yet.</p>:selFlavors.map(f=>{const data=fd[f]||emptyFD(),c=computeKitchenFlavor(data,f);return <div className="running-row" key={f}><strong>{f}</strong><p>{data.totalOz} oz total</p><p>{kitchenSizes(f).map(sz=>`${c.bags[sz.key]} × ${sz.label}`).join(' · ')}</p></div>;})}<p className="help">Calculated from your ounces and bulk allocation. These figures are not submitted yet.</p></div><RecentBakes workspace={workspace}/></aside></div>
    </div>
  );
}

function BaggerForm(){
  const [qtys,setQtys]=useState(emptyQtys());
  const [status,setStatus]=useState(null);
  const [receipt,setReceipt]=useState(()=>{try{return JSON.parse(localStorage.getItem('jc-empty-bag-receipt')||'null');}catch(e){return null;}});
  const total=Object.values(qtys).reduce((a,b)=>a+b,0);
  const set=(f,v)=>setQtys(q=>({...q,[f]:Math.max(0,v)}));

  async function submit(){
    if(total===0||status==="loading")return;
    setStatus("loading");
    const res=await apiCall("logBagging",{quantities:qtys,timestamp:new Date().toISOString()});
    setStatus(res.success?"success":"error");
    if(res.success){const saved={timestamp:res.timestamp||new Date().toISOString(),quantities:{...qtys},total};setReceipt(saved);try{localStorage.setItem('jc-empty-bag-receipt',JSON.stringify(saved));}catch(e){}setQtys(emptyQtys());}
  }

  return(
    <div className="content">
      <div className="form-hdr"><h2>Empty bag construction</h2><p>Record empty bags made for each flavor. This does not add finished crackers to stock.</p></div>
      {FLAVORS.map(f=>(
        <div key={f} className="bf-row">
          <span className="bf-name">{f}</span>
          <div style={{display:"flex",alignItems:"center",gap:8}}>
            <button className="q-btn" disabled={status==="loading"||status==="error"} onClick={()=>set(f,qtys[f]-1)}>−</button>
            <span className={`q-val${qtys[f]>0?" nz":""}`}>{qtys[f]}</span>
            <button className="q-btn" disabled={status==="loading"||status==="error"} onClick={()=>set(f,qtys[f]+1)}>+</button>
          </div>
        </div>
      ))}
      <div style={{fontSize:12,color:"var(--mu)",textAlign:"right",margin:"12px 0"}}>Total: <strong style={{color:"var(--tx)"}}>{total} bag{total!==1?"s":""}</strong></div>
      <button className="sub-btn full" disabled={total===0||status==="loading"||status==="error"} onClick={submit}>
        {status==="loading"?"Submitting…":`Submit session — ${total} bag${total!==1?"s":""}`}
      </button>
      {status==="success"&&<div className="suc-box">Empty-bag session saved. Your counts are shown below.</div>}
      {receipt&&<article className="receipt"><h3>Last saved empty-bag session</h3><p>{new Date(receipt.timestamp).toLocaleString()}</p>{Object.entries(receipt.quantities).filter(([,q])=>q>0).map(([f,q])=><p key={f}>{f}: {q} empty bags</p>)}<strong>Total: {receipt.total} empty bags</strong></article>}
      {status==="error"&&<div className="err-box">The save was not confirmed. Keep these counts and check the Bagger Log before sending again, so the session is not counted twice.</div>}
    </div>
  );
}

export default function App(){
  // No start screen any more (Kevin, Dec 15): after the passcode Shop Book opens on Today.
  // The Kitchen and Bag Construction helper screens are reached from the small links at the bottom
  // and from the Kitchen area, and each has a button back.
  const [role, setRole] = useState("admin");
  const workspace=useWorkspace(apiCall);
  const roleLabel = role==="admin" ? "" : ROLES.find(r => r.id === role)?.name;
  function openRole(id){ setRole(id); window.scrollTo(0,0); }

  return (
    <>
      <style>{CSS}</style>
      <div className="shell">
        <div className="topbar">
          <div className="topbar-inner">
            <h1>Shop Book</h1>
            {roleLabel&&<span className="topbar-role">{roleLabel}</span>}
            <span className="topbar-date">{today()}</span>

          </div>
        </div>
        {role!=="admin"&&<nav className="section-nav" aria-label="Back to Shop Book"><button onClick={()=>openRole("admin")}>‹ Back to Shop Book</button></nav>}
        <div hidden={role!=="admin"}><Dashboard workspace={workspace} onKitchen={()=>openRole('baker')} onHelper={openRole}/></div>
        <div hidden={role!=="baker"}><BakerForm workspace={workspace}/></div>
        <div hidden={role!=="bagger"}><BaggerForm/></div>
      </div>
    </>
  );
}
