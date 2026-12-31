// Read simple global defaults without evaluating SCAD code. Preserve delimiters
// in the token stream so nested module arguments never become CLI overrides.
function strip(source){
 return source.replace(/"(?:[^"\\]|\\.)*"|\/\/[^\n]*|\/\*[\s\S]*?\*\//g,s=>s.startsWith('"')?'""':' ');
}
export function scadParameters(source){
 const fields=new Map();
 let depth=0,start=0;
 const code=strip(source).replace(/\b(?:use|include)\s*<[^>]+>/g,' ');
 for(let i=0;i<code.length;i++){
  if('({['.includes(code[i]))depth++;
  if(')}]'.includes(code[i]))depth--;
  if(depth!==0)continue;
  if(code[i]==='}')start=i+1;
  if(code[i]!==';')continue;
  const statement=code.slice(start,i).trim();
  start=i+1;
  const match=/^([A-Za-z_]\w*)\s*=\s*(true|false|[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)$/.exec(statement);
  if(!match)continue;
  const [,name,raw]=match,value=raw==='true'||raw==='false'?raw==='true':Number(raw);
  if(name!=='__proto__'&&name!=='constructor'&&Math.abs(value)<=1e100)fields.set(name,value);
 }
 return Array.from(fields,([name,value])=>({name,value})).slice(0,100);
}

export async function scadDependencies(path,source,read){
 const seen=new Set([path]);
 async function visit(file,code){
  for(const [,ref] of strip(code).matchAll(/\b(?:use|include)\s*<([^>]+)>/g)){
   const parts=file.split('/').slice(0,-1);
   if(!/\.scad$/i.test(ref)||ref.startsWith('/')||ref.includes('\\'))throw Error('请使用项目内的 SCAD 依赖文件');
   for(const part of ref.split('/')){
    if(part==='..'){
     if(!parts.length)throw Error('SCAD 依赖超出项目目录');
     parts.pop();
    }else if(part&&part!=='.')parts.push(part);
   }
   const dependency=parts.join('/');
   if(seen.has(dependency))continue;
   if(seen.size>=32)throw Error('SCAD 依赖超过 31 个文件');
   seen.add(dependency);
   await visit(dependency,await read(dependency));
  }
 }
 await visit(path,source);
 return [...seen].slice(1);
}
