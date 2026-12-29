// Bundle the pinned, Apache-2.0 decoder at build time, without eval or CDN.
import {readFileSync,writeFileSync,mkdirSync,copyFileSync} from 'node:fs';
const root='node_modules/jpeg2000',files=['arithmetic-decoder.js','core-utils.js','index.js','jpx.js','log.js'];
const code=files.map(name=>JSON.stringify('./'+name)+':(module,exports,require)=>{\n'+readFileSync(root+'/src/'+name,'utf8')+'\n}').join(',\n');
mkdirSync('dist/licenses',{recursive:true});
writeFileSync('dist/j2k-codec.mjs','/* jpeg2000 1.1.3, Apache-2.0; see licenses/jpeg2000-LICENCE */\nconst factories={'+code+'};\nconst modules=Object.create(null);function require(name){if(!Object.hasOwn(factories,name))throw Error("Unknown decoder module");if(!modules[name]){const m={exports:{}};modules[name]=m;factories[name](m,m.exports,require);}return modules[name].exports;}\nexport const JpxImage=require("./index.js").JpxImage;\n');
copyFileSync(root+'/LICENCE','dist/licenses/jpeg2000-LICENCE');
