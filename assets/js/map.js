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
const RED="#c8321e",GREY="#b8aaa0",BLUE="#1a73e8";

const el=document.getElementById("routeMap");if(!el)return;
const $=id=>document.getElementById(id);
const btn=$("locBtn"),fitBtn=$("fitBtn"),status=$("locStatus"),read=$("locRead");
const calm=matchMedia("(prefers-reduced-motion:reduce)").matches;
const IDLE="Your location is shown only to you and is never saved. When the map is active, right-click and drag (or use two fingers) to tilt and rotate it.";
const HANDLERS=["dragPan","scrollZoom","boxZoom","dragRotate","keyboard","doubleClickZoom","touchZoomRotate","touchPitch"];
const touchy=matchMedia("(pointer:coarse)").matches;
let map,active=false,lock,pts=[],cum=[0],me,meEl,watch=null,follow=true,first=true,ready=null,approx=false,last=null,bounds;

const say=(t,err)=>{status.textContent=t;status.classList.toggle("err",!!err)};
const km=m=>m<1000?Math.max(10,Math.round(m/10)*10)+" m":(m/1000).toFixed(1)+" km";
const rad=Math.PI/180;

/* small "center on me" button inside the map, only shown after you moved the map away */
const here=document.createElement("button");
here.type="button";here.className="rmap-here";here.hidden=true;here.setAttribute("aria-label","Center on my location");
here.innerHTML='<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/></svg>';
el.parentElement.appendChild(here);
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
function progress(f){
  if(approx||!map.getLayer("route-line"))return;
  map.setPaintProperty("route-line","line-gradient",f>0.002?["step",["line-progress"],GREY,f,RED]:["interpolate",["linear"],["line-progress"],0,RED,1,RED]);
}
function fit(extra){
  const b=new maplibregl.LngLatBounds(bounds.getSouthWest(),bounds.getNorthEast());
  if(extra)b.extend(extra);
  map.fitBounds(b,{padding:{top:80,bottom:50,left:50,right:50},pitch:42,bearing:0,duration:calm?0:1000});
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

function setActive(on){
  active=on;
  HANDLERS.forEach(h=>map[h][on?"enable":"disable"]());
  lock.hidden=on;close.hidden=!on;
  if(on)map.getCanvas().focus({preventScroll:true});
}
close.addEventListener("click",()=>setActive(false));
addEventListener("keydown",e=>{if(e.key==="Escape"&&active)setActive(false)});

function init(){
  return ready||(ready=(async()=>{
    await loadLib();
    pts=await getRoute();
    for(let i=1;i<pts.length;i++)cum.push(cum[i-1]+hav(pts[i-1],pts[i]));
    const coords=pts.map(p=>[p[1],p[0]]);
    bounds=coords.reduce((b,c)=>b.extend(c),new maplibregl.LngLatBounds(coords[0],coords[0]));
    map=new maplibregl.Map({
      container:el,style:STYLE,bounds:bounds,fitBoundsOptions:{padding:{top:80,bottom:50,left:50,right:50},pitch:42},
      pitch:42,maxPitch:78,attributionControl:{compact:true}
    });
    map.addControl(new maplibregl.NavigationControl({showZoom:true,showCompass:true,visualizePitch:true}),"top-right");
    /* locked until the visitor clicks or taps the map, so scrolling the page never gets stuck on it */
    lock=document.createElement("button");lock.type="button";lock.className="rmap-lock";
    lock.innerHTML="<span>"+(touchy?"Tap the map to move it":"Click the map to move it")+"</span>";
    lock.addEventListener("click",()=>setActive(true));
    el.appendChild(lock);
    el.addEventListener("wheel",e=>{if(active)e.stopPropagation()});
    setActive(false);
    await new Promise((ok,bad)=>{const t=setTimeout(()=>bad(new Error("style")),15000);map.once("load",()=>{clearTimeout(t);ok()})});

    const before=(map.getStyle().layers.find(l=>l.type==="symbol")||{}).id;   /* keep road and place names on top */
    map.addSource("acc",{type:"geojson",data:EMPTY});
    map.addSource("route",{type:"geojson",lineMetrics:true,data:{type:"Feature",geometry:{type:"LineString",coordinates:coords}}});
    map.addLayer({id:"acc-fill",type:"fill",source:"acc",paint:{"fill-color":BLUE,"fill-opacity":.13}},before);
    map.addLayer({id:"route-casing",type:"line",source:"route",layout:{"line-cap":"round","line-join":"round"},paint:{"line-color":"#fffaf3","line-width":["interpolate",["linear"],["zoom"],9,7,16,16],"line-opacity":.95}},before);
    const paint={"line-width":["interpolate",["linear"],["zoom"],9,3.5,16,9]};
    if(approx){paint["line-color"]=RED;paint["line-dasharray"]=[1.2,1.6]}else paint["line-gradient"]=["interpolate",["linear"],["line-progress"],0,RED,1,RED];
    map.addLayer({id:"route-line",type:"line",source:"route",layout:{"line-cap":"round","line-join":"round"},paint},before);
    pin(ROUTE.from,"r");pin(ROUTE.to,"l");

    map.on("rotate",cone);
    map.on("movestart",e=>{if(e.originalEvent&&e.originalEvent.type!=="click"){follow=false;here.hidden=!me}});   /* zoom/compass buttons do not stop following */   /* you moved the map yourself: stop following */
    if(approx)say("The road line could not be loaded, so the route shown is approximate.",true);
  })().catch(e=>{if(map){map.remove();map=null}ready=null;throw e}));
}

function cam(mode){
  if(!last||!map)return;
  const o={center:last.ll,duration:calm?0:(mode==="first"?1800:mode==="again"?1000:900),essential:true};
  if(mode!=="tick"){o.zoom=mode==="first"?16.5:Math.max(map.getZoom(),15.5);o.pitch=58}
  if(last.h!=null)o.bearing=last.h;
  map.easeTo(o);
}

function show(pos){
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
  const total=cum[cum.length-1];
  if(on){
    set(0,"You are","On the route");
    set(1,"From "+ROUTE.from.name,km(n.at));
    set(2,"To "+ROUTE.to.name,km(total-n.at));
    progress(n.at/total);
  }else{
    const dF=hav(p,[ROUTE.from.lat,ROUTE.from.lng]),dT=hav(p,[ROUTE.to.lat,ROUTE.to.lng]);
    set(0,"You are","Off the route");
    set(1,"Distance to route",km(n.d));
    set(2,"Nearest terminal",(dF<dT?ROUTE.from.name:ROUTE.to.name)+", "+km(Math.min(dF,dT)));
    progress(0);
  }
  read.hidden=false;

  if(first){
    first=false;follow=true;here.hidden=true;
    if(on)cam("first");else{fit(ll);follow=false}
    btn.disabled=false;btn.classList.remove("busy");btn.textContent="Hide my location";
    say(on?"Showing your live location. The map follows you as you move.":"You are not on the route right now. You can still see where you are on the map.");
  }else if(follow&&on)cam("tick");
}

function fail(e){
  stop(true);
  const m={1:"Location is blocked. Allow location for this site in your browser settings, then try again.",
           2:"Your device could not find a location signal. Turn on GPS or move to an open area, then try again.",
           3:"Finding your location took too long. Try again."};
  say(m[e.code]||"Your location could not be found. Try again.",true);
}

function stop(keepMsg){
  if(watch!==null)navigator.geolocation.clearWatch(watch);
  watch=null;first=true;last=null;here.hidden=true;
  if(me){me.remove();me=meEl=null}
  if(map&&map.getSource("acc")){map.getSource("acc").setData(EMPTY);progress(0)}
  read.hidden=true;btn.disabled=false;btn.classList.remove("busy");btn.textContent="View my location";
  if(!keepMsg){say(IDLE);if(map)fit()}
}

btn.addEventListener("click",async()=>{
  if(watch!==null){stop();return}
  if(!navigator.geolocation){say("This browser cannot share its location.",true);return}
  if(window.isSecureContext===false){say("Location only works when the site is opened over https.",true);return}
  btn.disabled=true;btn.classList.add("busy");btn.textContent="Finding you";say("Allow location when your browser asks.");
  try{await init()}catch(e){stop(true);say("The map could not load. Check your internet connection and try again. If it keeps failing, your browser may not support 3D maps.",true);return}
  watch=navigator.geolocation.watchPosition(show,fail,{enableHighAccuracy:true,maximumAge:5000,timeout:20000});
});

here.addEventListener("click",()=>{follow=true;here.hidden=true;cam("again")});
fitBtn.addEventListener("click",()=>{if(map){follow=false;here.hidden=!me;fit()}});

/* load the map only when it is about to be seen */
const io=new IntersectionObserver(es=>{
  if(es.some(e=>e.isIntersecting)){io.disconnect();init().catch(()=>say("The map could not load. Check your internet connection, then press View my location to try again.",true))}
},{rootMargin:"500px 0px"});
io.observe(el);
})();