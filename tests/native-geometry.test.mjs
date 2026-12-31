import test from 'node:test';
import assert from 'node:assert/strict';
import {parseStl} from '../public/native-geometry.mjs';
test('native STL preview derives actual geometry and rejects malformed output',()=>{
 const bytes=new TextEncoder().encode('solid x\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 100 0 0\nvertex 0 100 340.5\nendloop\nendfacet\nendsolid x');
 const model=parseStl(bytes);assert.equal(model.triangleCount,1);assert.deepEqual(model.bounds.dimensions,[100,100,340.5]);
 assert.throws(()=>parseStl(new TextEncoder().encode('vertex 0 0 0')),/完整/);
 assert.equal(parseStl(new TextEncoder().encode('vertex 1 -7.5e-07 2\nvertex 0 0 1\nvertex 3 4 5')).triangleCount,1);
 assert.throws(()=>parseStl(new TextEncoder().encode('vertex 1e99 0 0\nvertex 0 1 0\nvertex 0 0 1')),/无效/);
});
test('binary STL length and finite coordinates are checked',()=>{
 const bytes=new Uint8Array(134),v=new DataView(bytes.buffer);v.setUint32(80,1,true);v.setFloat32(84+12+12,4,true);v.setFloat32(84+12+24+4,3,true);const model=parseStl(bytes);assert.equal(model.triangleCount,1);assert.deepEqual(model.bounds.dimensions,[4,3,0]);v.setFloat32(96,NaN,true);assert.throws(()=>parseStl(bytes),/无效/);
});

import {rasterize} from '../public/native-geometry.mjs';
import {scadDependencies,scadParameters} from '../public/scad-source.mjs';
import {preferredModel,renderProfessionalWorkbench} from '../public/professional-workbench.mjs';

test('SCAD controls expose literal global defaults only',()=>{
 const src='use <lib/slots.scad>\nwidth=5; depth=-.2e2; enabled=false; text="x=3;";\n// y=0;\n/*z=8;*/ $fn=40; module f(){ a=5; } derived=width+1; cube(width);';
 assert.deepEqual(scadParameters(src),[{name:'width',value:5},{name:'depth',value:-20},{name:'enabled',value:false}]);
 assert.equal(preferredModel([{path:'shape.scad'}]),'shape.scad');
 const html=renderProfessionalWorkbench({path:'shape.scad',draft:src});
 assert.match(html,/渲染模型/);
 assert.match(html,/data-pm-parameter="enabled"/);
 assert.doesNotMatch(html,/运行仿真/);
});

test('SCAD references resolve transitively within the project and stop at cycles',async()=>{
 const files={'lib/a.scad':'include <../b.scad>','b.scad':'use <main.scad>'};
 assert.deepEqual(await scadDependencies('main.scad','use <lib/a.scad> // include <skip.scad>',p=>files[p]),Object.keys(files));
 await assert.rejects(scadDependencies('main.scad','use <../outside.scad>'),/超出/);
 await assert.rejects(scadDependencies('main.scad','use </outside.scad>'),/项目内/);
});

test('per-pixel depth handles intersecting faces independently of STL order and clips by model Z',()=>{
 const a=[[0,0,0],[10,0,10],[0,10,0]],b=[[0,0,4],[10,0,4],[0,10,4]];
 const mesh={bounds:{min:[0,0,0],max:[10,10,10]},triangles:[a,b]};
 const camera={pitch:Math.PI/2,yaw:0},buffers={};
 const {pixels}=rasterize(mesh,100,100,camera,buffers);
 assert.deepEqual(pixels,rasterize({...mesh,triangles:[b,a]},100,100,camera).pixels);
 assert.equal(buffers.depth[8020],4);
 assert.ok(buffers.depth[8060]>6);
 const clipped=rasterize(mesh,100,100,{...camera,cut:30},buffers);
 assert.equal(clipped.pixels,pixels);
 assert.equal(buffers.depth[8060],-Infinity);
 assert.ok(buffers.depth[8020]>1&&buffers.depth[8020]<2);
});
