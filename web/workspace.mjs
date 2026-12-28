// Independent Eclipse interface; menu categories follow common virtual-world
// viewer workflows and the public Firestorm menu definitions.
const $=id=>document.getElementById(id);
const groups=[
 ['Avatar',[['Connect / disconnect','connection'],['Inventory',null,'Ctrl+I'],['Profile'],['Outfits',null,'Ctrl+O'],['Movement','move'],['Camera controls','camera-panel'],['Snapshot'],['Preferences','prefs','Ctrl+P']]],
 ['Comm',[['Nearby chat','chat','Ctrl+H'],['Friends'],['Contacts'],['Groups'],['Conversations / IM'],['Nearby voice'],['Gestures'],['Block list']]],
 ['World',[['Mini-map','minimap','Ctrl+Shift+M'],['World map'],['Area search','area'],['Region details','inspector'],['Parcel details'],['Places / landmarks'],['Teleport home'],['Environment / graphics','prefs']]],
 ['Build',[['Inspect received objects','area'],['Focus camera','reset'],['Build tool'],['Edit linked parts'],['Link / unlink'],['Scripts'],['Upload mesh / texture'],['Undo'],['Redo']]],
 ['Content',[['Search'],['Marketplace'],['Script library'],['Open local terrain','file'],['Load test terrain','sample']]],
 ['Help',[['Viewer help','help-panel'],['About Eclipse','help-panel'],['World diagnostics','inspector']]],
 ['Advanced',[['Graphics preferences','prefs'],['Region overview','overview'],['Reset camera','reset'],['World diagnostics','inspector'],['Debug settings'],['Developer tools']]]
];
export function initWorkspace({focusObject,moveCamera}){
 let openMenu=null,world={items:[],width:256,height:256,pos:null,agent:null,region:''},connected=false;
 const map=$('map-canvas'),ctx=map.getContext('2d'),bar=$('menu-bar');
 const el=name=>document.createElement(name);
 function menuClose(){if(openMenu){openMenu.querySelector('.menu-title').setAttribute('aria-expanded','false');openMenu.querySelector('.menu-items').hidden=true;openMenu=null;}}
 function panel(name,force){const p=name==='inspector'?document.querySelector('aside'):$(name);if(!p)return; p.hidden=force===undefined?!p.hidden:!force;document.querySelectorAll('[data-panel="'+name+'"]').forEach(b=>b.setAttribute('aria-expanded',String(!p.hidden)));if(name==='inspector')$('toggle-inspector').setAttribute('aria-expanded',String(!p.hidden));if(name==='area'&&!p.hidden)drawArea();if(name==='minimap'&&!p.hidden)drawMap();}
 function command(action){
   if(action==='connection'){if(connected)$('toolbar-logout').click();else $('open-login').click();return;}
   if(['reset','overview','file','sample'].includes(action)){$(action).click();return;}
   panel(action);
 }
 for(const [name,items] of groups){const group=el('div');group.className='menu-group';const title=el('button');title.className='menu-title';title.textContent=name;title.setAttribute('aria-expanded','false');title.setAttribute('aria-haspopup','true');const list=el('div');list.className='menu-items';list.hidden=true;
   for(const [label,action,shortcut] of items){const b=el('button');b.textContent=label;b.disabled=!action;if(!action||shortcut){const hint=el('small');hint.textContent=action?shortcut:'Not yet';b.append(hint);}if(action)b.addEventListener('click',()=>{menuClose();command(action);});list.append(b);}
   title.addEventListener('click',()=>{const was=openMenu===group;menuClose();if(!was){openMenu=group;list.hidden=false;title.setAttribute('aria-expanded','true');const right=list.getBoundingClientRect().right;if(right>innerWidth)list.classList.add('align-right');}});group.append(title,list);bar.append(group);}
 document.addEventListener('pointerdown',e=>{if(!bar.contains(e.target))menuClose();});document.addEventListener('keydown',e=>{if(e.key==='Escape'){menuClose();return;}if(!e.ctrlKey||e.altKey||e.metaKey||/INPUT|TEXTAREA|SELECT/.test(e.target.tagName))return;const key=e.key.toLowerCase();const action=key==='p'?'prefs':key==='h'?'chat':key==='m'&&e.shiftKey?'minimap':null;if(action){e.preventDefault();panel(action);}});
 document.querySelectorAll('[data-panel]').forEach(b=>{b.addEventListener('click',()=>panel(b.dataset.panel));b.setAttribute('aria-expanded',String(!$(b.dataset.panel).hidden));});
 document.querySelectorAll('[data-close]').forEach(b=>b.addEventListener('click',()=>panel(b.dataset.close,false)));
 $('toggle-inspector').addEventListener('click',()=>panel('inspector'));
 document.querySelectorAll('[data-camera]').forEach(b=>b.addEventListener('click',()=>moveCamera(b.dataset.camera)));
 // Drag floating windows by their headers; constrain inside the viewport.
 for(const p of document.querySelectorAll('.floating')){const head=p.querySelector('.float-head');let grab=null;
   head.addEventListener('pointerdown',e=>{if(e.target.closest('button'))return;const r=p.getBoundingClientRect(),host=p.offsetParent.getBoundingClientRect();grab={x:e.clientX-r.left,y:e.clientY-r.top,host};head.setPointerCapture(e.pointerId);});
   head.addEventListener('pointermove',e=>{if(!grab)return;const w=p.offsetParent.clientWidth,h=p.offsetParent.clientHeight;p.style.right='auto';p.style.bottom='auto';p.style.left=Math.max(0,Math.min(w-p.offsetWidth,e.clientX-grab.host.left-grab.x))+'px';p.style.top=Math.max(0,Math.min(h-p.offsetHeight,e.clientY-grab.host.top-grab.y))+'px';});
   for(const type of ['pointerup','pointercancel','lostpointercapture'])head.addEventListener(type,()=>{grab=null;});}
 function project(x,y){return [x/world.width*map.width,(1-y/world.height)*map.height];}
 function drawMap(){if(!ctx||$('minimap').hidden)return;const w=map.width,h=map.height;ctx.fillStyle='#283e42';ctx.fillRect(0,0,w,h);ctx.strokeStyle='#4b6269';ctx.lineWidth=1;for(let i=0;i<=4;i++){ctx.beginPath();ctx.moveTo(i*w/4,0);ctx.lineTo(i*w/4,h);ctx.moveTo(0,i*h/4);ctx.lineTo(w,i*h/4);ctx.stroke();}
 for(const o of world.items){if(o.pos[0]<0||o.pos[1]<0||o.pos[0]>world.width||o.pos[1]>world.height)continue;const [x,y]=project(o.pos[0],o.pos[1]),a=o.pcode===47;ctx.fillStyle=a?'#89e7cd':'#9aabbc';if(a){ctx.beginPath();ctx.arc(x,y,3,0,Math.PI*2);ctx.fill();}else ctx.fillRect(x-1,y-1,2,2);}
 if(world.pos){const [x,y]=project(world.pos[0],world.pos[1]);ctx.fillStyle='#ffe18c';ctx.beginPath();ctx.arc(x,y,5,0,Math.PI*2);ctx.fill();ctx.strokeStyle='#172230';ctx.stroke();}
 ctx.fillStyle='#f0f3f5';ctx.font='12px system-ui';ctx.fillText('N',w/2-4,15);$('map-caption').textContent=world.region?world.region+' · '+world.width+' × '+world.height+' m · local data':'No live region';}
 map.addEventListener('click',e=>{if(!world.region)return;const r=map.getBoundingClientRect();focusObject([(e.clientX-r.left)/r.width*world.width,(1-(e.clientY-r.top)/r.height)*world.height,world.pos?.[2]??25],world.width,world.height);});
 function drawArea(){if($('area').hidden)return;const list=$('area-list'),filter=$('area-filter').value.toLowerCase(),items=world.items.filter(o=>(''+o.id+' '+(o.pcode===47?'avatar':o.sculpt?'mesh/sculpt':'primitive')).includes(filter));list.replaceChildren();for(const o of items.slice(0,150)){const b=el('button'),kind=o.pcode===47?'Avatar':o.sculpt?'Mesh/sculpt':'Primitive';b.textContent=kind+' · ID '+o.id;const small=el('small');small.textContent=o.pos.map(x=>x.toFixed(1)).join(', ');b.append(small);b.addEventListener('click',()=>focusObject(o.pos,world.width,world.height));list.append(b);}$('area-caption').textContent=items.length+' received entities'+(items.length>150?' · first 150 shown':'');}
 $('area-filter').addEventListener('input',drawArea);
 return {updateWorld(next){world=next;drawMap();drawArea();},connection(active,region='',name=''){connected=active;$('connection-dot').classList.toggle('online',active);$('region-name').textContent=active?region:'Not connected';$('avatar-name').textContent=active?name:'';$('connection-status').textContent=active?'Connected':'Offline';$('toolbar-logout').hidden=!active;$('open-login').hidden=active||$('live').hidden;$('move-state').textContent=active?'Controls ready':'Connect first';},panel};
}
