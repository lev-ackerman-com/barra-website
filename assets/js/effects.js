/* Motion and polish: splash, progress bar, smooth scroll, reveals, nav indicator, back to top, lightbox */
/* always start at the very top on reload (browsers otherwise restore the old scroll position or #hash) */
if("scrollRestoration" in history)history.scrollRestoration="manual";
if(location.hash)history.replaceState(null,"",location.pathname+location.search);
scrollTo(0,0);
addEventListener("load",()=>scrollTo(0,0));
addEventListener("pageshow",e=>{if(e.persisted)scrollTo(0,0)});
(()=>{
const $=(s,r=document)=>r.querySelector(s),$$=(s,r=document)=>[...r.querySelectorAll(s)];
const de=document.documentElement,body=document.body;
const reduce=matchMedia("(prefers-reduced-motion: reduce)").matches;
const fine=matchMedia("(hover:hover) and (pointer:fine)").matches,coarse=matchMedia("(pointer:coarse)").matches;

/* splash -> page ready */
const ready=()=>{if(body.classList.contains("ready"))return;body.classList.add("ready");const s=$("#splash");s&&s.classList.add("hide")};
const spNum=$("#splash .sp-num em"),spBar=$("#splash .sp-bar b");
let loaded=document.readyState==="complete";addEventListener("load",()=>{loaded=true});
const spT=reduce?1:1700,sp0=performance.now();
const spTick=now=>{const p=Math.min(1,(now-sp0)/spT),e=1-Math.pow(1-p,2.2);let v=Math.round(e*100);
  if(!loaded&&v>99)v=99;
  if(spNum)spNum.textContent=String(v).padStart(2,"0");if(spBar)spBar.style.transform="scaleX("+v/100+")";
  if(v<100)requestAnimationFrame(spTick);else setTimeout(ready,reduce?0:350)};
requestAnimationFrame(spTick);
setTimeout(ready,3500);

/* text roll on links and buttons */
$$("#menu a,.foot p a,.copy a,.btn").forEach(el=>{
  if(el.children.length||el.type==="submit")return;
  const t=el.textContent.trim();el.innerHTML=`<span class="roll" data-t="${t}"><span>${t}</span></span>`;
});

/* split headings into words that slide up */
$$("[data-split]").forEach(el=>{
  const text=el.textContent.trim();el.setAttribute("aria-label",text);
  el.innerHTML=text.split(/\s+/).map((w,i)=>`<span class="w" aria-hidden="true"><i style="--i:${i}">${w}</i></span>`).join(" ");
  el.classList.add("split");
});

/* reveal on scroll */
const rio=new IntersectionObserver(es=>es.forEach(e=>{if(e.isIntersecting){e.target.classList.add("in");rio.unobserve(e.target)}}),{threshold:.14,rootMargin:"0px 0px -6% 0px"});
$$("[data-r],.split").filter(el=>!el.closest(".hero")&&!el.closest("dialog")&&!el.closest(".gal")).forEach(el=>rio.observe(el));
/* gallery: ang figure ay naka-clip-path (0 ang nakikita), kaya hindi umaabot sa threshold ang observer niya. Ang buong .gal ang binabantayan natin. */
$$(".gal").forEach(g=>{const gio=new IntersectionObserver(es=>es.forEach(e=>{if(e.isIntersecting){$$("figure",g).forEach(f=>f.classList.add("in"));gio.disconnect()}}),{threshold:.08,rootMargin:"0px 0px -4% 0px"});gio.observe(g)});   /* ang password chips sa dialog ay hindi reveal-on-scroll */

/* inertia scrolling for a mouse wheel (desktop only; trackpads and touch keep native) */
if(!reduce&&!matchMedia("(pointer:coarse)").matches){
  let cur=0,tgt=0,raf=0,last=0,set=0;
  const max=()=>de.scrollHeight-innerHeight;
  const stop=()=>{if(raf)cancelAnimationFrame(raf);raf=0};
  addEventListener("wheel",e=>{
    if(e.ctrlKey||e.defaultPrevented||Math.abs(e.deltaX)>Math.abs(e.deltaY)||body.classList.contains("lock")||body.classList.contains("menu"))return;
    for(let el=e.target;el&&el!==body;el=el.parentElement){
      if(el.scrollHeight>el.clientHeight+1&&/(auto|scroll)/.test(getComputedStyle(el).overflowY))return;
    }
    const d=e.deltaMode===1?e.deltaY*34:e.deltaMode===2?e.deltaY*innerHeight:e.deltaY;
    if(!raf&&e.deltaMode===0&&Math.abs(d)<40)return;
    e.preventDefault();
    if(!raf){cur=tgt=scrollY;set=scrollY}
    tgt=Math.max(0,Math.min(max(),tgt+d));
    if(!raf){last=performance.now();raf=requestAnimationFrame(step)}
  },{passive:false});
  function step(t){
    const dt=Math.min(40,t-last);last=t;
    if(Math.abs(scrollY-set)>2){raf=0;return}
    cur+=(tgt-cur)*(1-Math.pow(1-.11,dt/16.67));
    if(Math.abs(tgt-cur)<.5){scrollTo(0,tgt);raf=0;return}
    scrollTo(0,cur);set=scrollY;raf=requestAnimationFrame(step);
  }
  addEventListener("keydown",e=>{if(raf&&/^(Arrow|Page|Home|End| )/.test(e.key))stop()});
  addEventListener("pointerdown",stop,true);
  window.__stopSmooth=stop;
}

/* smooth anchor links */
document.addEventListener("click",e=>{
  const a=e.target.closest('a[href^="#"]');if(!a)return;
  const id=a.getAttribute("href");if(id.length<2)return;
  if(a.hasAttribute("data-open"))return;
  const t=$(id);if(!t)return;
  e.preventDefault();window.__stopSmooth&&window.__stopSmooth();body.classList.remove("menu");
  scrollTo({top:id==="#top"?0:t.getBoundingClientRect().top+scrollY-62,behavior:"smooth"});
});

/* mobile menu */
const burger=$("#burger");
function setMenu(o){body.classList.toggle("menu",o);burger.setAttribute("aria-expanded",o);burger.setAttribute("aria-label",o?"Close menu":"Open menu")}
burger.addEventListener("click",()=>setMenu(!body.classList.contains("menu")));
addEventListener("keydown",e=>{if(e.key==="Escape"&&body.classList.contains("menu"))setMenu(false)});
addEventListener("resize",()=>{if(innerWidth>960&&body.classList.contains("menu"))setMenu(false)});

/* scroll: progress bar, back to top ring, nav state and indicator, hero parallax */
const prog=$("#progress"),btt=$("#btt"),ring=$(".p",btt),nav=$("#nav"),hi=$("#heroImg"),count=$("#count");
const secs=$$("[data-sec]"),links=$$("#menu a"),ind=$("#menu .ind");
let idx=-1,tick=false;
/* wavy progress bar with a location pin at the front */
const SVGNS="http://www.w3.org/2000/svg";
let pgW=0,pgLen=0,pgFill,pgPin;
function pgBuild(){
  pgW=Math.max(1,Math.round(prog.clientWidth));
  const mid=6,A=3.2,n=Math.max(2,Math.round(pgW/26)),h=pgW/(2*n);
  let d=`M0 ${mid}`;
  for(let k=0;k<2*n;k++){d+=` Q${((k+.5)*h).toFixed(2)} ${mid+(k%2?A*2:-A*2)} ${((k+1)*h).toFixed(2)} ${mid}`}
  prog.innerHTML=`<svg viewBox="0 0 ${pgW} 12" width="${pgW}" height="12" preserveAspectRatio="none"><defs><linearGradient id="pgGrad" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="${pgW}" y2="0"><stop offset="0" stop-color="#f2b705"/><stop offset="1" stop-color="#c8321e"/></linearGradient></defs><path class="pg-track" d="${d}"/><path class="pg-fill" d="${d}"/><g class="pg-pin"><path d="M0 0C-2 -4 -7 -8 -7 -13a7 7 0 1 1 14 0C7 -8 2 -4 0 0z"/><circle cx="0" cy="-13" r="2.6"/></g></svg>`;
  pgFill=prog.querySelector(".pg-fill");pgPin=prog.querySelector(".pg-pin");
  pgLen=pgFill.getTotalLength();pgFill.style.strokeDasharray=pgLen
}
function pgSet(p){
  if(prog.clientWidth!==pgW||!pgFill)pgBuild();
  pgFill.style.strokeDashoffset=(pgLen*(1-p)).toFixed(1);
  const pt=pgFill.getPointAtLength(pgLen*p);
  pgPin.setAttribute("transform",`translate(${Math.max(8,Math.min(pgW-8,pt.x)).toFixed(1)} ${pt.y.toFixed(1)})`)
}

function place(i){
  const sid=secs[i].id==="dashboard"?"top":secs[i].id;   /* Dashboard stays highlighted on the home screen and on Today's trips */
  const l=links.find(a=>a.getAttribute("href")==="#"+sid);
  links.forEach(a=>a.classList.toggle("on",a===l));
  if(l&&getComputedStyle(ind).display!=="none"){ind.style.opacity=1;ind.style.width=l.offsetWidth+"px";ind.style.transform=`translateX(${l.offsetLeft}px)`}else ind.style.opacity=0;
  count.textContent=String(i+1).padStart(2,"0")+" / "+String(secs.length).padStart(2,"0");
}
function update(){
  tick=false;
  const y=scrollY,m=Math.max(1,de.scrollHeight-innerHeight),p=Math.min(1,y/m);
  pgSet(p);
  btt.classList.toggle("show",y>600);ring.style.strokeDashoffset=(125.7*(1-p)).toFixed(1);
  nav.classList.toggle("solid",y>40);
  let i=0;secs.forEach((s,k)=>{if(s.getBoundingClientRect().top<innerHeight*.4)i=k});
  if(i!==idx){idx=i;place(i)}
  if(!reduce&&y<innerHeight*1.3)hi.style.transform=`translate3d(0,${(y*.22).toFixed(1)}px,0) scale(1.08)`;
  const st=$("#steps");if(st){const r=st.getBoundingClientRect();st.style.setProperty("--sp",Math.max(0,Math.min(1,(innerHeight*.7-r.top)/r.height)).toFixed(3))}
}
addEventListener("scroll",()=>{if(!tick){tick=true;requestAnimationFrame(update)}},{passive:true});
addEventListener("resize",()=>{idx=-1;update()});
btt.addEventListener("click",()=>{window.__stopSmooth&&window.__stopSmooth();scrollTo({top:0,behavior:"smooth"})});
update();

/* card spotlight (mouse only) */
$$(".card").forEach(c=>c.addEventListener("pointermove",e=>{const r=c.getBoundingClientRect();c.style.setProperty("--mx",e.clientX-r.left+"px");c.style.setProperty("--my",e.clientY-r.top+"px")}));
/* buttons no longer move toward the cursor */

/* gallery lightbox */
const lb=document.createElement("div");lb.className="lb";lb.hidden=true;lb.innerHTML='<button aria-label="Close">&times;</button><img alt="">';body.append(lb);
const lbi=$("img",lb);
function openLb(im){lbi.src=im.currentSrc||im.src;lbi.alt=im.alt;lb.hidden=false;requestAnimationFrame(()=>lb.classList.add("on"));body.classList.add("lock")}
function closeLb(){lb.classList.remove("on");body.classList.remove("lock");setTimeout(()=>{lb.hidden=true},350)}
$$(".gal img").forEach(im=>{im.tabIndex=0;im.addEventListener("click",()=>openLb(im));im.addEventListener("keydown",e=>{if(e.key==="Enter")openLb(im)})});
lb.addEventListener("click",closeLb);
addEventListener("keydown",e=>{if(e.key==="Escape"&&!lb.hidden)closeLb()});

/* footer: the little bus starts its engine, smoke trails behind, it drives off,
   then BARRA'S TRANSPORTATION appears. Plays each time the footer is reached;
   resets when the footer leaves the screen. */
const stage=$("#stage"),word=$("#megaWord"),cv=$("#smoke"),bus8=$("#footBus");
if(stage&&word&&cv&&bus8){
  /* two lines (BARRA'S / TRANSPORTATION), split into letters that rise in one by one */
  let li=0;
  word.innerHTML=word.textContent.trim().split(/\s+/).map(w=>'<span class="w"><span class="wi">'+[...w].map(c=>'<span class="l" style="--i:'+(li++)+'">'+c+'</span>').join("")+'</span></span>').join("");
  /* scale each line to a smaller logo block (56% of the width) */
  const lines=$$(".w",word);
  function fit(){
    const cw=stage.clientWidth;if(!cw)return;
    lines.forEach(w=>{w.style.fontSize="100px";const ww=w.firstChild.getBoundingClientRect().width;if(ww)w.style.fontSize=(100*cw*.56/ww).toFixed(2)+"px"});
  }
  fit();addEventListener("resize",fit);addEventListener("load",fit);
  if(document.fonts&&document.fonts.ready)document.fonts.ready.then(fit);
  if(reduce){stage.classList.add("static","show")}
  else{
    const ctx=cv.getContext("2d"),RUMBLE=1.2,RUN=2.6;
    let ox=0,oy=0,W=0,H=0,dist=0,x=0,parts=[],raf=0,t0=0,last=0,done=false,shown=false;
    function size(){
      const dpr=Math.min(2,devicePixelRatio||1),cr=cv.getBoundingClientRect(),sr=stage.getBoundingClientRect();
      W=cr.width;H=cr.height;ox=sr.left-cr.left;oy=sr.top-cr.top;
      cv.width=Math.round(W*dpr);cv.height=Math.round(H*dpr);ctx.setTransform(dpr,0,0,dpr,0,0);
      dist=W-ox+30;
    }
    function emit(n,pw){
      const top=bus8.offsetTop,bh=bus8.offsetHeight;
      for(let i=0;i<n&&parts.length<(coarse?70:280);i++)parts.push({
        x:ox+x+4+Math.random()*10,y:oy+top+bh*(.6+Math.random()*.35),
        vx:-(25+Math.random()*55)*(.5+pw),vy:-(8+Math.random()*26),
        r:6+Math.random()*7,g:18+Math.random()*22,a:.14+Math.random()*.1,age:0,life:1.5+Math.random()*1.3
      });
    }
    function draw(dt){
      ctx.clearRect(0,0,W,H);
      parts=parts.filter(p=>p.age<p.life);
      for(const p of parts){
        p.age+=dt;p.x+=p.vx*dt;p.y+=p.vy*dt;p.vx*=1-.6*dt;
        const k=Math.min(1,p.age/p.life),r=p.r+p.g*k*2.2,a=p.a*Math.pow(1-k,1.4)*Math.min(1,p.age*6);
        const g=ctx.createRadialGradient(p.x,p.y,0,p.x,p.y,r);
        g.addColorStop(0,`rgba(244,240,234,${a.toFixed(3)})`);g.addColorStop(1,"rgba(244,240,234,0)");
        ctx.fillStyle=g;ctx.beginPath();ctx.arc(p.x,p.y,r,0,6.2832);ctx.fill();
      }
    }
    function frame(ts){
      const dt=Math.min(.05,Math.max(0,(ts-last)/1000));last=ts;const t=(ts-t0)/1000;
      if(t<RUMBLE){
        bus8.style.transform=`translate3d(${((Math.random()-.5)*1.2).toFixed(1)}px,${((Math.random()-.5)*2).toFixed(1)}px,0)`;
        if(Math.random()<.55)emit(1,.1);
      }else if(x<dist){
        const k=Math.min(1,(t-RUMBLE)/RUN),sp=3*k*k;
        x=dist*k*k*k;
        bus8.style.transform=`translate3d(${x.toFixed(1)}px,${((Math.random()-.5)*1.6*(1-k)).toFixed(1)}px,0)`;
        emit(1+Math.floor(sp*1.4),Math.min(1.4,sp*.5));
        /* once the bus has cleared the stage, the name appears */
        if(!shown&&x>stage.offsetWidth){shown=true;stage.classList.add("show")}
      }
      draw(dt);
      if(x>=dist&&!parts.length){raf=0;done=true;return}
      raf=requestAnimationFrame(frame);
    }
    function play(){if(raf||done)return;size();x=0;parts=[];t0=last=performance.now();raf=requestAnimationFrame(frame)}
    function reset(){cancelAnimationFrame(raf);raf=0;done=false;shown=false;x=0;parts=[];bus8.style.transform="";stage.classList.remove("show");ctx.clearRect(0,0,W,H)}
    new IntersectionObserver(es=>es.forEach(en=>{if(en.intersectionRatio>=.6)play();else if(en.intersectionRatio===0)reset()}),{threshold:[0,.6]}).observe(stage);
    addEventListener("resize",()=>{if(!raf)size()});
  }
}
})();