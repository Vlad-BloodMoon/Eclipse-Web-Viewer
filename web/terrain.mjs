export const MAX_REGION=2048;
export function dimensions(byteLength, widthHint='') {
  if (!Number.isSafeInteger(byteLength) || byteLength<=0 || byteLength%4!==0 || byteLength>MAX_REGION*MAX_REGION*4) throw Error('R32 size is invalid or exceeds 16 MiB.');
  const samples=byteLength/4;
  const width=widthHint===''?Math.sqrt(samples):Number(widthHint);
  const height=samples/width;
  if (![width,height].every(n=>Number.isSafeInteger(n)&&n>=256&&n<=MAX_REGION&&n%256===0)) throw Error('Use a square R32 region, or enter its exact width in metres (256–2048, multiples of 256).');
  return {width,height};
}
export function loadTerrain(core, bytes, width, height) {
  const pointer=core.terrain_prepare_input(bytes.byteLength);
  if (!pointer) throw Error('Terrain input too large.');
  new Uint8Array(core.memory.buffer,pointer,bytes.byteLength).set(new Uint8Array(bytes));
  if (!core.terrain_load_r32(width,height)) throw Error('Invalid terrain data or elevations outside ±4096 m.');
}
export function sceneData(core) {
  const count=core.scene_vertex_count();
  if (!count || count%3!==0 || count>255*255*6) throw Error('Invalid terrain geometry.');
  return {count, vertices:new Float32Array(core.memory.buffer,core.scene_ptr(),count*6), width:core.scene_width(),height:core.scene_height(),min:core.scene_min_height(),max:core.scene_max_height()};
}
