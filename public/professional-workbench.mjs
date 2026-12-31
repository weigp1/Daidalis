import {scadParameters,scadDependencies} from './scad-source.mjs';
import {isRecordedTrajectorySchema} from './legacy-names.mjs';
import {mountNativeGeometry} from './native-geometry.mjs';
import {mountDocumentViewer,normalizeSemanticGraph} from './document-viewer.mjs';
import {followFile,modelingEventTarget} from './professional-activity.mjs';
import {applySimulationFrame,formatSample,trajectoryData,playbackIndex,playbackRate,driveSignal,elementsFromGraph,matchSignals,recordedProvenance,renderSimulationStage,renderTrajectoryThumbnail,signalBindings,simulationStatus,signalSummaries,signalUnits,stageInput,structureFromSource,tableFromCsv} from './simulation-stage.mjs';
import {projectRelativePath} from './workspace-ui.mjs';
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const list=v=>Array.isArray(v)?v:[];
const observed=v=>{
 if(v===undefined||v===null)return '—';
 if(v&&typeof v==='object'&&v.batteryMillivolts!==undefined){const mode=Number(v.mode),switches=Array.from({length:8},(_,i)=>v['switch'+i]);return `t=${Number(v.time).toFixed(3)} s · ${v.batteryMillivolts} mV · ${mode===1?'Safe':mode===3?'Science':'模式'} (${v.mode}) · 开关 [${switches.join(', ')}]`;}
 if(v&&typeof v==='object'&&v.rows!==undefined&&v.counts)return `${v.rows} 行实际遥测；各消息计数见原生回执`;
 return typeof v==='object'?JSON.stringify(v):String(v);
};
const criterionTitle=c=>({'native:native-data':'原生链路与实际遥测','native:above-critical-preserved':'阈值以上保持 Science 与寄生负载开启','native:critical-safe-all-off':'临界低电量进入 Safe，八路全部关闭','native:reentry-preserved':'重新进入后保留阈值以上状态','native:reentry-rearms':'重新进入后，第二次低电量仍触发保护'}[c.id]||c.requirementId||c.id);

const statusName=s=>({ready:'可用',configured:'已配置',running:'执行中',queued:'排队中',completed:'执行完成',failed:'执行失败',blocked:'受阻',cancelled:'已停止',interrupted:'已中断',preparing:'准备中','not-prepared':'未准备'}[s]||s||'尚未检查');
const button=(action,label,extra='')=>`<button type="button" class="button compact" data-pm-action="${action}" title="${esc(label)}" ${extra}>${esc(label)}</button>`;
export function parseOutputSignals(value=''){
 const names=[];let depth=0,token='';for(const c of value){if(c==='[')depth++;if(c===']')depth--;if((c===','&&depth===0)||c==='\n'){if(token.trim())names.push(token.trim());token='';}else token+=c;}if(token.trim())names.push(token.trim());return names;
}
// Prefill only literal experiment annotations. Expressions stay with the compiler.
export function modelicaExperiment(source){
 const code=String(source).replace(/"(?:[^"\\]|\\.)*"|\/\/[^\n]*|\/\*[\s\S]*?\*\//g,' ');
 const experiments=[...code.matchAll(/\bannotation\s*\(\s*experiment\s*\(([^()]*)\)/g)];
 if(experiments.length!==1)return {};
 const values={};
 for(const item of experiments[0][1].split(',')){
  const match=/^\s*(StartTime|StopTime|Interval|Tolerance)\s*=\s*([+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)\s*$/.exec(item);
  if(match&&Number.isFinite(Number(match[2])))values[match[1]]=Number(match[2]);
 }
 const {StartTime:startTime=0,StopTime:stopTime,Interval:interval,Tolerance:tolerance}=values;
 if(!(stopTime>startTime))return {};
 const count=Math.round((stopTime-startTime)/interval);
 return {startTime,stopTime,...(count>=2&&count<=20000?{numberOfIntervals:count}:{}),
  ...(tolerance>=1e-12&&tolerance<=.1?{tolerance}:{})};
}
export function numericModelParameters(source=''){
 try{const json=JSON.parse(source);if(json&&typeof json==='object'&&json.parameters)return Object.entries(json.parameters).filter(([k,v])=>/^[A-Za-z_]\w*$/.test(k)&&['number','boolean'].includes(typeof v)).map(([name,value])=>({name,value}));}catch{}
 const rows=[];const pattern=/\bparameter\s+(?:Real|Integer|SI\.\w+|Modelica\.Units\.SI\.\w+)\s+([A-Za-z_]\w*)\s*(?:\([^;]*?\))?\s*=\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)/g;
 for(const match of source.matchAll(pattern))if(rows.length<100)rows.push({name:match[1],value:Number(match[2])});for(const match of source.matchAll(/\bparameter\s+Boolean\s+([A-Za-z_]\w*)\s*=\s*(true|false)/g))if(rows.length<100)rows.push({name:match[1],value:match[2]==='true'});if(!/\b(model|package)\s+\w/.test(source)){for(const m of source.matchAll(/^\s*([A-Za-z_]\w*)\s*=\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+))\s*;/gm))if(rows.length<100)rows.push({name:m[1],value:Number(m[2])});}return rows;
}
function analysisUsages(source){
 return [...source.matchAll(/\banalysis\s+(?!def\b)([A-Za-z_]\w*)\b/g)].map(match=>({name:match[1],index:match.index}));
}
function usageBindsSubject(source,usage){
 return /\bsubject\s+[A-Za-z_]\w*\s*=/.test(source.slice(usage.index,usage.index+1200));
}
/** Prefer an analysis usage that assigns its subject. An analysis def only declares the subject and cannot run. */
export function inferModelName(source=''){
 const pkg=/\bpackage\s+([A-Za-z_]\w*)/.exec(source)?.[1],model=/\bmodel\s+([A-Za-z_]\w*)/.exec(source)?.[1];
 if(model)return [pkg,model].filter(Boolean).join('.');
 const usages=analysisUsages(source),bound=usages.find(usage=>usageBindsSubject(source,usage));
 const analysis=/\banalysis\s+def\s+([A-Za-z_]\w*)/.exec(source)?.[1],calc=/\bcalc\s+def\s+([A-Za-z_]\w*)/.exec(source)?.[1];
 return [pkg,(bound||usages[0])?.name||analysis||calc].filter(Boolean).join('::');
}
function modelRows(data){return list(data?.models||data?.files||data);}
export function preferredModel(rows=[]){const paths=modelRows(rows).map(item=>item.path||item.name||'').filter(Boolean);return paths.find(path=>/\.sysml$/i.test(path)&&!/\.appearance\.sysml$/i.test(path))||paths.find(path=>/\.mo$/i.test(path))||paths.find(path=>/\.cir$/i.test(path))||paths.find(scadPath)||'';}
function jobRows(data){return list(data?.jobs||data);}
function jobLabel(job,withId){const name=(job.model?.path||job.modelName||job.operation||'作业').split('/').at(-1),variant=typeof job.parameters?.applyProtection==='boolean'?(job.parameters.applyProtection?' · 修复版':' · 原始版'):'';return `${name}${variant} · ${statusName(job.status)}${withId?` · ${(job.id||job.jobId||'').slice(-6)}`:''}`;}
function jobButton(job,withId){return button('job',jobLabel(job,withId),`data-job="${esc(job.id||job.jobId)}"`);}
function jobMenu(jobs,ui){const shown=jobs.slice(0,30);if(!shown.length)return '';const selected=ui.selectedJobId||ui.currentJob?.id||ui.currentJob?.jobId,primary=shown.find(job=>(job.id||job.jobId)===selected)||shown[0],rest=shown.filter(job=>job!==primary);return jobButton(primary,false)+(rest.length?`<details class="pm-menu-more"><summary>展开全部 · ${shown.length}</summary>${rest.map(job=>jobButton(job,true)).join('')}</details>`:'');}
export function professionalPreviewRows(table={}){
 const rows=list(table.rows),limit=2000;
 // The document viewer caps CSV previews at 2000 rows. Sample the entire
 // trajectory before passing it in, so the end of a simulation stays visible.
 return rows.length<=limit?rows:Array.from({length:limit},(_,i)=>rows[Math.round(i*(rows.length-1)/(limit-1))]);
}
function scadPath(value){return /\.scad$/i.test(String(value||''));}
function pngBytes(bytes){return bytes?.length>=8&&bytes[0]===0x89&&bytes[1]===0x50&&bytes[2]===0x4e&&bytes[3]===0x47;}
function sourceDirty(ui){const source=ui.draft??'';return Boolean(ui.model&&source!==(ui.model.content??ui.model.source??''));}
function liveSimulation(job){return Boolean(job&&job.operation==='simulate'&&!scadPath(job.model?.path)&&['queued','running'].includes(job.status));}
function resultView(result){
 if(!result)return '';
 const checks=list(result.verification?.checks),files=list(result.artifacts);
 const trajectory=result.receipt?.runnerReceipt?.trajectory;
 const sourceRows=trajectory?.sourceRows;
 const timing=trajectory?.timing;
 const requested=result.receipt?.runnerReceipt?.experiment?.stepSize;
 const interval=timing?.minInterval>0&&timing.maxInterval>=timing.minInterval
  ?formatSample(timing.minInterval)+(formatSample(timing.minInterval)===formatSample(timing.maxInterval)?'':' – '+formatSample(timing.maxInterval)):'';
 const timingNote=interval?`<div class="pm-timing">${requested?`<span>请求步长 <b>${formatSample(requested)} s</b></span>`:''}<span>实际输出间隔 <b>${interval} s</b></span><span>${timing.complete?'覆盖完整时段':'时段不完整'}</span></div>`:'';
 const passed=checks.filter(c=>c.passed===true).length;
 const exported=result.table?.rowCount??result.table?.rows?.length;
 const sampleNote=sourceRows>exported?`求解器输出 ${esc(sourceRows)} 行，CSV 抽样导出 ${esc(exported)} 行`:`完整结果 ${esc(exported)} 行`;
 return `<div class="pm-result-summary" data-pm-result-job="${esc(result.jobId)}" data-pm-result-status="${esc(result.status)}"><strong>${esc(statusName(result.status))}</strong><span title="${esc(result.tool?.version||'')}">${esc(result.tool?.id||'OpenModelica')} ${esc(result.tool?.id==='ngspice'?(String(result.tool.version||'').match(/ngspice-([^\s:*]+)/i)?.[1]||''):result.tool?.version||'')}</span><code>${esc(result.model?.path||'')}</code><small>受测源版本 ${esc(result.model?.sha256||result.inputHash||'未记录')}</small></div>${timingNote}${checks.length?`<details class="pm-verification" open><summary>工程判据 · ${passed} / ${checks.length} 项通过</summary><table class="pm-checks"><thead><tr><th>判据</th><th>实际值</th><th>结果</th></tr></thead><tbody>${checks.map(c=>`<tr data-check-status="${c.passed===false?'failed':c.passed===true?'passed':'unknown'}"><td>${esc(criterionTitle(c))}${c.variable?' · '+esc(Object.hasOwn(metrics,c.metric)?criterionText(c):c.variable):''}</td><td title="${esc(typeof(c.actual??c.value)==='object'?JSON.stringify(c.actual??c.value):c.actual??c.value)}">${esc(typeof c.actual==='number'?formatSample(c.actual):observed(c.actual??c.value))}</td><td title="${esc(c.reason||'')}">${esc(c.passed===true?'通过':c.passed===false?'未通过':'未判定')}</td></tr>`).join('')}</tbody></table></details>`:'<p class="muted">本次未指定工程判据；执行完成不代表需求通过。</p>'}${result.executionSucceeded&&result.verification?.status==='failed'?'<p class="pm-error">本次执行完成，但存在未通过的工程判据。</p>':''}${result.integrity?.verified===false?'<p class="pm-error">结果完整性校验未通过；不展示为有效仿真。</p>':''}${result.integrity?.verified===true&&result.table?.rows?.length?`<p class="document-data-note">${sampleNote}，下方预览 ${result.table.rows.length} 行，保留首尾采样。预览可能省略局部变化。</p>`:''}${result.integrity?.verified===true&&!result.table?.rows?.length?'<div data-pm-geometry></div>':''}<div data-pm-result-viewer></div><details><summary>求解诊断与执行回执</summary><pre>${esc(JSON.stringify({executionSucceeded:result.executionSucceeded,verification:result.verification,diagnostics:result.diagnostics,receipt:result.receipt,integrity:result.integrity},null,2))}</pre></details>${files.length?`<div class="pm-files">${files.map(f=>button('file',(/\.(csv|stl)$/i.test(f.path)?'下载 · ':'')+(f.name||f.path),`data-path="${esc(f.path)}"`)).join('')}</div>`:''}`;
}
const metrics={initial:'初值',final:'终值',min:'最小值',max:'最大值',mean:'均值'};
function criterionText(c){
 return `${c.variable} · ${metrics[c.metric]} ${c.operator} ${c.expected}${c.tolerance?' ± '+c.tolerance:''}`;
}
export function recordedCriteria(manifest){
 const criteria=list(manifest?.criteria);
 if(!criteria.length||criteria.length>100)return [];
 const ids=new Set();
 for(const c of criteria){
  if(!c||typeof c.id!=='string'||!c.id.trim()||ids.has(c.id)||typeof c.variable!=='string'||!c.variable||
     !Object.hasOwn(metrics,c.metric)||!['<','<=','==','>=','>'].includes(c.operator)||!Number.isFinite(c.expected)||
     (c.tolerance!==undefined&&(!Number.isFinite(c.tolerance)||c.tolerance<0)))return [];
  ids.add(c.id);
 }
 return criteria.map(({id,variable,metric,operator,expected,tolerance})=>({id,variable,metric,operator,expected,...(tolerance!==undefined?{tolerance}:{})}));
}
function criteriaForm(ui){
 if(ui.recipeError)return `<p class="pm-error" role="alert">${esc(ui.recipeError)}</p>`;
 const rules=recordedCriteria(ui.simulationRecipe??ui.recordedManifest);
 if(!rules.length)return '';
 return `<details class="pm-criteria"><summary>工程判据 · ${rules.length} 项</summary>
 <label><input type="checkbox" name="useCriteria" ${ui.useCriteria===false?'':'checked'}>本次运行重新计算以下判据</label>
 <ul>${rules.map(c=>`<li>${esc(criterionText(c))}</li>`).join('')}</ul></details>`;
}
const fmiFields={startTime:'开始 / s',stopTime:'结束 / s',stepSize:'步长 / s',tolerance:'相对容差'};
function fmiSettings(values={}){
 return `<p class="muted">留空沿用模型或 FMU 默认值。输出采样间隔可能与步长不同。</p>
 <div class="pm-simulation">${Object.entries(fmiFields).map(([key,label])=>`<label>${label}
 <input type="number" step="any" name="fmi:${key}" data-pm-fmi="${key}" placeholder="默认" value="${esc(values[key]??'')}" ${key==='tolerance'?'min="1e-12" max="0.1"':''}></label>`).join('')}</div>`;
}
export function fmiOverrides(values){
 const result={};
 for(const [key,label] of Object.entries(fmiFields)){
  const raw=values['fmi:'+key];
  if(raw==null||String(raw).trim()==='')continue;
  const value=Number(raw);
  if(!Number.isFinite(value)||Math.abs(value)>1e10)throw Error(label+' 超出有效范围');
  result[key]=value;
 }
 if(result.stepSize<=0)throw Error('步长必须大于零');
 if(result.tolerance<1e-12||result.tolerance>0.1)throw Error('相对容差应在 1e-12 到 0.1 之间');
 if(result.stopTime<=result.startTime)throw Error('结束时间必须晚于开始时间');
 return result;
}
export function renderProfessionalWorkbench(ui={}){
 const source=ui.draft??ui.model?.content??ui.model?.source??'',dirty=sourceDirty({draft:source,model:ui.model}),models=modelRows(ui.models),jobs=jobRows(ui.jobs),params=numericModelParameters(source);
 const path=ui.path||'',sysml=/\.sysml$/i.test(path),mo=/\.mo$/i.test(path),expanded=ui.expanded||'source';
 const live=liveSimulation(ui.currentJob),input=live?null:stageInput(ui);
 const pending=ui.pendingSource?`<p class="pm-pending" role="status">已有新版本 ${button('accept-version','载入新版本')}</p>`:'';
 const modelTabs=sysml?[['diagram','模型图'],['outline','大纲'],['diagnostics','诊断'],['constraints','约束']]:[];
 const sourceView=modelTabs.some(([id])=>id===ui.sourceView)?ui.sourceView:'code';
 const sourceTab=(id,label)=>`<button type="button" class="pm-source-tab${sourceView===id?' active':''}" data-pm-action="source-tab" data-source-view="${id}" role="tab" aria-selected="${sourceView===id}">${label}</button>`;
 const sourceTabs=modelTabs.length?`<div class="pm-source-tabs" role="tablist">${sourceTab('code','源码')}${modelTabs.map(([id,label])=>sourceTab(id,label)).join('')}</div>`:'';
 const sourceEditor=`<div class="pm-source-actions">${button('save',dirty?'保存修改':'保存模型',ui.busy?'disabled':'')}${button('check','校验模型',ui.busy?'disabled':'')}${ui.model?.sha256?`<small>版本 ${esc(ui.model.sha256.slice(0,12))}${dirty?' · 未保存修改':''}</small>`:''}</div><label class="pm-source-label">原生模型源码<textarea data-pm-field="source" spellcheck="false" aria-label="原生模型源码">${esc(source)}</textarea></label>`;
 const sourcePreview=`<div class="pm-source-preview"><div data-pm-structure></div></div>`;
 const checkNote=expanded==='source'&&sourceView==='diagnostics'&&ui.checkResult?`<p role="status">${ui.checkResult.executionSucceeded?'校验通过':'校验未通过'}</p>`:'';
 const sourceDetail=`${pending}${checkNote}${sourceTabs}${sourceView==='code'?sourceEditor:sourcePreview}`;
 const simStale=!live&&ui.simulationStale&&input?'<p class="pm-pending" role="status">上一版仿真</p>':'';
 const failedResult=ui.result?.integrity?.verified===false||ui.result?.executionSucceeded===false||ui.result?.status==='failed';
 const simVerdict=live?'running':failedResult?'failed':input?((list(input.checks).some(c=>c.passed===false)||ui.result?.verification?.status==='failed')?'failed':list(input.checks).length&&input.checks.every(c=>c.passed===true)?'passed':'ready'):ui.simulationStale?'stale':'empty';
 const simChip=`<span class="pm-tab-chip"><i class="pm-chip-dot state-${simVerdict}"></i>${({running:'进行中',failed:'未通过',passed:'判据通过',ready:'有轨迹',stale:'上一版',empty:'未开始'})[simVerdict]}</span>${!live&&input?renderTrajectoryThumbnail(input.table):''}`;
 const sourceChip=dirty?`<span class="pm-tab-chip"><i class="pm-chip-dot state-warn"></i>未保存</span>`:ui.model?.sha256?`<span class="pm-tab-chip"><i class="pm-chip-dot state-empty"></i>${esc(ui.model.sha256.slice(0,6))}</span>`:'';
 const tabButton=(name,label,chip)=>`<button type="button" class="pm-tab${expanded===name?' active':''}" data-pm-action="tab" data-tab="${name}" role="tab" aria-selected="${expanded===name}">${label}${chip}</button>`;
 const tabRail=`<div class="pm-tab-rail" role="tablist">${tabButton('source','模型',sourceChip)}${tabButton('simulation','仿真',simChip)}${ui.followHint?`<button type="button" class="pm-follow-hint" data-pm-action="tab" data-tab="${esc(ui.followHint.tab||'source')}">Agent 更新了${esc(ui.followHint.label||'模型')} · 查看</button>`:''}</div>`;
 // 外形统一走 OpenSCAD：舞台只呈现几何网格（STL），模型标签和仿真标签共用同一舞台。
 let stage='';
 if((sysml||scadPath(path))&&(ui.shapeGeometryBytes||ui.shapePreviewUrl)){stage=`<div class="pm-focus-stage" data-pm-stage-kind="shape"><div data-pm-shape-geometry></div></div>`;}
 const simBody=expanded!=='simulation'?'':live?`<p role="status">仿真进行中${ui.currentJob?.id||ui.currentJob?.jobId?` · ${esc(ui.currentJob.id||ui.currentJob.jobId)}`:''} ${button('cancel','停止执行')}</p>`:input?`${simStale}${resultView(ui.result)}${renderSimulationStage({...input,sampleIndex:ui.sampleIndex,playing:ui.playing,speed:ui.speed},{scope:'timeline'})}`:failedResult?resultView(ui.result):'<p class="muted">仿真尚未开始</p>';
 const simForm=expanded!=='simulation'?'':`<form data-pm-form="run"><fieldset ${ui.busy?'disabled':''}>${sysml||mo?`<details class="pm-sim-options"><summary>仿真设置</summary><label>${sysml?'SysML analysis / calc 完全限定名':'模型类名'}<input data-pm-field="modelName" name="modelName" value="${esc(ui.modelName||'')}" placeholder="${sysml?'Package::Check':'Package.Model'}"></label>${sysml?(st=>`<p class="pm-sim-status" data-sim-state="${st.state}" role="status">${esc(st.message)}</p>`)(simulationStatus({manifest:ui.recordedManifest,siblings:ui.siblings,path,source})):''}${sysml?`<label>FMU 项目相对路径<input name="fmuPath" data-pm-field="fmuPath" value="${esc(ui.fmuPath||'')}" placeholder="models/SimpleDecay.fmu"></label>${fmiSettings(ui.fmiValues)}`:''}<details><summary>参数覆盖</summary><div class="pm-parameters">${params.map(p=>`<label>${esc(p.name)}<input name="parameter:${esc(p.name)}" data-pm-parameter="${esc(p.name)}" ${typeof p.value==='boolean'?`type="checkbox" ${ui.parameters?.[p.name]??p.value?'checked':''}`:`type="number" step="any" value="${esc(ui.parameters?.[p.name]??p.value)}"`}></label>`).join('')}</div></details>${mo?`<div class="pm-simulation"><label>开始 / s<input type="number" name="startTime" step="any" value="${esc(ui.startTime??0)}"></label><label>结束 / s<input type="number" name="stopTime" step="any" value="${esc(ui.stopTime??172800)}"></label><label>输出区间数<input type="number" name="numberOfIntervals" min="2" max="20000" value="${esc(ui.numberOfIntervals??2880)}"></label><label>相对容差<input name="tolerance" type="number" step="any" min="1e-12" max="0.1" value="${esc(ui.tolerance??1e-6)}"></label></div><label>输出信号（逗号或换行分隔，留空保留全部）<textarea name="signals" rows="2" placeholder="stateOfCharge, temperature, downlink.deliveredBits">${esc((ui.signals||[]).join(', '))}</textarea></label>`:''}</details>`:''}${criteriaForm(ui)}<div class="pm-run-actions">${ui.recordedManifest?button('recorded',recordedProvenance(ui.recordedManifest.provenance)==='fmu-run'?'查看已记录轨迹':recordedProvenance(ui.recordedManifest.provenance)==='agent-authored'?'查看示意轨迹':'查看示例轨迹'):''}<button type="submit" name="operation" value="simulate" class="button primary">${sysml?'运行 FMI 仿真':'运行仿真'}</button></div></fieldset></form>`;
 const others=`<details class="pm-other"><summary>其他模型</summary><h3>项目模型</h3>${models.map(m=>button('model',(m.path||m.name||'').split('/').at(-1),`data-path="${esc(m.path||m.name)}"`)).join('')||'<p class="muted">尚无原生模型。</p>'}${button('new','新建模型')}${button('new-scad','新建 SCAD')}<details><summary>STF 工程资产</summary>${button('case','从空目录建立 STF 工程','data-variant="from-zero"')}${button('case','接管 STF 低电量变更','data-variant="existing-change"')}</details><h3>执行记录</h3>${jobMenu(jobs,ui)||'<p class="muted">尚无执行记录。</p>'}</details>`;
 if(scadPath(path)){
  const result=ui.shapeResult,running=ui.shapeStage==='running',failed=ui.shapeStage==='failed';
  const fields=scadParameters(source);
  const controls=fields.map(({name,value})=>`<label>${esc(name)}<input data-pm-parameter="${esc(name)}" name="parameter:${esc(name)}" ${typeof value==='boolean'?`type="checkbox" ${ui.parameters?.[name]??value?'checked':''}`:`type="number" step="any" required value="${esc(ui.parameters?.[name]??value)}"`}></label>`).join('');
  const downloads=result?.integrity?.verified?list(result.artifacts).filter(f=>/\.(stl|png|csg)$/i.test(f.path)).map(f=>button('file','下载 '+f.path.split('.').at(-1).toUpperCase(),`data-job="${esc(result.jobId)}" data-path="${esc(f.path)}"`)).join(''):'';
  const stale=dirty||ui.shapeStale||(ui.shapeSourceSha&&ui.model?.sha256!==ui.shapeSourceSha);
  const diagnostics=result?.diagnostics||result?.error||ui.shapeJob?.error||ui.shapeJob?.reason;
  const overrides=Object.entries(result?.receipt?.parameters||{}).map(([k,v])=>k+' = '+v).join(', ');
  return `<section class="professional-workbench pm-scad">
   <div class="pm-toolbar"><h2>OpenSCAD</h2><code>${esc(path)}</code>${button('focus','展开工作区')}${button('refresh','刷新')}${button('prepare','准备环境')}</div>
   ${ui.error?`<p class="pm-error" role="alert">${esc(ui.error)}</p>`:''}
   <form data-pm-form="run"><fieldset ${running||ui.busy?'disabled':''}>
    <div class="pm-run-actions"><button class="button primary" value="simulate" type="submit">${running?'执行中…':'渲染模型'}</button>
    ${controls?button('defaults','恢复参数'):''}${downloads}</div>
    ${controls?`<div class="pm-scad-fields">${controls}</div>`:''}
   </fieldset></form>
   <div class="pm-scad-state" role="status" data-shape-stage="${ui.shapeStage||'empty'}">
    ${running?'正在执行 OpenSCAD '+button('stop-shape','停止'):failed?'执行失败':result?.operation==='check'?'校验通过':stage?(ui.shapeSourceSha?'渲染完成':'存档预览'):'设置参数后渲染，生成 STL 和 PNG'}
    ${overrides?`<code>作业参数 · ${esc(overrides)}</code>`:''}
    <span data-shape-stale ${stage&&stale?'':'hidden'}>上次渲染 · 当前修改尚未应用</span>
    ${diagnostics?`<details ${failed?'open':''}><summary>编译诊断</summary><pre>${esc(typeof diagnostics==='string'?diagnostics:JSON.stringify(diagnostics,null,2))}</pre></details>`:''}
   </div>
   <div class="pm-scad-body">${stage||'<div class="pm-scad-empty">三维预览 · 等待网格</div>'}<div class="pm-detail">${sourceDetail}${others}</div></div></section>`;
 }
 const detail=expanded==='simulation'?`${simBody}${simForm}${others}`:`${sourceDetail}${others}`;
 return `<section class="professional-workbench pm-focus-layout${stage?'':' pm-no-stage'}"><div class="pm-toolbar"><h2>专业模型</h2>${button('focus','展开工作区')}${button('refresh','刷新')}</div>${ui.error?`<p class="pm-error" role="alert">${esc(ui.error)}</p>`:''}${ui.notice?`<p role="status">${esc(ui.notice)}</p>`:''}<div class="pm-environment">${button('prepare',ui.preparing?'正在准备环境…':'准备 / 连接环境',ui.preparing?'disabled':'')}</div>${tabRail}${stage}<div class="pm-detail">${detail}</div></section>`;
}
export function createProfessionalWorkbench({api,getProject,onOpenPath=()=>{},onFocus=()=>{},onError=()=>{}}={}){
 const states=new Map();let host,projectId,viewer,timer,playTimer,events,hintTimer;
 const current=()=>{const id=getProject()?.id;if(!id)throw Error('请先选择项目');if(!states.has(id))states.set(id,{expanded:'source',userFocus:false,parameters:{},path:'',draft:'',models:[],jobs:[],request:0,shapeStage:'empty'});return [id,states.get(id)];};
 const base=id=>'/api/projects/'+encodeURIComponent(id)+'/professional';
 const workspaceFile=(id,path)=>api('/api/projects/'+encodeURIComponent(id)+'/workspace/file?path='+encodeURIComponent(path));
 const jobIdOf=job=>job?.id||job?.jobId;
 function paintFrame(){const [,ui]=current();const input=stageInput(ui);if(!host||!input||liveSimulation(ui.currentJob))return;applySimulationFrame(host,{...input,sampleIndex:ui.sampleIndex});}
 function stopPlay(){if(playTimer!=null)cancelAnimationFrame(playTimer);playTimer=null;}
 function sourceFocused(){return typeof document!=='undefined'&&host?.contains(document.activeElement)&&document.activeElement?.dataset?.pmField==='source';}
 function seek(ui,index){
  ui.playing=false;
  stopPlay();
  ui.sampleIndex=index;
  const play=host?.querySelector('[data-pm-action="play"]');
  if(play)play.textContent='播放';
  paintFrame();
 }
 function syncPlay(){
  stopPlay();
  const [,ui]=current();
  if(!ui.playing||ui.expanded!=='simulation')return;
  const input=stageInput(ui);
  if(!input||liveSimulation(ui.currentJob)){ui.playing=false;return;}
  const data=trajectoryData(input.table),last=data.rows.length-1;
  if(last<1){seek(ui,0);return;}
  const origin=(ui.sampleIndex??last)>=last?0:ui.sampleIndex;
  ui.sampleIndex=origin;
  paintFrame();
  const rate=playbackRate(data,ui.speed);
  const start=performance.now();
  function tick(now){
   if(!ui.playing||!host?.isConnected||getProject()?.id!==projectId)return;
   const index=playbackIndex(data,origin,Math.max(0,now-start)*rate/1000);
   if(index===last){seek(ui,last);return;}
   if(ui.sampleIndex!==index){ui.sampleIndex=index;paintFrame();}
   playTimer=requestAnimationFrame(tick);
  }
  playTimer=requestAnimationFrame(tick);
 }
 function draw(){if(!host?.isConnected||getProject()?.id!==projectId)return;const [,ui]=current();if(sourceFocused()){ui.stale=true;return;}ui.stale=false;viewer?.destroy?.();viewer=null;host.innerHTML=renderProfessionalWorkbench(ui);
  const mounted=[];let structureViewer=null;
  const viewModel=ui.semantic,viewFile=ui.semanticFile||{name:ui.path,path:ui.path,type:'sysml',content:ui.draft||''};
  if(ui.expanded==='source'&&['diagram','outline','diagnostics','constraints'].includes(ui.sourceView)&&viewModel&&/\.sysml$/i.test(viewFile.path||ui.path||'')){const structureHost=host.querySelector('[data-pm-structure]');if(structureHost){structureViewer=mountDocumentViewer(structureHost,{file:viewFile,model:viewModel,tab:ui.sourceView,onOpenPath});mounted.push(structureViewer);if(ui.sourceView==='diagram'){const input=stageInput(ui);if(input){const names=[...new Set(matchSignals(signalSummaries(input.table,{checks:input.checks,receipt:input.receipt}).signals.map(signal=>signal.name),structureFromSource(input.source).elements.concat(elementsFromGraph(input.graph)),input.bindings).map(item=>item.name))];const frame=()=>structureViewer.frameLabels?.(names);requestAnimationFrame(()=>requestAnimationFrame(frame));setTimeout(frame,250);}}}}
  const geometryHost=host.querySelector('[data-pm-shape-geometry]');if(geometryHost){
   if(ui.shapeGeometryBytes)try{
    mounted.push(mountNativeGeometry(geometryHost,{bytes:ui.shapeGeometryBytes,name:ui.shapeGeometryName||'几何',preview:ui.shapePreviewUrl,state:ui.shapeCamera??={}}));
   }catch(error){geometryHost.textContent=error.message;}
   if(ui.shapePreviewUrl&&!geometryHost.querySelector('canvas')){
    const img=document.createElement('img');img.src=ui.shapePreviewUrl;img.alt='OpenSCAD 原生预览';geometryHost.append(img);
   }
  }
  if(ui.expanded==='simulation'&&!ui.playing)paintFrame();
  viewer={destroy(){stopPlay();for(const item of mounted)item?.destroy?.();}};syncPlay();}
 async function refresh(){const [id,ui]=current(),request=++ui.request;try{const [catalog,models,jobs]=await Promise.all([api(base(id)),api(base(id)+'/models'),api(base(id)+'/jobs')]);if(request!==ui.request)return;Object.assign(ui,{catalog,models,jobs,error:''});if(!ui.path){const chosen=preferredModel(models);if(chosen)await openPath(chosen);if(request!==ui.request)return;}if(!scadPath(ui.path)&&!ui.shapePreviewUrl&&ui.shapeStage!=='running'){const shape=jobRows(jobs).find(job=>scadPath(job.model?.path)&&job.operation==='simulate'&&jobIdOf(job));if(shape)await loadShapeJob(jobIdOf(shape));if(request!==ui.request)return;await loadArchivedShape();}if(!ui.currentJob&&!ui.selectedJobId){const sim=jobRows(jobs).find(job=>job.operation==='simulate'&&(!ui.path||job.model?.path===ui.path)&&!scadPath(job.model?.path)&&['completed','queued','running'].includes(job.status));if(sim)await selectJob(jobIdOf(sim));}if(request===ui.request&&!stageInput(ui)&&ui.recordedManifest){try{await openRecorded({expand:false});}catch{/* The recorded trajectory is not readable. */}}}catch(e){ui.error=e.message;throw e;}finally{draw();}}
 async function refreshModelList(){const [id,ui]=current(),request=ui.request;try{const models=await api(base(id)+'/models');if(request!==ui.request||getProject()?.id!==id)return;ui.models=models;draw();}catch{/* Model listing is refreshed on the next interaction. */}}
 async function loadModelContext(){const [id,ui]=current();ui.recordedManifest=null;ui.simulationRecipe=null;ui.siblings=null;ui.semantic=null;ui.semanticFile=null;ui.semanticGraph=null;const path=ui.path;
  ui.recipeError='';
  const recipePath=modelRows(ui.models).find(m=>m.path===path)?.recipePath;
  if(recipePath){
   try{
    const file=await workspaceFile(id,recipePath);
    const recipe=JSON.parse(file.content);
    if(recipe?.schema!=='daidalis-simulation-v1'||!recordedCriteria(recipe).length)throw Error('无效的工程判据');
    if(ui.path!==path||getProject()?.id!==id)return;
    ui.simulationRecipe=recipe;
   }catch{
    if(ui.path!==path||getProject()?.id!==id)return;
    ui.recipeError=`无法读取 ${recipePath}，请检查仿真判据。`;
   }
  }
  const modelica=/\.mo$/i.test(path);
  if(modelica&&recipePath)return;
  if(modelica){
   // A sibling SysML model may provide units and verification inputs. Never
   // display its FMU recording as the result of the Modelica experiment.
   const sibling=path.replace(/\.mo$/i,'.sysml');
   if(!modelRows(ui.models).some(m=>m.path===sibling))return;
   ui.useCriteria=false;
  }else if(!/\.sysml$/i.test(path))return;
  const manifestPath=path.replace(/\.(?:sysml|mo)$/i,'.recorded.json');
  try{
   const file=await workspaceFile(id,manifestPath);
   const manifest=JSON.parse(file.content);
   if(ui.path!==path||getProject()?.id!==id)return;
   if(isRecordedTrajectorySchema(manifest?.schema)&&typeof manifest.csv==='string'){
    if(modelica)ui.simulationRecipe=manifest;
    else ui.recordedManifest={...manifest,path:manifestPath};
   }
  }catch{/* A recording is optional. */}
  if(modelica||ui.path!==path||getProject()?.id!==id)return;
  try{const dir=ui.path.includes('/')?ui.path.replace(/\/[^/]*$/,''):'.';const listing=await api('/api/projects/'+encodeURIComponent(id)+'/workspace/files?path='+encodeURIComponent(dir));const names=(listing.entries||[]).map(entry=>entry?.path).filter(item=>typeof item==='string');ui.siblings={fmus:names.filter(item=>/\.fmu$/i.test(item)),csvs:names.filter(item=>/\.csv$/i.test(item))};const status=simulationStatus({manifest:ui.recordedManifest,siblings:ui.siblings,path:ui.path,source:ui.draft||''});if(status.fmu)ui.fmuPath=status.fmu;}catch{ui.siblings=null;}try{const model=await api('/api/projects/'+encodeURIComponent(id)+'/workspace/model?path='+encodeURIComponent(ui.path));if(getProject()?.id!==id)return;ui.semantic=model.semantic;ui.semanticFile=model.file;ui.semanticGraph=normalizeSemanticGraph(model.semantic,{path:ui.path});}catch{ui.semantic=null;ui.semanticGraph=null;}}
 async function openPath(input,{follow=false}={}){const [id,ui]=current(),path=projectRelativePath(input,getProject()?.folderPath),request=ui.modelRequest=(ui.modelRequest||0)+1;if(follow&&sourceDirty(ui)){ui.pendingSource={path};draw();return;}if(follow&&ui.path===path&&ui.model?.sha256&&ui.model.sha256===ui.pendingSha){ui.pendingSha=null;return;}if(ui.model&&ui.draft!==ui.model.content)ui.drafts={...ui.drafts,[ui.model.path]:ui.draft};const model=await api(base(id)+'/model?path='+encodeURIComponent(path));if(request!==ui.modelRequest||getProject()?.id!==id)return;if(ui.path&&ui.path!==path){
  // A result and its verification belong to the selected model. The previous
  // job remains available in the execution history, including running jobs.
  ui.jobRequest=(ui.jobRequest||0)+1;
  ui.currentJob=null;ui.result=null;ui.selectedJobId=null;
  ui.simulationStale=false;ui.checkResult=null;ui.checkJob=null;
  ui.notice='';ui.sampleIndex=null;ui.autoFocusSim=false;
 }
 if(scadPath(path)||scadPath(ui.path)){
  ui.shapeRequest=(ui.shapeRequest||0)+1;
  clearShapePreview(ui);
  Object.assign(ui,{shapeJob:null,shapeResult:null,shapePath:scadPath(path)?path:'',shapeStage:'empty',shapeLoading:false,shapeWriteSha:null,shapeCamera:{},shapeSourceSha:null,shapeStale:false,expanded:'source'});
 }
 ui.model={...model,content:model.content??model.source??model.file?.content??''};ui.path=model.path||path;ui.draft=ui.drafts?.[ui.path]??ui.model.content;ui.modelName=inferModelName(ui.draft);
 if(/\.mo$/i.test(ui.path)){
  const experiment=modelicaExperiment(ui.draft);
  ui.startTime=experiment.startTime??0;
  ui.stopTime=experiment.stopTime??172800;
  ui.numberOfIntervals=experiment.numberOfIntervals??2880;
  ui.tolerance=experiment.tolerance??1e-6;
 }
 ui.speed=undefined;ui.fmuPath='';ui.fmiValues={};ui.useCriteria=true;ui.parameters={};ui.signals=[];ui.recordedView=null;ui.playing=false;ui.pendingSource=null;ui.pendingSha=null;ui.error='';if(/\.sysml$/i.test(ui.path||'')&&!/\.appearance\.sysml$/i.test(ui.path||'')){ui.simEpoch=(ui.simEpoch||0)+1;const jobSha=ui.currentJob?.model?.sha256||ui.result?.model?.sha256;if(jobSha&&ui.model?.sha256&&jobSha!==ui.model.sha256)ui.simulationStale=true;}await loadModelContext();
 if(scadPath(path)&&request===ui.modelRequest){
  const latest=jobRows(ui.jobs).find(j=>j.model?.path===path&&j.operation==='simulate');
  if(latest)await loadShapeJob(jobIdOf(latest),{restore:true});
  else await loadArchivedShape();
 }
 if(request!==ui.modelRequest||getProject()?.id!==id)return;draw();}
 async function openRecorded({expand=true}={}){const [id,ui]=current();let manifest=ui.recordedManifest;
  if(!manifest)return;
  // A successful job replaces the manifest, including its pinned CSV path.
  if(manifest.path&&expand){
   const file=await workspaceFile(id,manifest.path);
   const updated=JSON.parse(file.content);
   if(!isRecordedTrajectorySchema(updated?.schema)||typeof updated.csv!=='string')throw Error('轨迹记录格式无效');
   if(ui.recordedManifest!==manifest||getProject()?.id!==id)return;
   manifest=ui.recordedManifest={...updated,path:manifest.path};
  }
  const csvPath=String(manifest.csv).includes('/')?manifest.csv:String(manifest.path||'').replace(/[^/]*$/,'')+manifest.csv;const file=await workspaceFile(id,csvPath);if(ui.recordedManifest!==manifest||getProject()?.id!==id)return;const table=tableFromCsv(file.content);if(!table.rows.length)throw Error('记录轨迹没有采样');ui.recordedView={provenance:recordedProvenance(manifest.provenance),note:typeof manifest.note==='string'?manifest.note:'',units:signalUnits(manifest.units),bindings:signalBindings(manifest.bindings),drive:driveSignal(manifest.drive),table,checks:Array.isArray(manifest.checks)?manifest.checks:[],receipt:manifest.receipt&&typeof manifest.receipt==='object'?manifest.receipt:null};ui.sampleIndex=table.rows.length-1;ui.playing=false;ui.notice='';ui.error='';if(expand)ui.expanded='simulation';ui.result=null;ui.currentJob=null;draw();}
 async function loadArchivedShape(){const [id,ui]=current();if(ui.shapePreviewUrl||ui.shapeStage==='running')return;const scad=modelRows(ui.models).find(item=>/\.scad$/i.test(item.path||item.name||''));if(!ui.shapePath&&scad)ui.shapePath=scad.path||scad.name;const stem=(ui.shapePath||'').replace(/\.scad$/i,'');if(!stem||stem===ui.shapePath)return;try{const png=await workspaceFile(id,stem+'.png');if(ui.shapePath?.replace(/\.scad$/i,'')!==stem||ui.shapeJob)return;const bytes=png?.encoding==='base64'?bytesFromBase64(png.content):null;if(pngBytes(bytes)){ui.shapePreviewNote='';ui.shapePreviewUrl='data:image/png;base64,'+String(png.content).replace(/\s+/g,'');ui.shapeStage='ready';}}catch{/* No archived preview. */}try{const stl=await workspaceFile(id,stem+'.stl');if(ui.shapePath?.replace(/\.scad$/i,'')!==stem||ui.shapeJob)return;if(stl?.encoding==='base64'&&stl.content){ui.shapeGeometryBytes=bytesFromBase64(stl.content);ui.shapeGeometryName=(stem.split('/').at(-1)||'几何')+'.stl';}}catch{/* No archived mesh. */}}
 async function save(){const [id,ui]=current();ui.busy=true;ui.error='';draw();try{const saved=await api(base(id)+'/model',{method:'PUT',body:JSON.stringify({path:ui.path,content:ui.draft,expectedHash:ui.model?.path===ui.path?ui.model.sha256:null})});ui.model={...saved,content:saved.content??ui.draft};ui.notice='原生模型已保存。';if(ui.drafts)delete ui.drafts[ui.path];await refresh();return ui.model;}catch(e){ui.error=e.message;throw e;}finally{ui.busy=false;draw();}}
function clearShapePreview(ui){if(String(ui.shapePreviewUrl||'').startsWith('blob:'))URL.revokeObjectURL(ui.shapePreviewUrl);ui.shapePreviewUrl='';ui.shapePreviewNote='';ui.shapeGeometryBytes=null;}
async function outputFile(id,jobId,file){return api(base(id)+'/jobs/'+encodeURIComponent(jobId)+'/output?file='+encodeURIComponent(file));}
function bytesFromBase64(value){return Uint8Array.from(atob(value),c=>c.charCodeAt(0));}
 async function loadShapeJob(jobId,{poll=false,restore=false}={}){
  const [id,ui]=current();
  if(poll&&ui.shapeLoading)return;
  const request=ui.shapeRequest=(ui.shapeRequest||0)+1;
  const valid=()=>request===ui.shapeRequest&&getProject()?.id===id;
  ui.shapeLoading=true;
  try{
   const path=base(id)+'/jobs/'+encodeURIComponent(jobId);
   const [job,result]=await Promise.all([api(path),api(path+'/result')]);
   if(!valid()||(scadPath(ui.path)&&job.model?.path!==ui.path))return;
   const status=result.ready?result.status:job.status;
   const live=['queued','running'].includes(status);
   const ok=status==='completed'&&result.executionSucceeded&&result.integrity?.verified;
   const same=ui.shapePath===job.model?.path;
   if(scadPath(ui.path))ui.error='';
   if(!same||(!live&&!ok&&job.operation==='simulate'))clearShapePreview(ui);
   ui.shapePath=job.model?.path;
   ui.shapeJob={...job,status};
   ui.shapeResult=result;
   ui.shapeStage=live?'running':ok?'ready':'failed';
   ui.jobs=[ui.shapeJob,...jobRows(ui.jobs).filter(j=>jobIdOf(j)!==jobId)];
   if(ok&&job.operation==='simulate'){
    const get=async regex=>{
     const file=list(result.artifacts).find(f=>regex.test(f.path));
     if(!file)return null;
     return outputFile(id,jobId,file.path);
    };
    const [png,stl]=await Promise.all([get(/\.png$/i),get(/\.stl$/i)]);
    if(!valid())return;
    clearShapePreview(ui);
    if(png&&pngBytes(bytesFromBase64(png.contentBase64)))ui.shapePreviewUrl='data:image/png;base64,'+png.contentBase64;
    if(stl){
     ui.shapeGeometryBytes=bytesFromBase64(stl.contentBase64);
     ui.shapeGeometryName=job.model.path.split('/').at(-1).replace(/\.scad$/i,'.stl');
    }
    ui.shapeSourceSha=job.model.sha256;
    if(scadPath(ui.path)&&restore&&!sourceDirty(ui)&&ui.model.sha256===job.model.sha256){
     ui.parameters={...result.receipt?.parameters};
    }
    ui.shapeStale=Boolean(ui.shapeWriteSha&&ui.shapeWriteSha!==job.model.sha256);
   }else if(job.operation==='simulate'&&ui.shapeGeometryBytes)ui.shapeStale=true;
   draw();
  }finally{if(valid())ui.shapeLoading=false;}
 }
 async function selectJob(jobId,{poll=false}={}){const [id,ui]=current();if(poll&&ui.jobLoading)return;if(poll&&jobIdOf(ui.currentJob)!==jobId)return;if(!poll){ui.selectedJobId=jobId;ui.jobRequest=(ui.jobRequest||0)+1;}const request=ui.jobRequest,token={},epoch=ui.simEpoch=ui.simEpoch||0;ui.jobLoading=token;try{const [job,result]=await Promise.all([api(base(id)+'/jobs/'+encodeURIComponent(jobId)),api(base(id)+'/jobs/'+encodeURIComponent(jobId)+'/result')]);if(request!==ui.jobRequest||(!poll&&ui.selectedJobId!==jobId)||getProject()?.id!==id)return;if(scadPath(job.model?.path)){if(!poll&&ui.path!==job.model.path&&!/\.sysml$/i.test(ui.path))await openPath(job.model.path);
  await loadShapeJob(jobId,{poll,restore:!poll});return;}if(scadPath(ui.path)&&job.model?.path&&!poll)await openPath(job.model.path);
 if(job.operation&&job.operation!=='simulate'){ui.checkJob={...job,...(result.ready?{status:result.status}:{})};ui.checkResult=result;draw();return;}const keptJob=ui.currentJob,keptResult=ui.result;ui.currentJob={...job,...(result.ready?{status:result.status}:{})};ui.jobs=jobRows(ui.jobs).map(item=>jobIdOf(item)===jobId?{...item,status:ui.currentJob.status}:item);ui.result=result;if(result.ready){ui.notice=result.executionSucceeded?(result.verification?.status==='passed'?'执行完成，指定观测判据通过。':result.verification?.status==='failed'?'执行完成，存在未通过的工程判据。':'执行完成。'):'执行未完成，请查看诊断。';const jobSha=ui.currentJob?.model?.sha256||result.model?.sha256;if(ui.simEpoch!==epoch&&ui.model?.sha256&&jobSha&&jobSha!==ui.model.sha256){ui.currentJob=keptJob;ui.result=keptResult;ui.simulationStale=Boolean(keptResult&&stageInput(keptResult));}else ui.simulationStale=false;}if(!poll){ui.recordedView=null;ui.playing=false;ui.sampleIndex=null;}if(ui.autoFocusSim&&!liveSimulation(ui.currentJob)&&['completed','failed','cancelled'].includes(ui.currentJob?.status||'')){ui.autoFocusSim=false;if(!ui.userFocus)ui.expanded='simulation';}draw();if(result.ready&&result.executionSucceeded&&/\.sysml$/i.test(ui.path||'')&&ui.path===result.model?.path){try{const manifestPath=ui.path.replace(/\.sysml$/i,'.recorded.json'),file=await workspaceFile(id,manifestPath),manifest=JSON.parse(file.content);if(ui.result===result&&getProject()?.id===id&&ui.path===result.model.path&&isRecordedTrajectorySchema(manifest?.schema)&&typeof manifest.csv==='string'){
  const firstRecording=!ui.recordedManifest;
  ui.recordedManifest={...manifest,path:manifestPath};
  if(firstRecording)draw();
 }}catch{/* No manifest was written for this job. */}}}finally{if(ui.jobLoading===token)ui.jobLoading=null;}}
 async function run(form,operation){const [id,ui]=current();
 if(scadPath(ui.path)){
  if(ui.shapeStage==='running'||ui.busy)return;
  const path=ui.path,source=ui.draft;
  if(ui.submittingShape)return;
  ui.submittingShape=true;
  try{
   const parameters={};
   for(const {name,value} of scadParameters(source)){
    if(!Object.hasOwn(ui.parameters,name))continue;
    const raw=ui.parameters[name],v=typeof value==='boolean'?raw:Number(raw);
    if(raw===''||typeof v!==typeof value||!Number.isFinite(Number(v)))throw Error('请检查参数 '+name);
    if(v!==value)parameters[name]=v;
   }
   if(!ui.model||sourceDirty(ui))await save();
   const sourcePaths=await scadDependencies(path,source,async ref=>(await api(base(id)+'/model?path='+encodeURIComponent(ref))).content);
   if(ui.path!==path||getProject()?.id!==id||source!==ui.model.content)return;
   const job=await api(base(id)+'/jobs',{method:'POST',body:JSON.stringify({path,operation,parameters,sourcePaths,expectedHash:ui.model.sha256})});
   if(ui.path===path&&getProject()?.id===id)await loadShapeJob(jobIdOf(job));
  }finally{ui.submittingShape=false;}
  return;
 }
 if(operation==='simulate'&&ui.recipeError)throw Error(ui.recipeError);if(!ui.model||ui.draft!==ui.model.content||ui.path!==ui.model.path)await save();const values=form?Object.fromEntries(new FormData(form)):{};ui.parameters=Object.fromEntries(numericModelParameters(ui.draft).map(p=>{const key='parameter:'+p.name;if(typeof p.value==='boolean')return [p.name,form?values[key]==='on':ui.parameters?.[p.name]===true];return [p.name,Number(form?values[key]:(ui.parameters?.[p.name]??p.value))];}));for(const v of Object.values(ui.parameters))if(typeof v!=='boolean'&&!Number.isFinite(v))throw Error('参数必须是有限数值');ui.modelName=values.modelName??ui.modelName;ui.startTime=Number(values.startTime??ui.startTime??0);ui.stopTime=Number(values.stopTime??ui.stopTime??172800);ui.numberOfIntervals=Number(values.numberOfIntervals??ui.numberOfIntervals??2880);ui.tolerance=Number(values.tolerance??ui.tolerance??1e-6);ui.signals=/\.mo$/i.test(ui.path)?parseOutputSignals(String(values.signals??(ui.signals||[]).join(', '))):[];let fmu;if(/\.sysml$/i.test(ui.path)&&operation==='simulate'){ui.fmuPath=String(values.fmuPath??ui.fmuPath??'').trim();if(!/\.fmu$/i.test(ui.fmuPath))throw Error('请选择项目中的 .fmu 文件');const dependency=await api(base(id)+'/model?path='+encodeURIComponent(ui.fmuPath));fmu={path:dependency.path,expectedHash:dependency.sha256};}const job=await api(base(id)+'/jobs',{method:'POST',body:JSON.stringify({path:ui.path,expectedHash:ui.model.sha256,operation,modelName:ui.modelName,...(fmu?{fmu,simulation:fmiOverrides(values)}:{}),
 ...(operation==='simulate'&&values.useCriteria==='on'?{checks:recordedCriteria(ui.simulationRecipe??ui.recordedManifest)}:{}),...(/\.stf\.json$/i.test(ui.path)?{sourcePaths:JSON.parse(ui.draft).sourcePaths||[]}:{}),parameters:ui.parameters,signals:ui.signals,...(/\.mo$/i.test(ui.path)?{simulation:{startTime:ui.startTime,stopTime:ui.stopTime,numberOfIntervals:ui.numberOfIntervals,tolerance:ui.tolerance}}:{})})});ui.notice='作业已提交，结果将自动回传。';if(operation==='simulate'){ui.currentJob=job;ui.result=null;ui.recordedView=null;ui.playing=false;ui.autoFocusSim=true;}await refresh();await selectJob(jobIdOf(job));}
 async function prepare(){const [id,ui]=current();if(ui.preparing)return;ui.preparing=true;ui.notice='正在隔离 Linux 环境中准备工具。';ui.error='';draw();try{await api(base(id)+'/environment/prepare',{method:'POST',body:'{}',timeoutMs:1800000});ui.notice='隔离执行环境已连接。';await refresh();}catch(e){ui.error=e.message;throw e;}finally{ui.preparing=false;draw();}}
 function systemOpen(ui){return /\.sysml$/i.test(ui.path||'')&&!/\.appearance\.sysml$/i.test(ui.path||'');}
 /** 外形统一走 OpenSCAD：把一份工作区 STL 网格装上舞台（分步起草 / 存档网格共用此入口）。 */
 async function openShape(input){const [id,ui]=current(),path=projectRelativePath(input,getProject()?.folderPath);if(!/\.stl$/i.test(path))throw Error('请选择项目中的 .stl 网格文件');const file=await workspaceFile(id,path);if(file?.encoding!=='base64'||!file.content)throw Error('这份 STL 无法读取');ui.shapeGeometryBytes=bytesFromBase64(file.content);ui.shapeGeometryName=(path.split('/').at(-1)||'几何');ui.shapeStale=false;claimView(ui,'source',null,'几何');draw();}
 /** Focus ownership: agent events always refresh data, but move the stage only while the user has not taken the tab rail. A user-owned view downgrades the switch to a transient hint chip. */
 function hintLabelFor(target){
  if(target.slot==='shape')return '几何';
  if(target.slot==='simulation')return '仿真';
  if(target.stage==='checked'||target.stage==='check-failed')return '校验结果';
  return '模型';
 }
 function pushFollowHint(ui,tab,label){
  ui.followHint={tab:tab||ui.expanded||'source',label:label||'模型',at:Date.now()};
  clearTimeout(hintTimer);
  hintTimer=setTimeout(()=>{const state=states.get(projectId);if(state){delete state.followHint;if(host?.isConnected&&getProject()?.id===projectId)draw();}},6000);
 }
 function claimView(ui,tab,view,label){
  if(!ui.userFocus){if(tab)ui.expanded=tab;if(view)ui.sourceView=view;return true;}
  if((tab&&tab!==ui.expanded)||(view&&view!==ui.sourceView))pushFollowHint(ui,tab,label);
  return false;
 }
 async function applyModelingEvent(event){const target=modelingEventTarget(event);if(!target||getProject()?.id!==projectId)return;const [,ui]=current();const decision=followFile({path:ui.path},target);if(!decision||decision.keep)return;ui.playing=false;if(decision.expand||decision.sourceView)claimView(ui,decision.expand||null,decision.sourceView||null,hintLabelFor(target));if(target.slot==='shape'&&scadPath(ui.path)&&target.path&&target.path!==ui.path)return;
 if(decision.shapePath&&decision.shapePath!==ui.shapePath){clearShapePreview(ui);ui.shapePath=decision.shapePath;}if(target.role==='system'){if(target.sha256&&ui.path===target.path&&ui.model?.sha256===target.sha256&&!sourceDirty(ui)){claimView(ui,'source','code','模型');draw();return;}ui.pendingSha=target.sha256||null;await openPath(target.path,{follow:true});claimView(ui,'source','code','模型');draw();return;}if(target.stage==='checked'||target.stage==='check-failed'){if(decision.replaceSource&&target.path&&target.path!==ui.path)await openPath(target.path,{follow:true});claimView(ui,'source','diagnostics','校验结果');if(target.jobId)await selectJob(target.jobId);else draw();return;}if(target.slot==='shape'&&target.stage==='running'){ui.shapeStage='running';claimView(ui,'source',null,'几何');draw();return;}if(target.slot==='shape'&&(target.stage==='completed'||target.stage==='failed')&&target.jobId){claimView(ui,'source',null,'几何');await loadShapeJob(target.jobId);return;}if(target.slot==='shape'){claimView(ui,'source',null,'几何');ui.shapeEpoch=(ui.shapeEpoch||0)+1;if(target.sha256)ui.shapeWriteSha=target.sha256;if(ui.shapeStage!=='running')ui.shapeStage='pending';if(ui.shapePreviewUrl&&(!target.sha256||target.sha256!==ui.shapeSourceSha))ui.shapeStale=true;draw();return;}if(target.slot==='simulation'){claimView(ui,'simulation',null,'仿真');if(target.jobId)await selectJob(target.jobId);else draw();}}
 async function click(e){const node=e.target.closest('[data-pm-action]');if(!node||!host?.contains(node))return;e.preventDefault();try{const [id,ui]=current();switch(node.dataset.pmAction){case 'defaults':ui.parameters={};ui.shapeStale=true;draw();break;
 case 'stop-shape':await api(base(id)+'/jobs/'+encodeURIComponent(jobIdOf(ui.shapeJob))+'/cancel',{method:'POST',body:'{}'});await loadShapeJob(jobIdOf(ui.shapeJob));break;
 case 'new-scad':{
  const paths=new Set(modelRows(ui.models).map(m=>m.path));
  let index=1;
  while(paths.has('models/Part'+index+'.scad'))index++;
  const path='models/Part'+index+'.scad';
  if(ui.model&&sourceDirty(ui))ui.drafts={...ui.drafts,[ui.path]:ui.draft};
  ui.modelRequest=(ui.modelRequest||0)+1;
  ui.shapeRequest=(ui.shapeRequest||0)+1;
  ui.jobRequest=(ui.jobRequest||0)+1;
  clearShapePreview(ui);
  Object.assign(ui,{path,model:null,shapePath:path,shapeStage:'empty',shapeJob:null,shapeResult:null,
   shapeLoading:false,shapeWriteSha:null,shapeSourceSha:null,shapeCamera:{},parameters:{},error:'',
   currentJob:null,result:null,selectedJobId:null,recordedView:null,recordedManifest:null,playing:false,expanded:'source',
   draft:'radius = 20;\nbore = 8;\nheight = 6;\n$fn = 64;\n\ndifference() {\n  cylinder(r=radius,h=height);\n  translate([0,0,-1]) cylinder(r=bore,h=height+2);\n}\n'});
  draw();
  break;
 }
 case 'refresh':await refresh();break;case 'prepare':await prepare();break;case 'model':await openPath(node.dataset.path);break;case 'save':await save();break;case 'check':await run(host.querySelector('[data-pm-form="run"]'),'check');break;case 'accept-version':{const path=ui.pendingSource?.path;if(!path)break;ui.pendingSource=null;if(ui.model)ui.draft=ui.model.content??ui.model.source??'';await openPath(path);break;}case 'tab':{ui.userFocus=true;delete ui.followHint;ui.expanded=node.dataset.tab||'source';draw();break;}case 'source-tab':ui.sourceView=['diagram','outline','diagnostics','constraints'].includes(node.dataset.sourceView)?node.dataset.sourceView:'code';draw();break;case 'new':ui.model=null;ui.path='models/NewModel.mo';ui.draft='model NewModel\n  Real x(start=1, fixed=true);\nequation\n  der(x) = -x;\nend NewModel;\n';ui.modelName='NewModel';ui.simulationRecipe=null;ui.recipeError='';ui.recordedManifest=null;ui.parameters={};ui.signals=[];ui.expanded='source';draw();break;case 'recorded':await openRecorded();break;case 'previous':case 'next':{
 const last=stageInput(ui).table.rows.length-1;
 seek(ui,Math.max(0,Math.min(last,(ui.sampleIndex??last)+(node.dataset.pmAction==='previous'?-1:1))));
 break;
}case 'play':ui.playing=!ui.playing;syncPlay();node.textContent=ui.playing?'暂停':'播放';break;case 'job':await selectJob(node.dataset.job);break;case 'cancel':await api(base(id)+'/jobs/'+encodeURIComponent(jobIdOf(ui.currentJob))+'/cancel',{method:'POST',body:'{}'});await selectJob(jobIdOf(ui.currentJob));await refresh();break;case 'file':{const path=node.dataset.path;if(/\.(csv|stl|png|csg)$/i.test(path)){const output=await api(base(id)+'/jobs/'+encodeURIComponent(node.dataset.job||ui.result.jobId)+'/output?file='+encodeURIComponent(path)),bytes=Uint8Array.from(atob(output.contentBase64),c=>c.charCodeAt(0)),url=URL.createObjectURL(new Blob([bytes],{type:output.contentType||'application/octet-stream'})),link=document.createElement('a');link.href=url;link.download=path.split('/').at(-1);document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);}else await onOpenPath(path,{raw:true});break;}case 'focus':onFocus();break;case 'case':{ui.busy=true;draw();const value=await api('/api/projects/'+encodeURIComponent(id)+'/stf-case',{method:'POST',body:JSON.stringify({variant:node.dataset.variant})});ui.notice='STF 工程资产已建立，候选参数和未验证要求已保留。';await refresh();const model=value.modelPath||value.model?.path||list(value.files).map(f=>typeof f==='string'?f:f.path).find(p=>p.endsWith('.mo'));if(model)await openPath(model);ui.busy=false;draw();break;}}}catch(error){const [,ui]=current();ui.error=error.message;ui.busy=false;draw();onError(error);}}
 function input(e){const [,ui]=current(),name=e.target.dataset.pmField;if(e.target.hasAttribute('data-pm-sample')){seek(ui,Number(e.target.value));return;}
 if(e.target.hasAttribute('data-pm-speed')){ui.speed=e.target.value==='fit'?'fit':Number(e.target.value);syncPlay();return;}
 if(e.target.name==='useCriteria'){ui.useCriteria=e.target.checked;return;}
 if(e.target.dataset.pmFmi){ui.fmiValues={...ui.fmiValues,[e.target.dataset.pmFmi]:e.target.value};return;}
 if(scadPath(ui.path)&&(name==='source'||e.target.dataset.pmParameter)){
  ui.shapeStale=true;
  const note=host.querySelector('[data-shape-stale]');
  if(note&&ui.shapeGeometryBytes)note.hidden=false;
 }
 if(name==='source')ui.draft=e.target.value;else if(name)ui[name]=e.target.value;if(e.target.name==='signals')ui.signals=parseOutputSignals(e.target.value);if(['startTime','stopTime','numberOfIntervals','tolerance'].includes(e.target.name))ui[e.target.name]=Number(e.target.value);const param=e.target.dataset.pmParameter;if(param)ui.parameters[param]=e.target.type==='checkbox'?e.target.checked:e.target.value;}
 async function submit(e){if(!e.target.matches('[data-pm-form="run"]'))return;e.preventDefault();try{await run(e.target,e.submitter?.value||'simulate');}catch(error){current()[1].error=error.message;draw();onError(error);}}
 function connectEvents(id){events?.close();if(typeof EventSource!=='function')return;const source=new EventSource('/api/events?projectId='+encodeURIComponent(id));events=source;source.addEventListener('update',message=>{let event;try{event=JSON.parse(message.data);}catch{return;}if(getProject()?.id!==id)return;void applyModelingEvent(event).catch(onError);});}
 function detach(){clearInterval(timer);timer=null;stopPlay();events?.close();events=null;viewer?.destroy?.();viewer=null;if(host){host.removeEventListener('click',click);host.removeEventListener('input',input);host.removeEventListener('submit',submit);host.removeEventListener('focusout',focusOut);}host=null;}
 function focusOut(){const [,ui]=current();if(ui.stale)draw();}
 function mount(element){const [id]=current();if(host===element&&projectId===id)return;detach();host=element;projectId=id;current()[1].userFocus=false;host.addEventListener('click',click);host.addEventListener('input',input);host.addEventListener('submit',submit);host.addEventListener('focusout',focusOut);draw();void refresh().catch(onError);connectEvents(id);timer=setInterval(async()=>{if(!host?.isConnected||getProject()?.id!==id)return;const [,ui]=current();try{if(['queued','running'].includes(ui.shapeJob?.status))await loadShapeJob(jobIdOf(ui.shapeJob),{poll:true});if(liveSimulation(ui.currentJob))await selectJob(jobIdOf(ui.currentJob),{poll:true});}catch(error){onError(error);}},3000);}
 return {mount,detach,refresh,refreshModelList,openPath,openShape,prepare,openRecorded:options=>openRecorded(options),selectJob:(jobId,options)=>{const [,ui]=current();ui.userFocus=true;return selectJob(jobId,options);},applyModelingEvent,inspect:()=>{const [,ui]=current();const {expanded,sourceView,userFocus,followHint,playing,sampleIndex,shapeStage,shapeRequest,shapeEpoch}=ui;return {expanded,sourceView,userFocus,followHint:followHint?{...followHint}:null,playing,sampleIndex:sampleIndex??null,shapeStage,shapeRequest:shapeRequest??0,shapeEpoch:shapeEpoch??0,hasShapeBytes:!!ui.shapeGeometryBytes,hasShapeUrl:!!ui.shapePreviewUrl};}};
}

