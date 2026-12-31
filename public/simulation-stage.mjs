import {parseDelimitedData} from './document-viewer.mjs';
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const finite=value=>typeof value==='number'&&Number.isFinite(value);
const timeName=name=>/^time(?:_seconds)?$/i.test(String(name||''));

export function tableFromDelimited(parsed={}){
 const columns=Array.isArray(parsed.headers)?parsed.headers:[];
 const rows=(parsed.rows||[]).map(row=>columns.map(name=>{
  const raw=row?.[name];
  if(finite(raw))return raw;
  if(typeof raw!=='string'||!raw.trim())return null;
  const value=Number(raw);
  return finite(value)?value:null;
 }));
 return {columns,rows,rowCount:rows.length};
}
export function tableFromCsv(content){
 const parsed=parseDelimitedData(String(content||''),',',{rowLimit:20000});
 if(parsed.truncated)throw Error('记录轨迹超过回放上限（20,000 行、40 列），请查看原始 CSV。');
 return tableFromDelimited(parsed);
}
export function formatSample(value){
 if(!finite(value))return '—';
 const abs=Math.abs(value);
 if(abs!==0&&(abs>=1e5||abs<1e-3))return value.toExponential(3);
 return String(Number(value.toPrecision(6)));
}
/** A fixed-width clock so playback does not resize the time control. */
export function formatClock(value){
 if(!finite(value))return '—'.padStart(6);
 const abs=Math.abs(value);
 const text=abs!==0&&(abs>=1e4||abs<1e-2)?value.toExponential(1):value.toFixed(1);
 return text.padStart(6);
}

/** Keep the first and last samples, plus the min and max inside each time bucket. */
export function bucketMinMax(samples,bucketCount=24){
 const points=(samples||[]).filter(point=>finite(point?.x)&&finite(point?.y));
 if(points.length<=2)return points;
 const first=points[0],last=points[points.length-1],span=last.x-first.x,buckets=Math.max(1,bucketCount|0);
 const chosen=new Map();
 const add=index=>{if(index>=0&&index<points.length)chosen.set(index,points[index]);};
 add(0);add(points.length-1);
 if(span!==0){
  const groups=new Map();
  for(let index=0;index<points.length;index++){
   const bucket=Math.max(0,Math.min(buckets-1,Math.floor((points[index].x-first.x)/span*buckets)));
   const group=groups.get(bucket);
   if(!group){groups.set(bucket,{first:index,last:index,low:index,high:index});continue;}
   group.last=index;
   if(points[index].y<points[group.low].y)group.low=index;
   if(points[index].y>points[group.high].y)group.high=index;
  }
  for(const group of groups.values()){
   add(group.first);add(group.low);add(group.high);add(group.last);
  }
 }
 return [...chosen.keys()].sort((a,b)=>a-b).map(index=>points[index]);
}

function comparisonsOf(receipt){
 const pools=[receipt?.trajectoryComparison,receipt?.runnerReceipt?.trajectoryComparison];
 return pools.flatMap(items=>Array.isArray(items)?items:[]).filter(item=>item&&typeof item.trajectoryColumn==='string');
}

// Result tables are immutable snapshots. Cache only drawing data, never verdicts.
const trajectories=new WeakMap();
export function trajectoryData(table){
 if(trajectories.has(table))return trajectories.get(table);
 const columns=Array.isArray(table.columns)?table.columns:[],rows=Array.isArray(table.rows)?table.rows:[];
 const timeIndex=columns.findIndex(timeName);
 const timed=timeIndex>=0&&rows.length>1&&rows.every((row,i)=>finite(row[timeIndex])&&(!i||row[timeIndex]>=rows[i-1][timeIndex]))&&rows.at(-1)[timeIndex]>rows[0][timeIndex];
 const xAt=i=>timed?rows[i][timeIndex]:i;
 const start=xAt(0),end=xAt(rows.length-1),signals=[];
 columns.forEach((name,column)=>{
  if(column===timeIndex)return;
  const samples=[];
  let min=Infinity,max=-Infinity,segment=0;
  for(let index=0;index<rows.length;index++){
   const y=rows[index]?.[column];
   if(!finite(y)){segment++;continue;}
   min=Math.min(min,y);max=Math.max(max,y);
   samples.push({x:xAt(index),y,index,segment});
  }
  if(samples.length<2)return;
  const first=rows[0][column],last=rows.at(-1)[column];
  signals.push({name,column,spark:bucketMinMax(samples),first,last,min,max,
   delta:finite(first)&&finite(last)?last-first:null,missing:rows.length-samples.length});
 });
 const data={timeIndex,columns,rows,signals,start,end,timed,xAt};
 trajectories.set(table,data);
 return data;
}

// Preserve real time for ordinary runs. Fit very short transients and long
// studies to ten wall-clock seconds unless a fixed rate was explicitly chosen.
function speedChoice(data,speed){
 const duration=data.end-data.start;
 return speed??(data.timed&&(duration<1||duration>600)?'fit':1);
}
export function playbackRate(data,speed){
 const choice=speedChoice(data,speed);
 return choice==='fit'?(data.end-data.start)/(data.timed?10:100):choice;
}

// Find the latest actual sample at or before the clock, including event duplicates.
export function playbackIndex(data,origin,elapsedSeconds){
 const target=data.xAt(origin)+elapsedSeconds*(data.timed?1:10);
 let lo=origin,hi=data.rows.length;
 while(lo+1<hi){
  const mid=(lo+hi)>>>1;
  if(data.xAt(mid)<=target)lo=mid;else hi=mid;
 }
 return lo;
}

export function signalSummaries(table={}, {checks=[], receipt=null}={}){
 const data=trajectoryData(table);
 const comparisons=comparisonsOf(receipt);
 const wholeMatch=receipt?.trajectoryMatchesVerdict??receipt?.runnerReceipt?.trajectoryMatchesVerdict;
 const signals=data.signals.map(signal=>{
  const related=(checks||[]).filter(check=>check?.variable===signal.name);
  const comparison=comparisons.find(item=>item.trajectoryColumn===signal.name);
  const matches=comparison?comparison.matches:data.signals.length===1?wholeMatch:null;
  const verdict=matches===true?'与 analysis 返回值一致':matches===false?'与 analysis 返回值有差异':null;
  return {...signal,checks:related,verdict};
 });
 return {...data,signals};
}

const identifier=/^[A-Za-z_]\w*$/;

/** `battery`, `Pkg::battery`, and `battery : BatteryPack` are the same element. */
export function shortName(value){
 const text=String(value??'').trim();
 const qualified=text.split('::').filter(Boolean).at(-1)||'';
 const declared=/^([A-Za-z_]\w*)\s*:(?!:)/.exec(qualified);
 if(declared)return declared[1];
 const token=qualified.split('.').filter(Boolean).at(-1)||'';
 return identifier.test(token)?token:'';
}

/** Column-to-element aliases from a recorded manifest. Both sides must be identifiers. */
export function signalBindings(bindings){
 const out={};
 if(!bindings||typeof bindings!=='object'||Array.isArray(bindings))return out;
 for(const [column,element] of Object.entries(bindings)){
  if(!identifier.test(column)||typeof element!=='string'||!identifier.test(element.trim()))continue;
  out[column]=element.trim();
 }
 return out;
}

/** The signal that lights geometry which has no column of its own. */
export function driveSignal(value){
 return typeof value==='string'&&identifier.test(value.trim())?value.trim():'';
}

export function driveFlags(bindings,drive){
 const token=driveSignal(drive);
 return (bindings||[]).map(binding=>({...binding,drive:!!token&&(binding.column===token||binding.name===token)}));
}

/** Bind a column when its short name equals an element, or a manifest alias names that element. */
export function matchSignals(columns=[], elements=[], aliases={}){
 const names=elements.map(element=>({...element,name:shortName(element?.name)})).filter(element=>element.name);
 const alias=signalBindings(aliases);
 const seen=new Set();
 const bindings=[];
 const add=(column,element)=>{
  const key=column+'\0'+element.name+'\0'+(element.id||'');
  if(seen.has(key))return;
  seen.add(key);
  bindings.push({column,name:element.name,id:element.id||null,kind:element.kind||'element'});
 };
 for(const column of columns){
  if(timeName(column))continue;
  const target=alias[column];
  if(target)for(const element of names)if(element.name===target)add(column,element);
  const tail=shortName(column);
  for(const element of names)if(element.name===column||(tail&&element.name===tail))add(column,element);
 }
 return bindings;
}

export function structureFromSource(source=''){
 const text=String(source||''),elements=[],edges=[];
 for(const match of text.matchAll(/\b(part|port|attribute)\s+(?:def\s+)?([A-Za-z_]\w*)/g))elements.push({name:match[2],kind:match[1]});
 for(const match of text.matchAll(/\bconnect\s+([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*)\s+to\s+([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*)/g))edges.push({kind:'connect',source:match[1],target:match[2]});
 for(const match of text.matchAll(/\bflow\s+(?:of\s+)?(?:([A-Za-z_]\w*)\s+)?(?:of\s+[A-Za-z_]\w*\s+)?from\s+([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*)\s+to\s+([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*)/g))edges.push({kind:'flow',name:match[1]||'',source:match[2],target:match[3]});
 for(const match of text.matchAll(/\bflow\s+(?!of\b)(?!from\b)([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*)\s+to\s+([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*)/g))edges.push({kind:'flow',name:'',source:match[1],target:match[2]});
 return {elements,edges};
}

export function elementsFromGraph(graph){
 return (graph?.nodes||[]).filter(node=>node&&(node.label||node.qname)).map(node=>{
  const raw=String(node.label||node.qname).trim();
  return {name:shortName(raw)||raw,id:node.id,kind:node.kind||node.metaclass||'element'};
 });
}

export function flowEdgesFromGraph(graph){
 const byId=new Map((graph?.nodes||[]).filter(node=>node?.id).map(node=>[node.id,node]));
 return (graph?.edges||[]).filter(edge=>edge&&(edge.kind==='connect'||edge.kind==='flow')&&byId.has(edge.source)&&byId.has(edge.target)).map(edge=>({kind:edge.kind,name:shortName(edge.label)||'',source:byId.get(edge.source).label||edge.source,target:byId.get(edge.target).label||edge.target,sourceId:edge.source,targetId:edge.target}));
}

/** `fmu-run` is a recorded FMU execution; everything else is illustrative data. */
export function recordedProvenance(value){
 return value==='fmu-run'?'fmu-run':value==='agent-authored'?'agent-authored':'example';
}
export function recordedBanner(provenance){
 const kind=recordedProvenance(provenance);
 if(kind==='fmu-run')return '';
 return kind==='agent-authored'?'示意数据 · 非仿真结果':'示例数据';
}

/** Signal columns that no model element or manifest alias claims. Time is never a signal. */
export function unmatchedColumns(columns=[],elements=[],aliases={}){
 const bound=new Set(matchSignals(columns,elements,aliases).map(binding=>binding.column));
 return columns.filter(column=>!timeName(column)&&!bound.has(column));
}

/**
 * What the workbench can offer for a SysML file. `replay` needs a manifest, `run` needs a
 * pinned FMU, and `structure` means nothing can animate this model yet.
 */
export function simulationStatus({manifest=null,siblings=null,path='',source=''}={}){
 const fmus=Array.isArray(siblings?.fmus)?siblings.fmus:[];
 const stem=String(path||'').split('/').at(-1).replace(/\.sysml$/i,'');
 const named=[...String(source||'').matchAll(/\buri\s*=\s*"([^"]+\.fmu)"/gi)].map(match=>match[1].split(/[/\\]/).at(-1));
 const byName=name=>fmus.find(item=>item.split('/').at(-1)===name);
 const fmu=named.map(byName).find(Boolean)||fmus.find(item=>item.split('/').at(-1).replace(/\.fmu$/i,'')===stem)||(fmus.length===1?fmus[0]:'');
 if(manifest)return {state:'replay',fmu,message:recordedProvenance(manifest.provenance)==='fmu-run'?'已有 FMU 仿真轨迹，可回放。':'已有轨迹，但不是仿真结果，仅作示意回放。'};
 if(fmu)return {state:'run',fmu,message:`发现 ${fmu}，可运行 FMI 仿真并生成可回放轨迹。`};
 return {state:'structure',fmu:'',message:'仅结构，无轨迹：SysML 不会自行运行。需要同名变量的 .mo 导出 .fmu 后再仿真。'};
}
export function signalUnits(units){
 const out={};
 if(!units||typeof units!=='object'||Array.isArray(units))return out;
 for(const [name,unit] of Object.entries(units)){
  if(!/^[A-Za-z_][\w.,()[\]#:-]{0,299}$/.test(name)||['__proto__','constructor','prototype'].includes(name)||typeof unit!=='string')continue;
  const text=unit.trim();
  if(text&&text.length<=16&&!/[\r\n<>]/.test(text))out[name]=text;
 }
 return out;
}

function sparkline(signal,summary,index=summary.rows.length-1){
 const {spark,min,max}=signal;
 const {start,end}=summary;
 const sx=x=>3+(x-start)/(end-start)*162;
 const sy=y=>max===min?23:43-(y-min)/(max-min)*40;
 const paths=[];
 for(const point of spark){
  if(paths.at(-1)?.segment!==point.segment)paths.push({segment:point.segment,points:[]});
  paths.at(-1).points.push([sx(point.x).toFixed(1),sy(point.y).toFixed(1)]);
 }
 const current=summary.rows[index][signal.column],cursor=sx(summary.xAt(index)).toFixed(1);
 const trace=paths.map(({points})=>points.length===1
  ?`<circle cx="${points[0][0]}" cy="${points[0][1]}" r="2" class="pm-spark-end"/>`
  :`<polyline points="${points.join(' ')}"/>`).join('');
 return `<svg class="pm-spark" viewBox="0 0 168 46" role="img" aria-label="迷你曲线">
  <path class="pm-spark-grid" d="M3 3H165M3 23H165M3 43H165"/>
  ${trace}<line class="pm-spark-cursor" x1="${cursor}" x2="${cursor}" y1="1" y2="45"/>
  <circle class="pm-spark-end pm-spark-marker" cx="${cursor}" cy="${finite(current)?sy(current):23}" r="3" ${finite(current)?'':'visibility="hidden"'}/>
 </svg>`;
}

function endpoint(ref){
 const segments=String(ref||'').split('.').filter(Boolean).map(value=>shortName(value)||String(value||'').trim()).filter(Boolean);
 return {name:segments.at(-1)||'',owner:segments[0]||'',segments};
}
function edgeColumn(edge,from,to,bindings,columns){
 const flowName=shortName(edge?.name);
 if(flowName){
  if(columns.includes(flowName))return flowName;
  const byPart=bindings.find(item=>item.name===flowName);
  if(byPart)return byPart.column;
 }
 const names=[from.name,to.name,...(from.segments||[]),...(to.segments||[])];
 for(const name of names){
  const hit=bindings.find(item=>item.name===name);
  if(hit)return hit.column;
 }
 return '';
}
function flowDiagram(edges,bindings,columns=[]){
 if(!edges.length)return '<p class="muted">当前模型没有 connect 或 flow 语句，不绘制流向。</p>';
 const order=[];
 const add=name=>{if(name&&!order.includes(name))order.push(name);};
 const ends=edges.map(edge=>({edge,from:endpoint(edge.source),to:endpoint(edge.target)}));
 for(const item of ends){add(item.from.owner);add(item.to.owner);}
 const between=new Map();
 const rails=[];
 for(const item of ends){
  const from=order.indexOf(item.from.owner),to=order.indexOf(item.to.owner);
  if(from<0||to<0||from===to)continue;
  const upper=Math.min(from,to),lower=Math.max(from,to);
  if(lower===upper+1){
   const key=order[upper]+'\0'+order[lower];
   if(!between.has(key))between.set(key,[]);
   between.get(key).push(item);
  }else rails.push(item);
 }
 if(!between.size&&!rails.length)return '<p class="muted">当前模型没有 connect 或 flow 语句，不绘制流向。</p>';
 const nodeW=Math.max(132,...order.map(name=>Math.min(200,name.length*8+36)));
 const nodeH=36;
 const nodeY=new Map();
 let y=16;
 for(let index=0;index<order.length;index++){
  nodeY.set(order[index],y);
  y+=nodeH;
  if(index===order.length-1)continue;
  const count=(between.get(order[index]+'\0'+order[index+1])||[]).length;
  y+=Math.max(40,14+count*16);
 }
 const width=Math.round(16+nodeW+154+(rails.length?28:0));
 const height=Math.round(y+16);
 const center=16+nodeW/2;
 const labelX=16+nodeW+14;
 let edgeIndex=0;
 const shafts=[];
 for(let index=0;index<order.length-1;index++){
  const group=between.get(order[index]+'\0'+order[index+1])||[];
  const yTop=nodeY.get(order[index])+nodeH,yBottom=nodeY.get(order[index+1]);
  group.forEach((item,lane)=>{
   const downward=order.indexOf(item.from.owner)<order.indexOf(item.to.owner);
   const x=center+(lane-(group.length-1)/2)*18;
   const flow=item.edge.kind==='flow';
   const yStart=downward?yTop:yBottom;
   const yEnd=downward?yBottom-2:yTop+2;
   const column=edgeColumn(item.edge,item.from,item.to,bindings,columns);
   const marker=flow?' marker-end="url(#pm-flow-arrow)"':'';
   const id=edgeIndex++;
   shafts.push(`<path data-flow-edge="${id}" data-flow-kind="${esc(item.edge.kind)}" data-flow-column="${esc(column)}" d="M ${x.toFixed(1)} ${yStart} V ${yEnd}"${marker}></path><text data-flow-label="${id}" data-flow-lane="${lane}" x="${labelX}" y="${yTop+16+lane*16}">${flow?'flow':'connect'} · 未绑定</text>`);
  });
 }
 const rail=rails.map(item=>{
  const y1=nodeY.get(item.from.owner)+nodeH/2,y2=nodeY.get(item.to.owner)+nodeH/2;
  const column=edgeColumn(item.edge,item.from,item.to,bindings,columns);
  const flow=item.edge.kind==='flow';
  const id=edgeIndex++;
  const x=width-24;
  return `<path data-flow-edge="${id}" data-flow-kind="${esc(item.edge.kind)}" data-flow-column="${esc(column)}" d="M ${nodeW+16} ${y1} H ${x} V ${y2-2}"${flow?' marker-end="url(#pm-flow-arrow)"':''}></path><text data-flow-label="${id}" data-flow-lane="1" x="${labelX}" y="${((y1+y2)/2).toFixed(1)}">${flow?'flow':'connect'} · 未绑定</text>`;
 }).join('');
 const nodes=order.map(name=>`<g class="pm-flow-node" data-flow-node="${esc(name)}" transform="translate(16 ${nodeY.get(name)})"><rect width="${nodeW}" height="${nodeH}" rx="8"></rect><text x="${nodeW/2}" y="23">${esc(name)}</text></g>`).join('');
 return `<div class="pm-flow-frame"><svg class="pm-flow" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" role="img" aria-label="信号与连接流向"><defs><marker id="pm-flow-arrow" markerUnits="userSpaceOnUse" markerWidth="10" markerHeight="10" refX="9" refY="5" orient="auto"><path d="M1 1 L9 5 L1 9 Z"></path></marker></defs>${shafts.join('')}${rail}${nodes}</svg></div>`;
}

export function stageInput(ui={}){
 if(ui.recordedView?.table?.rows?.length)return {recorded:true,provenance:recordedProvenance(ui.recordedView.provenance),note:ui.recordedView.note||'',units:signalUnits(ui.recordedView.units),bindings:signalBindings(ui.recordedView.bindings),drive:driveSignal(ui.recordedView.drive),table:ui.recordedView.table,checks:ui.recordedView.checks||[],receipt:ui.recordedView.receipt||null,source:ui.draft||ui.model?.content||'',graph:ui.semanticGraph||null};
 if(ui.result?.integrity?.verified===true&&ui.result.table?.rows?.length)return {recorded:false,language:ui.result.model?.language,units:signalUnits(ui.result.units??(ui.result.model?.path===ui.path?(ui.simulationRecipe??ui.recordedManifest)?.units:null)),table:ui.result.table,checks:ui.result.verification?.checks||[],receipt:ui.result.receipt||null,bindings:signalBindings(ui.result.bindings),drive:driveSignal(ui.result.drive),source:ui.draft||ui.model?.content||'',graph:ui.semanticGraph||null};
 return null;
}

/** One signal curve for the collapsed simulation card. Empty when the table is not readable. */
export function renderTrajectoryThumbnail(table){
 if(!table?.rows?.length)return '';
 const summary=trajectoryData(table),signal=summary.signals.find(item=>!item.name.startsWith('_'))||summary.signals[0];
 if(!signal)return '';
 return `<div class="pm-trajectory-thumb" data-pm-trajectory-thumb>${sparkline(signal,summary)}<span>${esc(signal.name)}</span></div>`;
}

export function renderSimulationStage(input, options={}){
 if(!input?.table?.rows?.length)return '';
 const summary=signalSummaries(input.table,{checks:input.checks,receipt:input.receipt});
 const structure=structureFromSource(input.source);
 const graphEdges=flowEdgesFromGraph(input.graph);
 const edges=graphEdges.length?graphEdges:structure.edges;
 const elements=structure.elements.concat(elementsFromGraph(input.graph));
 const columns=summary.signals.map(signal=>signal.name);
 const bindings=matchSignals(columns,elements,input.bindings);
 const recordedLabel=input.recorded?recordedBanner(input.provenance):'';
 const banner=recordedLabel?`<p class="pm-recorded" data-recorded-provenance="${esc(input.provenance)}">${esc(recordedLabel)}</p>`:'';
 const units=signalUnits(input.units);
 const unmatched=unmatchedColumns(columns.filter(name=>!name.startsWith('_')),elements,input.bindings);
 const unmatchedNote=(!input.language||input.language==='sysml')&&columns.length&&unmatched.length?`<p class="pm-unmatched" data-unmatched-columns="${esc(unmatched.join(','))}">${bindings.length?'':'没有信号列与模型元素同名；'}${unmatched.length} 个信号列未绑定到模型元素：${esc(unmatched.join('、'))}。可在 .recorded.json 的 bindings 中补充，如 {"${esc(unmatched[0])}":"元素名"}。</p>`:'';
 const card=signal=>{
  const failed=signal.checks.filter(check=>check.passed===false).length;
  const passed=signal.checks.filter(check=>check.passed===true).length;
  const status=failed?`${failed} 项未通过`:passed<signal.checks.length?'有待判定项':passed?`${passed} 项通过`:'';
  const unit=units[signal.name]||'';
  return `<article class="pm-signal-card" data-signal="${esc(signal.name)}">
   <header><strong>${esc(signal.name)}</strong>${status?`<span class="pm-signal-status" data-status="${status}">${status}</span>`:''}</header>
   <div class="pm-current"><span>当前</span><b data-signal-now="${esc(signal.name)}">${formatSample(summary.rows[index][signal.column])}</b><span class="pm-signal-unit">${esc(unit==='1'?'无量纲':unit)}</span></div>
   ${sparkline(signal,summary,index)}
   <dl>${[['最小',signal.min],['最大',signal.max],['终值',signal.last],['变化',signal.delta]].map(([label,value])=>`<div><dt>${label}</dt><dd>${formatSample(value)}</dd></div>`).join('')}</dl>
   ${signal.missing?`<p class="pm-verdict">缺失 ${signal.missing} 个采样</p>`:''}
   ${signal.verdict?`<p class="pm-verdict">${esc(signal.verdict)}</p>`:''}</article>`;
 };
 const named=summary.signals.filter(signal=>signal.checks.length||!/^(_|der\()/.test(signal.name));
 const featured=[...named.filter(signal=>signal.checks.length),...named.filter(signal=>!signal.checks.length)];
 const shown=(featured.length?featured:summary.signals).slice(0,4);
 const hidden=summary.signals.filter(signal=>!shown.includes(signal));
 const last=Math.max(0,summary.rows.length-1);
 const index=Math.min(last,Math.max(0,input.sampleIndex??last));
 const disabled=last?'':'disabled';
 const transport=`<div class="pm-transport">
  <div class="pm-controls">
   <button type="button" data-pm-action="previous" aria-label="上一帧" title="上一帧" ${index?'':'disabled'}>‹</button>
   <button type="button" data-pm-action="play" ${disabled}>${input.playing?'暂停':'播放'}</button>
   <button type="button" data-pm-action="next" aria-label="下一帧" title="下一帧" ${index===last?'disabled':''}>›</button>
  </div>
  <div class="pm-time"><span class="pm-time-name">${summary.timed?'时间':'序号'}</span>
   <input data-pm-sample type="range" min="0" max="${last}" value="${index}" aria-label="轨迹采样" ${disabled}>
   <output data-pm-sample-label>${formatSample(summary.xAt(index))}</output><span class="pm-time-unit" data-pm-sample-unit>${summary.timed?'s':''}</span>
  </div>
  <select aria-label="播放速度" data-pm-speed>${[0.25,0.5,1,2,4,8,'fit'].map(rate=>`<option value="${rate}" ${rate===speedChoice(summary,input.speed)?'selected':''}>${rate==='fit'?'全程 10 s':rate+'×'}</option>`).join('')}</select>
 </div>`;
 const trajectory=input.receipt?.runnerReceipt?.trajectory??input.receipt?.trajectory;
 const total=trajectory?.sourceRows??input.table.rowCount;
 const count=total>summary.rows.length?`抽样预览 ${summary.rows.length} / ${total} 行 · 统计仅含预览值`:`${summary.rows.length} 行采样`;
 const visuals=options.scope==='timeline'?'':`<div class="pm-stage-split"><div><h3>结构</h3><div data-pm-structure></div></div><div><h3>流向</h3>${flowDiagram(edges,bindings,columns)}</div></div><div class="pm-physical-block"><h3>实物</h3><div class="pm-physical-stage"><div data-pm-physical></div><p class="pm-scene-readout" data-pm-scene-readout></p></div><div data-pm-geometry></div></div>`;
 return `<section class="pm-stage" data-pm-stage${input.recorded?` data-recorded-provenance="${esc(input.provenance)}"`:''}>${banner}${unmatchedNote}<div class="pm-stage-heading"><h3>${input.recorded?'记录轨迹':'结果总览'}</h3><span>${esc(count)} · ${summary.signals.length} 个数值信号 · ${summary.timed?formatSample(summary.start)+" – "+formatSample(summary.end)+" s":"按序号回放"}</span></div>${transport}${shown.length?`<div class="pm-signal-grid">${shown.map(card).join('')}</div>`:'<p class="muted">这条轨迹没有两个以上的数值采样，不绘制曲线。</p>'}${hidden.length?`<details class="pm-signal-more"><summary>展开全部 · ${summary.signals.length} 个信号</summary><div class="pm-signal-grid">${hidden.map(card).join('')}</div></details>`:''}${visuals}</section>`;
}

function columnValue(summary,name,index){
 const column=summary.columns.indexOf(name);
 const row=summary.rows[index];
 return column<0||!row?null:row[column];
}

export function applySimulationFrame(root,input,{preview}={}){
 if(!root||!input?.table)return;
 const summary=trajectoryData(input.table);
 const last=summary.rows.length-1;
 if(last<0)return;
 const index=Math.min(last,Math.max(0,input.sampleIndex??last));
 const row=summary.rows[index],time=summary.xAt(index);
 const label=root.querySelector('[data-pm-sample-label]');
 const unit=root.querySelector('[data-pm-sample-unit]');
 const slider=root.querySelector('[data-pm-sample]');
 const previous=root.querySelector('[data-pm-action="previous"]'),next=root.querySelector('[data-pm-action="next"]');
 if(previous)previous.disabled=index===0;
 if(next)next.disabled=index===last;
 if(slider){
  slider.value=String(index);
  slider.setAttribute('aria-valuetext',summary.timed?formatSample(time)+' s':'序号 '+index);
 }
 if(label)label.textContent=summary.timed?formatSample(time):String(index);
 if(unit)unit.textContent=summary.timed?'s':'';
 const px=(3+(time-summary.start)/((summary.end-summary.start)||1)*162).toFixed(1);
 for(const signal of summary.signals){
  const value=row[signal.column];
  const card=root.querySelector(`[data-signal="${CSS.escape(signal.name)}"]`);
  if(!card)continue;
  card.querySelector('[data-signal-now]').textContent=formatSample(value);
  const cursor=card.querySelector('.pm-spark-cursor');
  cursor.setAttribute('x1',px);cursor.setAttribute('x2',px);
  const point=card.querySelector('.pm-spark-marker');
  point.setAttribute('visibility',finite(value)?'visible':'hidden');
  if(finite(value)){
   point.setAttribute('cx',px);
   point.setAttribute('cy',signal.max===signal.min?23:43-(value-signal.min)/(signal.max-signal.min)*40);
  }
 }
 if(!preview&&!root.querySelector('[data-pm-structure], [data-pm-scene-readout]'))return;
 const structure=structureFromSource(input.source);
 const bindings=driveFlags(matchSignals(summary.signals.map(signal=>signal.name),structure.elements.concat(elementsFromGraph(input.graph)),input.bindings),input.drive);
 const levels=new Map();
 for(const binding of bindings){
  const signal=summary.signals.find(item=>item.name===binding.column);
  if(!signal)continue;
  const value=columnValue(summary,binding.column,index);
  if(!finite(value))continue;
  const span=signal.max-signal.min;
  levels.set(binding.name,span?Math.min(1,Math.max(0,(value-signal.min)/span)):0.5);
  if(binding.id)levels.set(binding.id,levels.get(binding.name));
 }
 root.querySelectorAll('.semantic-node').forEach(node=>{
  const names=[...node.querySelectorAll('.semantic-label')].flatMap(item=>{
   const raw=item.textContent.trim();
   return [raw,shortName(raw)];
  });
  const level=names.map(name=>levels.get(name)).find(value=>value!=null);
  node.classList.toggle('is-signaled',level!=null);
  if(level!=null)node.style.setProperty('--level',String(level));else node.style.removeProperty('--level');
 });
 root.querySelectorAll('.pm-flow-node').forEach(node=>{
  const level=levels.get(node.dataset.flowNode);
  node.classList.toggle('is-signaled',level!=null);
  if(level!=null)node.style.setProperty('--level',String(level));
 });
 root.querySelectorAll('[data-flow-edge]').forEach(edge=>{
  const column=edge.dataset.flowColumn;
  const signal=summary.signals.find(item=>item.name===column);
  const value=signal?columnValue(summary,column,index):null;
  const scale=signal&&finite(value)?Math.min(1,Math.abs(value)/Math.max(Math.abs(signal.min),Math.abs(signal.max),1e-9)):0;
  edge.setAttribute('stroke-width',signal? (1.4+scale*4.6).toFixed(2):'1.4');
  const text=root.querySelector(`[data-flow-label="${edge.dataset.flowEdge}"]`);
  if(text)text.textContent=`${edge.dataset.flowKind==='flow'?'flow':'connect'} · ${signal&&finite(value)?formatSample(value):'未绑定'}`;
 });
 const emphasis=[];
 const seenParts=new Set();
 for(const binding of bindings){
  if(!levels.has(binding.name)||seenParts.has(binding.name))continue;
  seenParts.add(binding.name);
  const value=columnValue(summary,binding.column,index);
  const part=input.parts?.find(item=>item.label===binding.name||shortName(item.label)===binding.name||shortName(item.label?.split('/').at(-1))===binding.name||item.path?.endsWith('/'+binding.name));
  const unit=signalUnits(input.units)[binding.column]||'';
  emphasis.push({id:part?.id,level:levels.get(binding.name),name:binding.name,value,unit,drive:binding.drive===true});
 }
 preview?.emphasize?.(emphasis.filter(item=>item.id));
 const readout=root.querySelector('[data-pm-scene-readout]');
 if(readout)readout.innerHTML=emphasis.slice(0,8).map(item=>`<span style="--level:${item.level}"><b>${esc(item.name)}</b><em>${esc(formatSample(item.value))}</em>${item.unit?`<i>${esc(item.unit)}</i>`:''}</span>`).join('');
}
