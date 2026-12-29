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
