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
