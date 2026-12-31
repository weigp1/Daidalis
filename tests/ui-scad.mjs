import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {parseStl} from '../public/native-geometry.mjs';
import {chromium} from 'playwright';

const base=process.env.DAIDALIS_ACCEPTANCE_URL||'http://127.0.0.1:'+(process.env.PORT||4317);
const out=await fs.mkdtemp('/tmp/scad-cua-');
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
 await loc('#project-form [name="name"]').fill('SCAD · 参数化几何验证');
 const [created]=await Promise.all([page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname==='/api/projects'),
 click('[form="project-form"][type="submit"]')]);
 const project=await created.json();
 assert.match(project.folderPath,/^\/projects\/project-[\w-]+$/);
 const inputs=process.env.DAIDALIS_SCAD_INPUTS||new URL('../examples/scad/',import.meta.url);
 await fs.cp(inputs,path.join(project.folderPath,'models'),{recursive:true});
 await action('toggle-models');
 await loc('.pm-scad').waitFor({timeout:60000});
 await control('focus');
 const runs=[];
 async function execute(name,dimensions,selector='button[value="simulate"]'){
  const [response]=await Promise.all([
   page.waitForResponse(r=>r.request().method()==='POST'&&new URL(r.url()).pathname.endsWith('/professional/jobs'),{timeout:25000}),
   click(selector)
  ]);
  assert.equal(response.status(),202,await response.text());
  const {jobId}=await response.json();
  console.log('Submitted',name,jobId);
  const url=base+'/api/projects/'+project.id+'/professional/jobs/'+jobId+'/result';
  let result;
  for(let i=0;i<120;i++){
   result=await (await page.request.get(url)).json();
   if(result.ready)break;
   await page.waitForTimeout(1000);
  }
  await fs.writeFile(path.join(out,name+'.json'),JSON.stringify(result,null,2));
  assert.equal(result.executionSucceeded,Boolean(dimensions),String(result.diagnostics).slice(-600));
  if(!dimensions){
   await loc('[data-shape-stage="failed"]').waitFor();
   assert.equal(await loc('.pm-geometry canvas').count(),0);
   assert.match(await loc('.pm-scad-state').innerText(),/Parser error/);
   await screenshot(name);
   return;
  }
  assert.equal(result.integrity.verified,true);
  await loc('[data-shape-stage="ready"]').waitFor();
  if(result.operation==='check'){
   const [download]=await Promise.all([page.waitForEvent('download'),click('[data-job="'+jobId+'"][data-path$=".csg"]')]);
   const file=path.join(out,'syntax.csg');
   await download.saveAs(file);
   assert.equal(createHash('sha256').update(await fs.readFile(file)).digest('hex'),result.artifacts.find(a=>a.path.endsWith('.csg')).sha256);
   return;
  }
  const canvas=loc('.pm-geometry canvas');
  await canvas.waitFor();
  for(const ext of ['stl','png']){
   const [download]=await Promise.all([page.waitForEvent('download'),click('[data-job="'+jobId+'"][data-path$=".'+ext+'"]')]);
   const file=path.join(out,name+'.'+ext);
   await download.saveAs(file);
   const bytes=await fs.readFile(file);
   assert.equal(createHash('sha256').update(bytes).digest('hex'),result.artifacts.find(a=>a.path.endsWith('.'+ext)).sha256);
   if(ext==='stl'){
    const geometry=parseStl(bytes);
    assert.ok(geometry.bounds.dimensions.every((v,i)=>Math.abs(v-dimensions[i])<.01));
    dimensions=geometry.bounds.dimensions;
    runs.push({name,jobId,dimensions,triangles:geometry.triangleCount});
   }
  }
  await screenshot(name+'-mesh');
  console.log('PASS',name,dimensions);
 }
 await execute('syntax',true,'[data-pm-action="check"]');
 await execute('bracket',[80,44,17]);
 const camera=key=>click('[data-camera="'+key+'"]');
 const canvas=loc('.pm-geometry canvas');
 const image=async()=>{await page.waitForTimeout(200);return createHash('sha256').update(await canvas.evaluate(c=>c.toDataURL())).digest('hex');};
 const initial=await image();
 for(const key of ['front','right','top','edges']){
  await camera(key);
  assert.notEqual(await image(),initial);
 }
 await camera('iso');
 await loc('.pm-camera input').fill('20');
 await page.waitForTimeout(250);
 await screenshot('section');
 await camera('reset');
 assert.equal((await image())===initial,true);
 const box=await canvas.boundingBox();
 await page.mouse.move(box.x+150,box.y+120);
 await page.mouse.down();
 await page.mouse.move(box.x+210,box.y+170,{steps:5});
 await page.mouse.up();
 assert.notEqual(await image(),initial);
 await camera('reset');
 await canvas.hover();
 await page.mouse.wheel(0,-180);
 assert.notEqual(await image(),initial);
 await camera('reset');
 await canvas.press('ArrowLeft');
 assert.notEqual(await image(),initial);
 const [snapshot]=await Promise.all([page.waitForEvent('download'),camera('snapshot')]);
 await snapshot.saveAs(path.join(out,'snapshot.png'));
 await camera('color');
 await loc('.pm-geometry img').evaluate(img=>img.decode());
 await screenshot('native');
 await camera('iso');
 await loc('[data-pm-parameter="width"]').fill('96');
 await loc('[data-pm-parameter="boss"]').uncheck();
 await loc('[data-shape-stale]').waitFor();
 await execute('modified',[96,44,5]);
 await click('.pm-other > summary');
 await click('[data-pm-action="model"][data-path$="Pulley.scad"]');
 await loc('[data-pm-parameter="radius"]').waitFor();
 assert.equal(await canvas.count(),0);
 await execute('pulley',[48,48,18]);
 await page.setViewportSize({width:480,height:840});
 await canvas.scrollIntoViewIfNeeded();
 await page.waitForTimeout(600);
 await screenshot('narrow');
 assert.ok(await canvas.evaluate(el=>{
  const box=el.getBoundingClientRect();
  return box.x>=0&&box.right<=innerWidth&&document.elementFromPoint(box.x+4,box.y+4)===el;
 }));
 assert.ok(await loc('.pm-scad').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
 await page.setViewportSize({width:1480,height:990});
 const editor=loc('[data-pm-field="source"]'),src=await editor.inputValue();
 await editor.fill('difference() { cube(10);');
 await execute('invalid',false);
 await editor.fill(src.replace('radius = 24','radius = 30'));
 await execute('repaired',[60,60,18]);
 await click('.pm-other > summary');
 await click('[data-pm-action="model"][data-path$="Vase.scad"]');
 await loc('[data-pm-parameter="twist"]').waitFor();
 await execute('vase',[50,50,72]);
 await click('.pm-other > summary');
 await click('[data-pm-action="model"][data-path$="Bracket.scad"]');
 await canvas.waitFor();
 assert.equal(await loc('[data-pm-parameter="width"]').inputValue(),'96');
 assert.equal(await loc('[data-pm-parameter="boss"]').isChecked(),false);
 await control('defaults');
 assert.equal(await loc('[data-pm-parameter="width"]').inputValue(),'80');
 await loc('[data-shape-stale]').waitFor();
 await click('.pm-other > summary');
 await control('new-scad');
 assert.equal(await canvas.count(),0);
 await execute('new-part',[40,40,6]);
 assert.deepEqual(errors,[]);
 await fs.writeFile(path.join(out,'acceptance.json'),JSON.stringify({projectId:project.id,runs,errors},null,2));
 console.log('PASS',project.id);
}catch(error){
 await screenshot('failure');
 console.error(errors,(await loc('body').innerText()).slice(-750));
 throw error;
}finally{await browser.close();}
