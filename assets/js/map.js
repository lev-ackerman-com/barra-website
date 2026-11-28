/* Route map with a "View my location" button. Tilted 3D map like a maps app.
   Map: MapLibre GL + OpenFreeMap (free, no API key), loaded only when the map is close to the screen.
   Location: the browser's own GPS. It is shown only to the visitor, never saved or sent anywhere. */
(()=>{
/* ===== EDIT THIS: terminals and the road the buses really use ===== */
const ROUTE={
  from:{name:"Alabang TSC",lat:14.4186,lng:121.0354},   /* palitan ng eksaktong pin ng terminal */
  to:{name:"PITX",lat:14.5108,lng:120.9908},
  via:[],              /* optional na dadaanan, hal. [[14.4442,121.0206]] para sundan ang tunay na kalsada */
  onRouteMeters:1000   /* hanggang ilang metro mula sa ruta bibilangin na "nasa ruta" */
};
const STYLE="https://tiles.openfreemap.org/styles/liberty";   /* has 3D buildings */
const CDN="https://cdn.jsdelivr.net/npm/maplibre-gl@4.7.1/dist/";
const SAT_TILES="https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}";   /* Esri imagery, no key needed */
const RED="#c8321e",GREY="#b8aaa0",BLUE="#1a73e8";

const el=document.getElementById("routeMap");if(!el)return;
const $=id=>document.getElementById(id);
const btn=$("locBtn"),fitBtn=$("fitBtn"),status=$("locStatus"),read=$("locRead");
const calm=matchMedia("(prefers-reduced-motion:reduce)").matches;
const IDLE="Your location is shown only to you and is never saved. Press the map to start using it.";
const HANDLERS=["dragPan","scrollZoom","boxZoom","dragRotate","keyboard","doubleClickZoom","touchZoomRotate","touchPitch"];
const touchy=matchMedia("(pointer:coarse)").matches;
let map,active=false,lock,dir=0,hist=[],povOn=false,povBtn,autoAsked=false,pts=[],cum=[0],me,meEl,watch=null,follow=true,first=true,ready=null,approx=false,last=null,bounds;

const say=(t,err)=>{status.textContent=t;status.classList.toggle("err",!!err)};
const km=m=>m<1000?Math.max(10,Math.round(m/10)*10)+" m":(m/1000).toFixed(1)+" km";
const rad=Math.PI/180;

/* X button: leave "move the map" mode so the page can scroll again */
const close=document.createElement("button");
close.type="button";close.className="rmap-close";close.hidden=true;close.setAttribute("aria-label","Done moving the map");close.title="Done moving the map";
close.innerHTML='<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>';
el.parentElement.appendChild(close);

function loadLib(){
  if(window.maplibregl)return Promise.resolve();
  return new Promise((ok,bad)=>{
    const c=document.createElement("link");c.rel="stylesheet";c.href=CDN+"maplibre-gl.css";document.head.appendChild(c);
    const s=document.createElement("script");s.src=CDN+"maplibre-gl.js";s.onload=ok;s.onerror=()=>bad(new Error("lib"));document.head.appendChild(s);
  });
}

/* road route from the free OSRM service; cached so it loads once per browser */
async function getRoute(){
  const all=[[ROUTE.from.lat,ROUTE.from.lng],...ROUTE.via,[ROUTE.to.lat,ROUTE.to.lng]];
  const key="barras-route-v1:"+JSON.stringify(all);
  try{const c=JSON.parse(localStorage.getItem(key));if(c&&c.length>10)return c}catch(e){}
  const url="https://router.project-osrm.org/route/v1/driving/"+all.map(p=>p[1]+","+p[0]).join(";")+"?overview=full&geometries=geojson";
  const ctl=new AbortController(),t=setTimeout(()=>ctl.abort(),9000);
  try{
    const j=await(await fetch(url,{signal:ctl.signal})).json();
    const c=j.routes[0].geometry.coordinates.map(p=>[+p[1].toFixed(5),+p[0].toFixed(5)]);
    try{localStorage.setItem(key,JSON.stringify(c))}catch(e){}
    return c;
  }catch(e){approx=true;return all}   /* offline fallback: straight line between the points */
  finally{clearTimeout(t)}
}

function hav(a,b){
  const dLat=(b[0]-a[0])*rad,dLng=(b[1]-a[1])*rad;
  const s=Math.sin(dLat/2)**2+Math.cos(a[0]*rad)*Math.cos(b[0]*rad)*Math.sin(dLng/2)**2;
  return 12742000*Math.asin(Math.sqrt(s));
}
/* closest point on the route: how far away it is, and how far along the route it sits */
function nearest(p){
  const k=Math.cos(p[0]*rad)*111320;let best={d:Infinity,at:0};
  for(let i=0;i<pts.length-1;i++){
    const a=pts[i],b=pts[i+1];
    const ax=(a[1]-p[1])*k,ay=(a[0]-p[0])*110540,bx=(b[1]-p[1])*k,by=(b[0]-p[0])*110540;
    const dx=bx-ax,dy=by-ay,l2=dx*dx+dy*dy;
    const t=l2?Math.max(0,Math.min(1,-(ax*dx+ay*dy)/l2)):0;
    const d=Math.hypot(ax+t*dx,ay+t*dy);
    if(d<best.d)best={d,at:cum[i]+t*(cum[i+1]-cum[i])};
  }
  return best;
}
function circle(c,r){
  const o=[];for(let i=0;i<=48;i++){const a=i/48*2*Math.PI;o.push([c[1]+r*Math.cos(a)/(111320*Math.cos(c[0]*rad)),c[0]+r*Math.sin(a)/110540])}
  return{type:"Feature",geometry:{type:"Polygon",coordinates:[o]}};
}
const EMPTY={type:"FeatureCollection",features:[]};

/* the part of the route you already passed turns grey */
function progress(f,d){
  if(approx||!map.getLayer("route-line"))return;
  /* grey = the part behind you, red = what is still ahead (works for both directions) */
  const g=!d||f<=0.002||f>=0.998?["interpolate",["linear"],["line-progress"],0,RED,1,RED]
    :d>0?["step",["line-progress"],GREY,f,RED]:["step",["line-progress"],RED,f,GREY];
  map.setPaintProperty("route-line","line-gradient",g);
}
/* geometry helpers for direction and the POV camera */
function pointAt(d){
  d=Math.max(0,Math.min(cum[cum.length-1],d));let i=0;while(i<cum.length-2&&cum[i+1]<d)i++;
  const t=(d-cum[i])/((cum[i+1]-cum[i])||1);
  return[pts[i][0]+(pts[i+1][0]-pts[i][0])*t,pts[i][1]+(pts[i+1][1]-pts[i][1])*t];
}
function brg(a,b){
  const dl=(b[1]-a[1])*rad,y=Math.sin(dl)*Math.cos(b[0]*rad),x=Math.cos(a[0]*rad)*Math.sin(b[0]*rad)-Math.sin(a[0]*rad)*Math.cos(b[0]*rad)*Math.cos(dl);
  return(Math.atan2(y,x)/rad+360)%360;
}
const routeBearing=at=>brg(pointAt(at-20),pointAt(at+20));   /* direction of the road, Alabang -> PITX */
function ahead(ll,b,m){const r=b*rad;return[ll[0]+m*Math.sin(r)/(111320*Math.cos(ll[1]*rad)),ll[1]+m*Math.cos(r)/110540]}
/* which way are you going? from the GPS heading when it is known, otherwise from how you moved along the route */
function updateDir(at,moving,h){
  hist.push(at);if(hist.length>6)hist.shift();
  let d=0;
  if(moving){const x=((h-routeBearing(at))%360+540)%360-180;if(Math.abs(x)<70)d=1;else if(Math.abs(x)>110)d=-1}
  if(!d&&hist.length>=3){const ch=hist[hist.length-1]-hist[0];if(ch>40)d=1;else if(ch<-40)d=-1}
  if(d)dir=d;
}
function fit(extra){
  const b=new maplibregl.LngLatBounds(bounds.getSouthWest(),bounds.getNorthEast());
  if(extra)b.extend(extra);
  map.fitBounds(b,{padding:{top:80,bottom:50,left:50,right:50},pitch:map.getPitch()>8?42:0,bearing:0,duration:calm?0:1000});
}
function pin(t,side){
  const e=document.createElement("div");e.className="tmk "+side;
  const s=document.createElement("span");s.textContent=t.name;e.appendChild(s);
  return new maplibregl.Marker({element:e}).setLngLat([t.lng,t.lat]).addTo(map);
}
function cone(){
  if(!meEl)return;
  const h=last&&last.h,c=meEl.firstChild;
  c.style.display=h==null?"none":"block";
  if(h!=null)c.style.transform="rotate("+(h-map.getBearing())+"deg)";
}

const stage=el.parentElement;
function setActive(on){
  active=on;el.classList.toggle("on",on);stage.classList.toggle("on",on);
  HANDLERS.forEach(h=>map[h][on&&!streetOn?"enable":"disable"]());   /* street level has its own look-around */
  lock.classList.toggle("off",on);close.hidden=!on;
  if(watch===null&&!streetOn&&!status.classList.contains("err"))say(on?"Map mode is on. Drag to move, pinch or scroll to zoom, and press the X when you are done.":IDLE);
  stBar.hidden=chip.hidden=!(on&&streetOn);
  placeClose();
  if(on)map.getCanvas().focus({preventScroll:true});
}
/* the X rides along while you scroll past the map, so it is always within reach */
function placeClose(){
  if(close.hidden)return;
  const r=stage.getBoundingClientRect(),nv=document.getElementById("nav"),navB=nv?nv.getBoundingClientRect().bottom+12:12;
  close.style.top=Math.max(10,Math.min(r.height-56,navB-r.top))+"px";
}
let pcRaf=0;
const pc=()=>{if(!pcRaf)pcRaf=requestAnimationFrame(()=>{pcRaf=0;placeClose()})};
addEventListener("scroll",pc,{passive:true});addEventListener("resize",pc);
close.addEventListener("click",()=>setActive(false));
addEventListener("keydown",e=>{if(e.key==="Escape"&&active)setActive(false)});

/* icon states: blue when your location is on, filled when the map is following you */
let locIcon,viewBtn,saved={pitch:58,bearing:0};
function syncLoc(){
  if(!locIcon)return;
  const on=watch!==null&&!!me;
  locIcon.classList.toggle("on",on);locIcon.classList.toggle("follow",on&&follow);
}
function syncView(){
  if(!viewBtn||!map)return;
  const tilted=map.getPitch()>8;
  viewBtn.textContent=tilted?"2D":"3D";
  viewBtn.setAttribute("aria-label",tilted?"Switch to flat 2D view":"Switch back to tilted 3D view");viewBtn.title=viewBtn.getAttribute("aria-label");
}
/* flat north-up view <-> your previous tilted view (it remembers the tilt and rotation) */
function toggleView(){
  if(streetOn)exitStreet();
  if(povOn){povOn=false;syncPov()}
  if(map.getPitch()>8){saved={pitch:map.getPitch(),bearing:map.getBearing()};map.easeTo({pitch:0,bearing:0,duration:calm?0:700})}
  else map.easeTo({pitch:saved.pitch>8?saved.pitch:58,bearing:saved.bearing,duration:calm?0:700});
}
function group(items){
  const d=document.createElement("div");d.className="maplibregl-ctrl maplibregl-ctrl-group";
  const bs=items.map(([cls,html,label,fn])=>{
    const b=document.createElement("button");b.type="button";b.className=cls;b.setAttribute("aria-label",label);b.title=label;b.innerHTML=html;b.addEventListener("click",fn);d.appendChild(b);return b;
  });
  return{ctl:{onAdd:()=>d,onRemove:()=>d.remove()},btns:bs};
}
const ICON_LOC='<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/></svg>';
const ICON_POV='<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M12 3l7 17-7-4-7 4z"/></svg>';
function syncPov(){if(povBtn){povBtn.classList.toggle("on",povOn);povBtn.setAttribute("aria-pressed",String(povOn))}}
/* POV: the camera sits behind you and looks down the road ahead, like a navigation app */
function togglePov(){
  if(!map)return;
  if(streetOn)exitStreet();
  if(watch===null){povOn=true;syncPov();if(!btn.disabled)startLocate();return}
  povOn=!povOn;syncPov();
  if(povOn){follow=true;syncLoc();cam("again")}else map.easeTo({pitch:58,duration:calm?0:700});
}
const ICON_ROUTE='<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="18" r="2.2"/><circle cx="18" cy="6" r="2.2"/><path d="M8 17c4 0 1-5 5-5s1-5 3.2-5.2"/></svg>';

/* Classic (vector map) <-> Satellite (photo imagery with the place names kept on top) */
let layPop,baseLayers=[],labelPaint={},base="classic";
try{base=localStorage.getItem("barras-map-base")==="sat"?"sat":"classic"}catch(e){}
function setBase(mode,temp){
  base=mode;
  if(!temp)try{localStorage.setItem("barras-map-base",mode)}catch(e){}
  if(layPop)[...layPop.children].forEach(b=>b.classList.toggle("sel",b.dataset.m===mode));
  if(!map||!map.getLayer("sat"))return;
  const sat=mode==="sat";
  map.setLayoutProperty("sat","visibility",sat?"visible":"none");
  baseLayers.forEach(l=>{
    if(l.type!=="symbol"){map.setLayoutProperty(l.id,"visibility",sat?"none":"visible");return}
    try{   /* white labels with a dark halo so they stay readable on photos */
      const o=labelPaint[l.id];
      map.setPaintProperty(l.id,"text-color",sat?"#ffffff":o[0]);
      map.setPaintProperty(l.id,"text-halo-color",sat?"rgba(0,0,0,.75)":o[1]);
      map.setPaintProperty(l.id,"text-halo-width",sat?1.6:o[2]);
    }catch(e){}
  });
  el.style.background=sat?"#1b2a22":"";
}
const ICON_LAYERS='<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l9 5-9 5-9-5z"/><path d="M3 13l9 5 9-5"/></svg>';
function layerCtl(){
  const d=document.createElement("div");d.className="maplibregl-ctrl maplibregl-ctrl-group lay";
  const b=document.createElement("button");b.type="button";b.className="lay-btn";b.title="Map type";b.setAttribute("aria-label","Map type: classic or satellite");b.setAttribute("aria-expanded","false");b.innerHTML=ICON_LAYERS;
  layPop=document.createElement("div");layPop.className="lay-pop";layPop.hidden=true;
  layPop.innerHTML='<button type="button" data-m="classic"><i class="sw sw-c"></i>Classic</button><button type="button" data-m="sat"><i class="sw sw-s"></i>Satellite</button>';
  [...layPop.children].forEach(x=>x.classList.toggle("sel",x.dataset.m===base));
  d.append(b,layPop);
  const open=o=>{layPop.hidden=!o;b.setAttribute("aria-expanded",String(o))};
  b.addEventListener("click",e=>{e.stopPropagation();open(layPop.hidden)});
  layPop.addEventListener("click",e=>{const m=e.target.closest("button");if(m){setBase(m.dataset.m);open(false)}});
  document.addEventListener("click",e=>{if(!d.contains(e.target))open(false)});
  addEventListener("keydown",e=>{if(e.key==="Escape")open(false)});
  return{onAdd:()=>d,onRemove:()=>d.remove()};
}

/* ===== Street level: a person's-eye view, standing on the road (about the height of a bus window) =====
   Built from the map itself (3D buildings and roads), not from photos. */
const EYE_Z=21,EYE_PITCH=84,STEP_M=30;
let streetOn=false,sAt=0,sFace=1,sRaf=0,sBase=null,stBtn,stBar,hold=0;
const mpp=(z,lat)=>78271.5*Math.cos(lat*rad)/Math.pow(2,z);
const faceB=at=>(routeBearing(at)+(sFace<0?180:0))%360;
function streetOpts(at,b){
  const pt=pointAt(at),m=1.5*el.clientHeight*Math.sin(EYE_PITCH*rad)*mpp(EYE_Z,pt[0]);   /* put the camera itself on the road */
  return{center:ahead([pt[1],pt[0]],b,m),zoom:EYE_Z,pitch:EYE_PITCH,bearing:b};
}
function streetSay(){
  const total=cum[cum.length-1],to=sFace>0?ROUTE.to:ROUTE.from,left=sFace>0?total-sAt:sAt;
  chip.textContent="Facing "+to.name+" \u00b7 "+(left/1000).toFixed(2)+" km to go";
  say("Street level. Drag to look around, use the buttons to move, or click the red road to go there.");
}
function streetGo(to,turn){
  cancelAnimationFrame(sRaf);
  const total=cum[cum.length-1];to=Math.max(0,Math.min(total,to));
  if(turn&&Math.abs(to-sAt)>5)sFace=to>sAt?1:-1;   /* face the way you are going */
  const a0=sAt,b0=map.getBearing(),b1=faceB(to),db=((b1-b0)%360+540)%360-180;
  const dur=calm?0:Math.min(1100,350+Math.abs(to-a0)/3),t0=performance.now();
  sAt=to;
  const step=t=>{
    const k=dur?Math.min(1,(t-t0)/dur):1,e=k<.5?2*k*k:1-Math.pow(-2*k+2,2)/2;
    map.jumpTo(streetOpts(a0+(to-a0)*e,b0+db*e));
    if(k<1)sRaf=requestAnimationFrame(step);
  };
  step(t0);streetSay();
}
function enterStreet(){
  if(!map||streetOn)return;
  streetOn=true;povOn=false;syncPov();follow=false;syncLoc();
  sBase=base;if(base!=="classic")setBase("classic",true);   /* photos look wrong at eye level, so use the classic map */
  map.setMaxZoom(22);
  const c=map.getCenter();
  sAt=last&&last.n!=null?last.n:nearest([c.lat,c.lng]).at;
  sFace=dir||1;
  el.classList.add("st");stBtn.classList.add("on");stBtn.setAttribute("aria-pressed","true");
  setActive(true);
  const b=faceB(sAt);
  map.easeTo(Object.assign(streetOpts(sAt,b),{duration:calm?0:1500,essential:true}));
  streetSay();
}
function exitStreet(){
  if(!streetOn)return;
  streetOn=false;cancelAnimationFrame(sRaf);clearInterval(hold);
  el.classList.remove("st");stBtn.classList.remove("on");stBtn.setAttribute("aria-pressed","false");
  map.setMaxZoom(19);
  if(sBase&&sBase!==base)setBase(sBase,true);
  setActive(active);
  const pt=pointAt(sAt);
  map.easeTo({center:[pt[1],pt[0]],zoom:15.5,pitch:55,bearing:0,duration:calm?0:1100,essential:true});
  say(IDLE);
}
const ICON_STREET='<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="5" r="2.2"/><path d="M12 8.5V14m0 0l-3 7m3-7l3 7M8 11.5h8"/></svg>';
const IC_UP='<svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"><path d="M6 14l6-6 6 6"/><path d="M6 20l6-6 6 6" opacity=".45"/></svg>';
const IC_DOWN='<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>';
const IC_TURN='<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M9 14L4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/></svg>';
let chip;
function streetBar(){
  stBar=document.createElement("div");stBar.className="rmap-street";stBar.hidden=true;stBar.setAttribute("role","group");stBar.setAttribute("aria-label","Street level controls");
  const mk=(a,cls,ic,label,aria)=>'<button type="button" class="'+cls+'" data-a="'+a+'" aria-label="'+aria+'"><i>'+ic+'</i><span>'+label+'</span></button>';
  stBar.innerHTML=mk("back","",IC_DOWN,"Back","Move back")+mk("fwd","fw",IC_UP,"Forward","Move forward")+mk("turn","",IC_TURN,"Turn","Turn around");
  chip=document.createElement("div");chip.className="rmap-chip";chip.hidden=true;chip.setAttribute("aria-live","polite");
  const act=a=>{if(!streetOn)return;if(a==="turn"){sFace*=-1;streetGo(sAt)}else streetGo(sAt+(a==="fwd"?STEP_M:-STEP_M)*sFace)};
  stBar.addEventListener("pointerdown",e=>{   /* tap = one step, hold = keep walking */
    const b=e.target.closest("button");if(!b)return;e.preventDefault();clearInterval(hold);
    const a=b.dataset.a;b.classList.add("hot");act(a);if(a!=="turn")hold=setInterval(()=>act(a),650);
  });
  ["pointerup","pointercancel","pointerleave"].forEach(t=>stBar.addEventListener(t,()=>{clearInterval(hold);stBar.querySelectorAll(".hot").forEach(b=>b.classList.remove("hot"))}));
  stBar.addEventListener("click",e=>{const b=e.target.closest("button");if(b&&e.detail===0)act(b.dataset.a)});   /* keyboard */
  stage.appendChild(stBar);stage.appendChild(chip);
}
streetBar();

function init(){
  return ready||(ready=(async()=>{
    await loadLib();
    pts=await getRoute();
    for(let i=1;i<pts.length;i++)cum.push(cum[i-1]+hav(pts[i-1],pts[i]));
    const coords=pts.map(p=>[p[1],p[0]]);
    bounds=coords.reduce((b,c)=>b.extend(c),new maplibregl.LngLatBounds(coords[0],coords[0]));
    map=new maplibregl.Map({
      container:el,style:STYLE,bounds:bounds,fitBoundsOptions:{padding:{top:80,bottom:50,left:50,right:50},pitch:42},
      pitch:42,maxPitch:85,maxZoom:19,attributionControl:{compact:true}
    });
    map.addControl(new maplibregl.NavigationControl({showZoom:true,showCompass:false}),"top-right");
    const g1=group([["vw-btn","3D","Switch to flat 2D view",toggleView]]);viewBtn=g1.btns[0];
    const g2=group([["loc-btn",ICON_LOC,"Find my location",()=>{
                      if(watch===null){if(!btn.disabled)startLocate()}else{if(streetOn)exitStreet();follow=true;syncLoc();cam("again")}}],
                    ["route-btn",ICON_ROUTE,"Show the whole route",showRoute],
                    ["pov-btn",ICON_POV,"Navigation view: camera behind you",togglePov],
                    ["st-btn",ICON_STREET,"Street level view",()=>streetOn?exitStreet():enterStreet()]]);locIcon=g2.btns[0];povBtn=g2.btns[2];stBtn=g2.btns[3];
    map.addControl(g1.ctl,"top-right");map.addControl(layerCtl(),"top-right");map.addControl(g2.ctl,"top-right");
    map.on("pitch",syncView);syncView();
    ["gesturestart","gesturechange","gestureend"].forEach(t=>el.addEventListener(t,e=>{if(active)e.preventDefault()}));   /* iOS: no page pinch-zoom while the map is active */
    /* locked until the visitor clicks or taps the map, so scrolling the page never gets stuck on it */
    lock=document.createElement("button");lock.type="button";lock.className="rmap-lock";
    lock.innerHTML='<span><svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 11V5.5a1.5 1.5 0 0 1 3 0V10m0 0V8.5a1.5 1.5 0 0 1 3 0V11m0 0v-.5a1.5 1.5 0 0 1 3 0V15a6 6 0 0 1-6 6h-1a6 6 0 0 1-4.7-2.3L4 15.5a1.6 1.6 0 0 1 2.5-2L9 15"/></svg>'+(touchy?"Tap to use the map":"Click to use the map")+"</span><small>"+(touchy?"Move, zoom and find your location":"Move, zoom and explore the route")+"</small>";
    lock.addEventListener("click",()=>{setActive(true);if(touchy&&!autoAsked&&watch===null&&!btn.disabled){autoAsked=true;startLocate()}});   /* phones: the first tap also asks for your location */
    el.appendChild(lock);
    el.addEventListener("wheel",e=>{if(active)e.stopPropagation()});
    setActive(false);
    await new Promise((ok,bad)=>{const t=setTimeout(()=>bad(new Error("style")),15000);map.once("load",()=>{clearTimeout(t);ok()})});

    const styleLayers=map.getStyle().layers;
    const before=(styleLayers.find(l=>l.type==="symbol")||{}).id;   /* keep road and place names on top */
    baseLayers=styleLayers.map(l=>({id:l.id,type:l.type}));
    baseLayers.forEach(l=>{if(l.type==="symbol")labelPaint[l.id]=[map.getPaintProperty(l.id,"text-color"),map.getPaintProperty(l.id,"text-halo-color"),map.getPaintProperty(l.id,"text-halo-width")]});
    map.addSource("sat",{type:"raster",tiles:[SAT_TILES],tileSize:256,maxzoom:19,attribution:"Imagery &copy; Esri, Maxar, Earthstar Geographics"});
    map.addLayer({id:"sat",type:"raster",source:"sat",layout:{visibility:"none"}},before);
    map.addSource("acc",{type:"geojson",data:EMPTY});
    map.addSource("route",{type:"geojson",lineMetrics:true,data:{type:"Feature",geometry:{type:"LineString",coordinates:coords}}});
    map.addLayer({id:"acc-fill",type:"fill",source:"acc",paint:{"fill-color":BLUE,"fill-opacity":.13}},before);
    map.addLayer({id:"route-casing",type:"line",source:"route",layout:{"line-cap":"round","line-join":"round"},paint:{"line-color":"#fffaf3","line-width":["interpolate",["linear"],["zoom"],9,7,16,16],"line-opacity":.95}},before);
    const paint={"line-width":["interpolate",["linear"],["zoom"],9,3.5,16,9]};
    if(approx){paint["line-color"]=RED;paint["line-dasharray"]=[1.2,1.6]}else paint["line-gradient"]=["interpolate",["linear"],["line-progress"],0,RED,1,RED];
    map.addLayer({id:"route-line",type:"line",source:"route",layout:{"line-cap":"round","line-join":"round"},paint},before);
    pin(ROUTE.from,"r");pin(ROUTE.to,"l");
    setBase(base);

    /* street level: drag to look around, click the red road to walk there */
    let lk=null,dragged=false;
    const cc=map.getCanvasContainer();
    cc.addEventListener("pointerdown",e=>{if(streetOn&&active&&e.button===0){lk={x:e.clientX,b:map.getBearing()};dragged=false}});
    addEventListener("pointermove",e=>{if(lk){if(Math.abs(e.clientX-lk.x)>4)dragged=true;cancelAnimationFrame(sRaf);map.jumpTo(streetOpts(sAt,lk.b-(e.clientX-lk.x)*.3))}});
    addEventListener("pointerup",()=>{lk=null});
    map.on("click",e=>{
      if(!streetOn)return;
      if(dragged){dragged=false;return}   /* that was a look-around drag, not a click on the road */
      const n=nearest([e.lngLat.lat,e.lngLat.lng]);
      if(n.d>=35)return;
      /* far-away road is too close to the horizon to click accurately, so only nearby road counts */
      if(Math.abs(n.at-sAt)>450){say("That part of the road is too far to click. Use the arrows to get closer, or press Show full route to start from somewhere else.",true);return}
      streetGo(n.at,true);
    });
    /* scrolled away: once about 80% of the map is out of view, leave map mode. Touch it again to resume. */
    new IntersectionObserver(es=>{if(active&&es[es.length-1].intersectionRatio<.2)setActive(false)},{threshold:[.2]}).observe(stage);
    map.on("rotate",cone);
    map.on("movestart",e=>{if(e.originalEvent&&e.originalEvent.type!=="click"){follow=false;povOn=false;syncPov();syncLoc()}});   /* you moved the map yourself: stop following. Zoom and 2D/3D buttons do not count */
    if(approx)say("The road line could not be loaded, so the route shown is approximate.",true);
  })().catch(e=>{if(map){map.remove();map=null}ready=null;throw e}));
}

function cam(mode){
  if(!last||!map)return;
  const o={duration:calm?0:(mode==="first"?1800:mode==="again"?1000:900),essential:true};
  const b=last.h!=null?last.h:(povOn&&last.b!=null?last.b:null);
  if(b!=null)o.bearing=b;
  if(povOn){
    const z=17,m=.22*el.clientHeight*78271.5*Math.cos(last.p[0]*rad)/Math.pow(2,z);   /* look ahead so you sit in the lower part of the screen */
    o.zoom=z;o.pitch=66;o.center=ahead(last.ll,b!=null?b:map.getBearing(),m);
  }else{
    o.center=last.ll;
    if(mode==="first"){o.zoom=16.5;o.pitch=58}else if(mode==="again")o.zoom=Math.max(map.getZoom(),15.5);
  }
  map.easeTo(o);
}

function show(pos){
  if(status.classList.contains("err")&&me)say(dir?"You are heading to "+(dir>0?ROUTE.to.name:ROUTE.from.name)+". The grey part of the route is behind you.":"Showing your live location.");
  const c=pos.coords,p=[c.latitude,c.longitude],ll=[c.longitude,c.latitude];
  const moving=c.heading!=null&&!isNaN(c.heading)&&(c.speed||0)>1;
  last={p,ll,h:moving?c.heading:null};
  if(!me){
    meEl=document.createElement("div");meEl.className="me";meEl.innerHTML="<b></b><i></i>";
    me=new maplibregl.Marker({element:meEl}).setLngLat(ll).addTo(map);
  }else me.setLngLat(ll);
  map.getSource("acc").setData(circle(p,c.accuracy||0));
  cone();

  const n=nearest(p),on=n.d<=ROUTE.onRouteMeters,cells=read.children;
  const set=(i,k,v)=>{cells[i].children[0].textContent=k;cells[i].children[1].textContent=v};
  const total=cum[cum.length-1],prev=dir;
  if(on)updateDir(n.at,moving,c.heading);else hist=[];
  if(on)last.n=n.at;
  if(on)last.b=dir?(routeBearing(n.at)+(dir<0?180:0))%360:null;
  if(on){
    if(dir){
      const left=dir>0?total-n.at:n.at;
      set(0,"Heading to",dir>0?ROUTE.to.name:ROUTE.from.name);
      set(1,"Distance left",km(left));
      set(2,"Already covered",km(total-left));
    }else{
      set(0,"You are","On the route");
      set(1,"From "+ROUTE.from.name,km(n.at));
      set(2,"To "+ROUTE.to.name,km(total-n.at));
    }
    progress(n.at/total,dir);
    if(dir&&dir!==prev&&!first)say("You are heading to "+(dir>0?ROUTE.to.name:ROUTE.from.name)+". The grey part of the route is behind you.");
  }else{
    const dF=hav(p,[ROUTE.from.lat,ROUTE.from.lng]),dT=hav(p,[ROUTE.to.lat,ROUTE.to.lng]);
    set(0,"You are","Off the route");
    set(1,"Distance to route",km(n.d));
    set(2,"Nearest terminal",(dF<dT?ROUTE.from.name:ROUTE.to.name)+", "+km(Math.min(dF,dT)));
    progress(0,0);
  }
  read.hidden=false;

  if(first){
    first=false;follow=true;
    if(streetOn){/* stay at street level */}else if(on)cam("first");else{fit(ll);follow=false;povOn=false;syncPov()}
    btn.disabled=false;btn.classList.remove("busy");btn.textContent="Hide my location";syncLoc();
    say(on?"Showing your live location. Keep moving and I will work out which way you are going.":"You are not on the route right now. You can still see where you are on the map.");
  }else if(follow&&on)cam("tick");
}

function fail(e){
  /* a short signal loss (tunnel, underpass) must not end the trip: keep watching once we already had a fix */
  if(e.code!==1&&me){say("Lost the GPS signal for a moment. Waiting for it to come back.",true);return}
  stop(true);
  const m={1:"Location is blocked. Allow location for this site in your browser settings, then try again.",
           2:"Your device could not find a location signal. Turn on GPS or move to an open area, then try again.",
           3:"Finding your location took too long. Try again."};
  say(m[e.code]||"Your location could not be found. Try again.",true);
}

function stop(keepMsg){
  if(watch!==null)navigator.geolocation.clearWatch(watch);
  watch=null;first=true;last=null;dir=0;hist=[];povOn=false;syncPov();
  if(me){me.remove();me=meEl=null}
  if(map&&map.getSource("acc")){map.getSource("acc").setData(EMPTY);progress(0,0)}
  syncLoc();read.hidden=true;btn.disabled=false;btn.classList.remove("busy");btn.textContent="View my location";
  if(!keepMsg){say(IDLE);if(map)fit()}
}

async function startLocate(){
  if(!navigator.geolocation){say("This browser cannot share its location.",true);return}
  if(window.isSecureContext===false){say("Location only works when the site is opened over https.",true);return}
  btn.disabled=true;btn.classList.add("busy");btn.textContent="Finding you";say("Allow location when your browser asks.");
  try{await init()}catch(e){stop(true);say("The map could not load. Check your internet connection and try again. If it keeps failing, your browser may not support 3D maps.",true);return}
  watch=navigator.geolocation.watchPosition(show,fail,{enableHighAccuracy:true,maximumAge:5000,timeout:20000});
}
btn.addEventListener("click",()=>{if(watch!==null)stop();else startLocate()});

function showRoute(){if(map){if(streetOn)exitStreet();follow=false;syncLoc();fit()}}
fitBtn.addEventListener("click",showRoute);

/* load the map only when it is about to be seen */
const io=new IntersectionObserver(es=>{
  if(es.some(e=>e.isIntersecting)){io.disconnect();init().catch(()=>say("The map could not load. Check your internet connection, then press View my location to try again.",true))}
},{rootMargin:"500px 0px"});
io.observe(el);
})();