// The relay discovers metadata from its configured grid. Never use URL fields as HTML.
export function safeGridUrl(value){
  if(typeof value!=='string'||value.length>2048||/[\u0000-\u0020\u007f\\]/.test(value))return null;
  try{const u=new URL(value);return u.protocol==='https:'&&!u.username&&!u.password?u:null;}catch{return null;}
}
export async function loadGridWelcome(doc=document,origin=location.origin,request=fetch){
  const node=id=>doc.getElementById(id);
  const status=node('grid-splash-status');
  try{
    const response=await request('./api/grid-info',{cache:'no-store'});
    if(!response.ok)throw Error('Grid information unavailable');
    const info=await response.json();
    if(typeof info.gridname==='string'&&info.gridname.trim()){node('grid-name').textContent=info.gridname.slice(0,128);const label=node('login-uri');if(label)label.textContent=info.gridname.slice(0,128);}
    for(const key of ['register','password','help']){
      const url=safeGridUrl(info[key]);if(!url)continue;
      const link=node('grid-'+key);link.href=url.href;link.hidden=false;
    }
    const page=safeGridUrl(info.welcome);
    if(!page){status.textContent='No secure welcome page announced by this grid.';return;}
    const link=node('grid-splash-link');link.href=page.href;link.hidden=false;
    // Keep the existing same-origin frame CSP; other origins can be opened in a separate tab.
    if(page.origin===origin){
      const frame=node('grid-splash-frame');frame.src=page.href;frame.hidden=false;
      status.textContent='If the grid page does not display, open it in a separate tab.';
    }else status.textContent='This grid hosts its welcome page on another website.';
  }catch{status.textContent='Grid welcome information is unavailable; you can still connect.';}
}
