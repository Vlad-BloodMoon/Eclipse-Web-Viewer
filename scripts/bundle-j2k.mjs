// Bundle the pinned, Apache-2.0 decoder at build time, without eval or CDN.
import {readFileSync,writeFileSync,mkdirSync,copyFileSync} from 'node:fs';
const root='node_modules/jpeg2000',files=['arithmetic-decoder.js','core-utils.js','index.js','jpx.js','log.js'];
const code=files.map(name=>{
 let source=readFileSync(root+'/src/'+name,'utf8');
 // Upstream 1.1.3 uses Node Buffer readers. Replace only these three
 // methods in the generated bundle with byte-offset-aware browser DataView.
 if(name==='core-utils.js'){
  source='/* Eclipse adaptation: typed-array readers for browser workers. */\n'+source;
  source=source.replace('data.readInt8(offset)','view(data).getInt8(offset)').replace('data.readUInt16BE(offset)','view(data).getUint16(offset)').replace('data.readUInt32BE(offset)','view(data).getUint32(offset)');
  source+='\nconst views=new WeakMap();function view(data){let v=views.get(data);if(!v){v=new DataView(data.buffer,data.byteOffset,data.byteLength);views.set(data,v);}return v;}\n';
 }
 return JSON.stringify('./'+name)+':(module,exports,require)=>{\n'+source+'\n}';
}).join(',\n');
mkdirSync('dist/licenses',{recursive:true});
writeFileSync('dist/j2k-codec.mjs','/* jpeg2000 1.1.3, Apache-2.0; see licenses/jpeg2000-LICENCE */\nconst factories={'+code+'};\nconst modules=Object.create(null);function require(name){if(!Object.hasOwn(factories,name))throw Error("Unknown decoder module");if(!modules[name]){const m={exports:{}};modules[name]=m;factories[name](m,m.exports,require);}return modules[name].exports;}\nexport const JpxImage=require("./index.js").JpxImage;\n');
copyFileSync(root+'/LICENCE','dist/licenses/jpeg2000-LICENCE');

// Emscripten's UMD factory is wrapped as ESM for a module worker. The worker
// supplies wasmBinary explicitly (no CDN or dynamic script loading).
const openjpeg='node_modules/@cornerstonejs/codec-openjpeg/dist/';
// The pinned Emscripten glue predates no-eval embind. Replace only the
// three generated dynamic-function factories with equivalent static closures.
// Never relax the production CSP; fail the build if the expected glue changes.
let glue=readFileSync(openjpeg+'openjpegwasm_decode.js','utf8');
function replaceFactory(name,next,source){
 const start=glue.indexOf('function '+name+'('),end=glue.indexOf(next,start);
 if(start<0||end<=start||!glue.slice(start,end).includes('Function'))throw Error('Unexpected OpenJPEG glue: '+name);
 glue=glue.slice(0,start)+source+glue.slice(end);
}
replaceFactory('createNamedFunction','function extendError',`function createNamedFunction(name,body){
 const fn=function(){return body.apply(this,arguments);};
 Object.defineProperty(fn,'name',{value:makeLegalFunctionName(name),configurable:true});
 return fn;
}`);
replaceFactory('craftInvokerFunction','function __embind_register_class_constructor',`function craftInvokerFunction(humanName,argTypes,classType,cppInvokerFunc,cppTargetFunc){
 const count=argTypes.length;if(count<2)throwBindingError("Invalid embind arguments");
 const method=argTypes[1]!==null&&classType!==null;
 const needsStack=argTypes.slice(1).some(t=>t!==null&&t.destructorFunction===undefined);
 return function(...args){
  if(args.length!==count-2)throwBindingError(humanName+" called with wrong argument count");
  const destructors=needsStack?[]:null,wired=[];
  if(method)wired.push(argTypes[1].toWireType(destructors,this));
  for(let i=2;i<count;i++)wired.push(argTypes[i].toWireType(destructors,args[i-2]));
  const rv=cppInvokerFunc(cppTargetFunc,...wired);
  if(needsStack)runDestructors(destructors);
  else for(let i=method?1:2;i<count;i++){const t=argTypes[i];if(t.destructorFunction!==null)t.destructorFunction(wired[i-(method?1:2)]);}
  if(argTypes[0].name!=="void")return argTypes[0].fromWireType(rv);
 };
}`);
replaceFactory('craftEmvalAllocator','var emval_newers=',`function craftEmvalAllocator(argCount){
 return function(constructor,argTypes,args){
  const values=[];for(let i=0;i<argCount;i++){const type=requireRegisteredType(HEAPU32[argTypes>>2],"parameter "+i);values.push(type.readValueFromPointer(args));args+=type.argPackAdvance;argTypes+=4;}
  return Emval.toHandle(Reflect.construct(constructor,values));
 };
}`);
if(/new Function|new_\(Function|\beval\(/.test(glue))throw Error('Unexpected dynamic code generation in OpenJPEG glue');
writeFileSync('dist/openjpeg-codec.mjs','/* Eclipse: static embind factories; MIT / BSD notices in licenses/. */\n'+glue+'\nexport default OpenJPEGWASM;\n');
copyFileSync(openjpeg+'openjpegwasm_decode.wasm','dist/openjpegwasm_decode.wasm');
