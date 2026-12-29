import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {JpxImage} from '../dist/j2k-codec.mjs';
import {j2kHeader,decodeJ2K} from '../web/j2k.mjs';
function fixture(mode,color,raw){
 const py='from PIL import Image; import sys,ast,io; b=io.BytesIO(); Image.new(sys.argv[1],(32,32),ast.literal_eval(sys.argv[2])).save(b,format="JPEG2000",no_jp2=sys.argv[3]=="true",irreversible=False); sys.stdout.buffer.write(b.getvalue())';
 const r=spawnSync('python',['-c',py,mode,color,String(raw)]);if(r.status!==0)throw Error(r.stderr.toString());return Uint8Array.from(r.stdout);
}
let count=0;
for(const raw of [false,true])for(const [mode,color,expected] of [['RGB','(12,101,197)',[12,101,197,255]],['RGBA','(12,101,197,0)',[12,101,197,0]],['RGBA','(12,101,197,64)',[12,101,197,64]],['L','67',[67,67,67,255]]]){
 const data=fixture(mode,color,raw),d=decodeJ2K(data,JpxImage,16);
 assert.equal(d.width,16);assert.equal(d.height,16);assert.deepEqual([...d.pixels.slice(0,4)],expected);count++;
 const sculpt=decodeJ2K(data,JpxImage,16,true);assert.equal(sculpt.pixels[3],255);assert.equal(sculpt.pixels[0],expected[0]);count++;
}
const bad=Uint8Array.from(fixture('RGB','(1,2,3)',true));new DataView(bad.buffer).setUint32(8,1000000);
assert.throws(()=>j2kHeader(bad),/oversized/);count++;
console.log(count+' local JPEG2000 RGB/RGBA/gray/alpha/sculpt/size fixtures passed');


// Real OpenJPEG WASM with bounded reduced-resolution decode, on synthetic data.
const {createRequire}=await import('node:module'),{readFileSync}=await import('node:fs'),{fastHeader,decodeFast}=await import('../web/openjpeg.mjs');
const require=createRequire(import.meta.url);
globalThis.require=require;globalThis.__dirname=(await import('node:url')).fileURLToPath(new URL('../dist/',import.meta.url));
const {default:factory}=await import('../dist/openjpeg-codec.mjs');
const wasm=await factory({wasmBinary:readFileSync(new URL('../dist/openjpegwasm_decode.wasm',import.meta.url)),print:()=>{},printErr:()=>{}});
function pattern(tile=false){
 const py='from PIL import Image; import sys,io; w,h=512,256; im=Image.new("RGB",(w,h)); im.putdata([((x//64)*28,(y//64)*60,(x*3+y*5)%256) for y in range(h) for x in range(w)]); b=io.BytesIO(); kw={"tile_size":(128,128)} if sys.argv[1]=="true" else {}; im.save(b,format="JPEG2000",no_jp2=True,irreversible=False,**kw);sys.stdout.buffer.write(b.getvalue())';
 const r=spawnSync('python',['-c',py,String(tile)]);if(r.status!==0)throw Error(r.stderr.toString());return Uint8Array.from(r.stdout);
}
const source=pattern();
assert.ok(fastHeader(source));
const full=decodeFast(source,wasm,512);
assert.equal(full.reduce,0);assert.equal(full.width,512);assert.equal(full.height,256);
assert.deepEqual(full.pixels,decodeJ2K(source,JpxImage,512).pixels);
const t0=performance.now(),preview=decodeFast(source,wasm,128),wasmMs=performance.now()-t0;
assert.equal(preview.reduce,2);assert.equal(preview.width,128);assert.equal(preview.height,64);
assert.equal(preview.sourceWidth,512);assert.equal(preview.sourceHeight,256);assert.equal(preview.pixels[3],255);
assert.ok(preview.pixels[(48*128+100)*4]>preview.pixels[(5*128+5)*4]+100);
assert.ok(preview.pixels[(48*128+100)*4+1]>preview.pixels[(5*128+5)*4+1]+100);
const t1=performance.now();decodeJ2K(source,JpxImage,128);const jsMs=performance.now()-t1;
assert.equal(decodeFast(fixture('RGBA','(12,101,197,64)',true),wasm,16),null);
assert.equal(decodeFast(source,wasm,128,true),null);
assert.equal(decodeFast(pattern(true),wasm,128),null);
console.log('OpenJPEG WASM full RGB parity, native reduced resolution, alpha/sculpt/multitile fallback passed; synthetic preview: WASM '+wasmMs.toFixed(1)+' ms vs JS '+jsMs.toFixed(1)+' ms (not a live benchmark)');
