import test from 'node:test';
import assert from 'node:assert/strict';
import {professionalPreviewRows,renderProfessionalWorkbench} from '../public/professional-workbench.mjs';
import {parseDelimitedData} from '../public/document-viewer.mjs';

test('long solver preview retains the final time after document viewer parsing',()=>{
 const table={columns:['time','v(out)'],rows:Array.from({length:3342},(_,i)=>[i/334100,1-Math.exp(-i/334.1)]),rowCount:10022};
 const rows=professionalPreviewRows(table);
 assert.equal(rows.length,2000);
 assert.deepEqual(rows[0],table.rows[0]);
 assert.deepEqual(rows.at(-1),table.rows.at(-1));
 const parsed=parseDelimitedData('time,v(out)\n'+rows.map(row=>row.join(',')).join('\n'));
 assert.equal(parsed.rows.at(-1).time,0.01);
 assert.match(renderProfessionalWorkbench({expanded:'simulation',result:{integrity:{verified:true},table}}),/完整结果 10022 行/);
 // The simulation stage uses the server table directly, without the document cap.
 assert.match(renderProfessionalWorkbench({expanded:'simulation',result:{integrity:{verified:true},table}}),/预览 3342 行/);
});

test('failed jobs expose diagnostics without displaying unverified trajectories',()=>{
 const result={status:'failed',integrity:{verified:false},diagnostics:'FMU load failed',table:{columns:['time','x'],rows:[[0,1],[1,2]]}};
 const html=renderProfessionalWorkbench({expanded:'simulation',result});
 assert.match(html,/完整性校验未通过/);
 assert.match(html,/FMU load failed/);
 assert.doesNotMatch(html,/仿真尚未开始|pm-spark/);
});
