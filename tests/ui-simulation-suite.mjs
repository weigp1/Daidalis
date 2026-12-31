import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {tableFromCsv} from '../public/simulation-stage.mjs';
import {chromium} from 'playwright';

const base=process.env.DAIDALIS_ACCEPTANCE_URL||'http://127.0.0.1:'+(process.env.PORT||4317);
const out=await fs.mkdtemp('/tmp/suite-cua-');
console.log('Evidence',out);
const browser=await chromium.launch({headless:true,executablePath:process.env.DAIDALIS_CHROME_PATH||'/usr/bin/chromium'});
const page=await browser.newPage({viewport:{width:1480,height:990}});
page.setDefaultTimeout(15000);
const errors=[];
page.on('pageerror',e=>errors.push(e.message));
const screenshot=name=>page.screenshot({path:path.join(out,name+'.png')});
const loc=s=>page.locator(s);
const click=async s=>loc(s).first().click();
const action=name=>click('[data-action="'+name+'"]');
const control=name=>click('[data-pm-action="'+name+'"]');
try{
 await Promise.all([page.waitForResponse(r=>new URL(r.url()).pathname==='/api/bootstrap'),page.goto(base)]);
 await page.waitForFunction(()=>!document.querySelector('.api-offline')&&document.querySelector('.project-title'));
 await action('new-project');
 await loc('#project-form [name="name"]').fill('热学 · 振动 · 流体 · 电路验证');
 const [created]=await Promise.all([page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname==='/api/projects'),
 click('[form="project-form"][type="submit"]')]);
 const project=await created.json();
 assert.match(project.folderPath,/^\/projects\/project-[\w-]+$/);
 const dir=path.join(project.folderPath,'models');
 await fs.mkdir(dir,{recursive:true});
 const sources=new URL('../examples/simulation-suite/',import.meta.url);
 for(const name of await fs.readdir(sources)){
  if(/\.(mo|cir|simulation\.json)$/.test(name))await fs.copyFile(new URL(name,sources),path.join(dir,name));
 }
 await action('toggle-models');
 await page.waitForFunction(()=>document.querySelector('[data-pm-field="source"]')?.value.includes('model Cooling'),null,{timeout:60000});
 await control('focus');
 await click('[data-pm-action="tab"][data-tab="simulation"]');
 const runs=[];
 async function run({model,signal,expected,limit,unit,override,failures=[]}){
  const name=override?'slow-cooling':model.split('.')[0];
  if(runs.length&&!override){
   await click('.pm-other > summary');
   await click('[data-pm-action="model"][data-path="models/'+model+'"]');
   await page.waitForFunction(()=>!document.querySelector('.pm-result-summary'));
  }
  if(override){
   await click('.pm-sim-options > summary');
   await click('.pm-sim-options details > summary');
   await loc('[data-pm-parameter="conductance"]').fill('5');
  }
  await click('.pm-criteria > summary');
  assert.equal(await loc('[name="useCriteria"]').isChecked(),true);
  const n=await loc('.pm-criteria li').count();
  const [response]=await Promise.all([
   page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname.endsWith('/professional/jobs'),{timeout:90000}),
   click('button[value="simulate"]')
  ]);
  assert.equal(response.status(),202,await response.text());
  const {jobId}=await response.json();
  console.log('Submitted',name,jobId);
  await page.waitForFunction(id=>document.querySelector('[data-pm-result-job="'+id+'"]'),jobId,{timeout:180000});
  const result=await (await page.request.get(base+'/api/projects/'+project.id+'/professional/jobs/'+jobId+'/result')).json();
  await fs.writeFile(path.join(out,name+'.json'),JSON.stringify(result,null,2));
  assert.equal(result.executionSucceeded,true,result.diagnostics);
  assert.equal(result.integrity.verified,true);
  assert.equal(result.model.path,'models/'+model);
  const checks=result.verification.checks;
  assert.ok(n>0);
  assert.equal(checks.length,n);
  assert.deepEqual(checks.filter(c=>c.passed!==true).map(c=>c.id),failures);
  const [download]=await Promise.all([page.waitForEvent('download'),click('[data-pm-action="file"][data-path$=".csv"]')]);
  const csvPath=path.join(out,name+'.csv');
  await download.saveAs(csvPath);
  const bytes=await fs.readFile(csvPath);
  assert.equal(createHash('sha256').update(bytes).digest('hex'),result.artifacts.find(a=>a.name.endsWith('.csv')).sha256);
  const {columns,rows}=tableFromCsv(bytes.toString());
  const x=columns.indexOf('time'),y=columns.indexOf(signal);
  assert.ok(x>=0&&y>=0&&rows.length>100);
  const maxError=rows.reduce((error,row)=>{
   assert.ok(Number.isFinite(row[x])&&Number.isFinite(row[y]));
   return Math.max(error,Math.abs(row[y]-expected(row[x])));
  },0);
  assert.ok(maxError<=limit,`${name} maximum error ${maxError} > ${limit}`);
  assert.equal(rows.length,result.table.rowCount);
  assert.equal(await loc('[data-signal="'+signal+'"] .pm-signal-unit').innerText(),unit);
  if(model.endsWith('.cir')){
   assert.equal(await loc('[data-pm-speed]').inputValue(),'fit');
   await control('play');
   await page.waitForFunction(()=>Number(document.querySelector('[data-pm-sample]').value)>0);
   await control('play');
   const t=Number(await loc('[data-pm-sample-label]').innerText());
   assert.ok(t>0&&t<0.005,'short transient can be paused mid-run');
  }
  await loc('.pm-stage').scrollIntoViewIfNeeded();
  await screenshot(name);
  runs.push({name,jobId,signal,unit,maxError,limit,rows:rows.length,checks,tool:result.tool});
  console.log('PASS',name,rows.length,maxError);
 }
 const cooling={model:'Cooling.mo',signal:'temperature',unit:'K',limit:0.001};
 await run({...cooling,expected:t=>293.15+60*Math.exp(-t/10)});
 await run({...cooling,override:true,expected:t=>293.15+60*Math.exp(-t/20),failures:['cooling-target']});
 const omega=Math.sqrt(4-0.2**2);
 await run({model:'Oscillator.mo',signal:'position',unit:'m',limit:0.00001,
  expected:t=>Math.exp(-0.2*t)*(Math.cos(omega*t)+0.2/omega*Math.sin(omega*t))});
 await run({model:'Reservoir.mo',signal:'volume',unit:'L',limit:0.001,
  expected:t=>10*(1-Math.exp(-Math.min(t-5,10)/5))*Math.exp(-Math.max(0,t-15)/5)});
 await run({model:'Charge.cir',signal:'v(out)',unit:'V',limit:0.0001,expected:t=>1-Math.exp(-t/.001)});
 assert.deepEqual(errors,[]);
 await fs.writeFile(path.join(out,'acceptance.json'),JSON.stringify({projectId:project.id,runs,errors},null,2));
 console.log('PASS',project.id,runs.length);
}catch(error){
 await screenshot('failure');
 console.error(errors,(await loc('body').innerText()).slice(-900));
 throw error;
}finally{await browser.close();}
