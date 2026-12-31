export function parseStl(bytes){
 const buffer=bytes instanceof Uint8Array?bytes:new Uint8Array(bytes);if(buffer.byteLength>20_000_000)throw Error('STL 超过 20 MB 显示上限');
 const triangles=[];let binary=false;
 if(buffer.length>=84){const view=new DataView(buffer.buffer,buffer.byteOffset,buffer.byteLength),count=view.getUint32(80,true);binary=count>0&&84+count*50===buffer.length;if(binary){if(count>100000)throw Error('STL 超过 100000 个三角形的显示上限');for(let i=0;i<count;i++){const face=[];for(let j=0;j<3;j++){const at=84+i*50+12+j*12;face.push([view.getFloat32(at,true),view.getFloat32(at+4,true),view.getFloat32(at+8,true)]);}triangles.push(face);}}}
 if(!binary){const number=/[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/.source,source=new TextDecoder('utf-8',{fatal:true}).decode(buffer),points=[];for(const match of source.matchAll(new RegExp('\\bvertex\\s+('+number+')\\s+('+number+')\\s+('+number+')','g'))){points.push(match.slice(1).map(Number));if(points.length>300000)throw Error('STL 超过三角形显示上限');}if(!points.length||points.length%3)throw Error('STL 没有完整的三角形');for(let i=0;i<points.length;i+=3)triangles.push(points.slice(i,i+3));}
 const min=[Infinity,Infinity,Infinity],max=[-Infinity,-Infinity,-Infinity];for(const triangle of triangles)for(const p of triangle)for(let i=0;i<3;i++){if(!Number.isFinite(p[i])||Math.abs(p[i])>1e12)throw Error('STL 坐标无效');min[i]=Math.min(min[i],p[i]);max[i]=Math.max(max[i],p[i]);}
 return {triangles,bounds:{min,max,dimensions:max.map((n,i)=>n-min[i])},triangleCount:triangles.length};
}

const meshes=new WeakMap();
const iso={yaw:Math.PI/4,pitch:Math.asin(1/Math.sqrt(3)),zoom:1,x:0,y:0};
const views={iso,front:{...iso,yaw:0,pitch:0},right:{...iso,yaw:Math.PI/2,pitch:0},top:{...iso,yaw:0,pitch:Math.PI/2}};
const clamp=(v,min,max)=>Math.max(min,Math.min(max,v));
const fmt=v=>Number(v.toPrecision(6));

// Orthographic camera, Z up. Project once per vertex, fit the actual projected
// extent and keep a per-pixel depth buffer even without GPU acceleration.
export function rasterize(geometry,width,height,options={},buffers={}){
 const {yaw,pitch,x,y,zoom,edges,cut=100}={...iso,...options};
 const {triangles,bounds:{min,max}}=geometry;
 const cy=Math.cos(yaw),sy=Math.sin(yaw),cp=Math.cos(pitch),sp=Math.sin(pitch);
 const axes=[[cy,sp*sy,cp*sy],[sy,-sp*cy,-cp*cy],[0,-cp,sp]];
 const count=width*height;
 if(buffers.depth?.length!==count){
  buffers.depth=new Float32Array(count);
  buffers.pixels=new Uint8ClampedArray(count*4);
 }
 const {depth,pixels}=buffers;
 depth.fill(-Infinity);pixels.fill(0);
 const n=triangles.length*12;
 if(buffers.points?.length!==n)buffers.points=new Float64Array(n);
 const p=buffers.points;
 let left=Infinity,right=-Infinity,top=Infinity,bottom=-Infinity,i=0;
 for(const face of triangles)for(const v of face){
  const a=v[0]-min[0],b=v[1]-min[1],c=v[2]-min[2],d=a*sy-b*cy;
  const u=a*cy+b*sy,w=d*sp-c*cp;
  left=Math.min(left,u);right=Math.max(right,u);top=Math.min(top,w);bottom=Math.max(bottom,w);
  p[i++]=u;p[i++]=w;p[i++]=d*cp+c*sp;p[i++]=c;
 }
 const scale=.81*zoom*Math.min(width/(right-left||1),height/(bottom-top||1));
 const ox=width*(.5+x)-scale*(left+right)/2,oy=height*(.5+y)-scale*(top+bottom)/2;
 const limit=cut>=100?Infinity:(max[2]-min[2])*cut/100;
 for(i=0;i<n;i+=12){
  const ax=p[i]*scale+ox,ay=p[i+1]*scale+oy,az=p[i+2],ah=p[i+3];
  const bx=p[i+4]*scale+ox,by=p[i+5]*scale+oy,cx=p[i+8]*scale+ox,cy2=p[i+9]*scale+oy;
  const ux=bx-ax,uy=by-ay,uz=(p[i+6]-az)*scale,vx=cx-ax,vy=cy2-ay,vz=(p[i+10]-az)*scale;
  const area=ux*vy-uy*vx;
  if(Math.abs(area)<1e-8)continue;
  const nx=uy*vz-uz*vy,ny=uz*vx-ux*vz;
  const light=Math.sign(area)/Math.hypot(nx,ny,area);
  const intensity=.47+.48*Math.max(0,light*(-.43*nx-.65*ny+.62*area))+.12*Math.abs(area*light);
  const r=106*intensity,g=176*intensity,b=166*intensity;
  const x0=Math.max(0,Math.floor(Math.min(ax,bx,cx))),x1=Math.min(width-1,Math.ceil(Math.max(ax,bx,cx)));
  const y0=Math.max(0,Math.floor(Math.min(ay,by,cy2))),y1=Math.min(height-1,Math.ceil(Math.max(ay,by,cy2)));
  const edge=.72/Math.abs(area),e1=edge*Math.hypot(vx,vy),e2=edge*Math.hypot(ux,uy),e3=edge*Math.hypot(ux-vx,uy-vy);
  for(let row=y0;row<=y1;row++)for(let col=x0;col<=x1;col++){
   const dx=col+.5-ax,dy=row+.5-ay;
   const u=(dx*vy-dy*vx)/area,v=(dy*ux-dx*uy)/area;
   if(u<0||v<0||u+v>1||ah+u*(p[i+7]-ah)+v*(p[i+11]-ah)>limit)continue;
   const z=az+(u*uz+v*vz)/scale,k=row*width+col;
   if(z<=depth[k])continue;
   depth[k]=z;
   const dim=edges&&(u<e1||v<e2||1-u-v<e3)?.43:1;
   pixels[4*k]=r*dim;pixels[4*k+1]=g*dim;pixels[4*k+2]=b*dim;pixels[4*k+3]=255;
  }
 }
 return {pixels,axes,scale};
}

export function mountNativeGeometry(host,{bytes,name='原生 STL',state={},preview=''}={}){
 if(!meshes.has(bytes))meshes.set(bytes,parseStl(bytes));
 const geometry=meshes.get(bytes);
 const buttons=[['iso','轴测'],['front','正视'],['right','右视'],['top','俯视'],['edges','网格线'],['reset','复位'],['snapshot','保存视图']];
 if(preview)buttons.unshift(['color','原生彩色图']);
 host.innerHTML=`<div class="pm-geometry"><div class="pm-camera">${buttons.map(([key,label])=>`<button class="button compact" type="button" data-camera="${key}" ${key==='reset'?'data-geometry-reset':''}>${label}</button>`).join('')}
 <label>Z 裁切 <input aria-label="Z 裁切" type="range" min="0" max="100"><output></output></label></div>
 <canvas tabindex="0" aria-label="原生 STL 三维模型，方向键旋转，加减键缩放" role="img"></canvas>
 <img hidden alt="OpenSCAD 原生彩色预览"><p></p></div>`;
 const canvas=host.querySelector('canvas'),ctx=canvas.getContext('2d'),img=host.querySelector('img');
 const slider=host.querySelector('input'),out=host.querySelector('output'),buffers={};
 if(preview)img.src=preview;else state.color=false;
 if(state.yaw==null)Object.assign(state,iso,{cut:100,view:'iso'});
 slider.value=state.cut;
 const info=host.querySelector('p');
 let drag,frame=0;
 function render(){
  frame=0;
  const {dimensions,min}=geometry.bounds;
  out.textContent=state.cut===100?'关闭':String(fmt(min[2]+dimensions[2]*state.cut/100));
  canvas.hidden=Boolean(state.color);img.hidden=!state.color;
  for(const el of host.querySelectorAll('[data-camera]')){
   const key=el.dataset.camera;
   el.setAttribute('aria-pressed',String(state.color?key==='color':key===state.view||(key==='edges'&&!!state.edges)));
  }
  info.textContent=state.color?'OpenSCAD 原始 PNG · 源文件颜色 · 固定视角':name+' · '+geometry.triangleCount+' 个三角形 · '+dimensions.map(fmt).join(' × ')+'（模型单位） · 拖动旋转 · Shift 拖动平移 · 滚轮缩放';
  if(state.color||!canvas.clientWidth)return;
  const ratio=Math.min(drag?1:2,Math.sqrt(2200000/(canvas.clientWidth*canvas.clientHeight)));
  const w=Math.max(1,Math.round(canvas.clientWidth*ratio)),h=Math.max(1,Math.round(canvas.clientHeight*ratio));
  if(canvas.width!==w)canvas.width=w;
  if(canvas.height!==h)canvas.height=h;
  const {pixels,axes}=rasterize(geometry,w,h,state,buffers);
  ctx.putImageData(new ImageData(pixels,w,h),0,0);
  ctx.save();ctx.scale(ratio,ratio);
  ctx.globalCompositeOperation='destination-over';
  ctx.fillStyle='#d5e2df';
  for(let x=10;x<w/ratio;x+=20)for(let y=10;y<h/ratio;y+=20)ctx.fillRect(x,y,1,1);
  ctx.fillStyle='#f5f9f8';ctx.fillRect(0,0,w/ratio,h/ratio);
  ctx.globalCompositeOperation='source-over';
  ctx.translate(46,h/ratio-46);ctx.lineWidth=2;ctx.font='bold 11px sans-serif';
  axes.forEach(([x,y],i)=>{
   if(Math.hypot(x,y)<.05)return;
   ctx.strokeStyle=ctx.fillStyle=['#b45841','#268467','#3266ae'][i];
   ctx.beginPath();ctx.moveTo(0,0);ctx.lineTo(25*x,25*y);ctx.stroke();ctx.fillText('XYZ'[i],33*x-4,33*y+4);
  });
  ctx.restore();
 }
 function schedule(){if(!frame)frame=requestAnimationFrame(render);}
 function rotate(yaw,pitch){state.view='';state.yaw=yaw;state.pitch=clamp(pitch,-Math.PI/2,Math.PI/2);schedule();}
 function zoom(factor){state.zoom=clamp(state.zoom*factor,.1,20);schedule();}
 const events=new AbortController();
 const listen=(el,type,fn)=>el.addEventListener(type,fn,{signal:events.signal,passive:false});
 listen(canvas,'pointerdown',e=>{
  if(drag)return;
  drag={...state,id:e.pointerId,startX:e.clientX,startY:e.clientY,pan:e.shiftKey||e.button===1};
  canvas.setPointerCapture(e.pointerId);
 });
 listen(canvas,'pointermove',e=>{
  if(drag?.id!==e.pointerId)return;
  const dx=e.clientX-drag.startX,dy=e.clientY-drag.startY;
  if(drag.pan){state.x=drag.x+dx/canvas.clientWidth;state.y=drag.y+dy/canvas.clientHeight;schedule();}
  else rotate(drag.yaw+dx*.008,drag.pitch+dy*.008);
 });
 listen(canvas,'lostpointercapture',e=>{if(e.pointerId===drag?.id){drag=null;schedule();}});
 listen(canvas,'wheel',e=>{e.preventDefault();zoom(Math.exp(-e.deltaY*.001));});
 listen(canvas,'keydown',e=>{
  const delta={ArrowUp:[0,.1],ArrowDown:[0,-.1],ArrowLeft:[-.1,0],ArrowRight:[.1,0]}[e.key];
  if(delta)rotate(state.yaw+delta[0],state.pitch+delta[1]);
  else if(['+','=','-'].includes(e.key))zoom(e.key==='-'?.85:1/.85);
  else return;
  e.preventDefault();
 });
 listen(slider,'input',()=>{state.color=false;state.cut=Number(slider.value);schedule();});
 listen(host,'click',e=>{
  const key=e.target.dataset.camera;
  if(!key)return;
  if(key==='snapshot'){
   const a=document.createElement('a');
   a.download=name.replace(/\.stl$/i,'')+'.png';
   a.href=state.color?img.src:canvas.toDataURL();a.click();return;
  }
  state.color=key==='color'&&!state.color;
  if(key==='edges')state.edges=!state.edges;
  if(key==='reset'){Object.assign(state,iso,{view:'iso',cut:100,edges:false});slider.value=100;}
  if(views[key])Object.assign(state,views[key],{view:key});
  schedule();
 });
 const resize=new ResizeObserver(schedule);resize.observe(canvas);schedule();
 return {geometry,destroy(){events.abort();resize.disconnect();cancelAnimationFrame(frame);}};
}
