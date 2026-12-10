/* Bus sa kaliwang gilid, laging nasa gitna ng screen habang nag-i-scroll.
   Lumalabas sa ilalim ng marquee (Alabang TSC), dumadaan sa "tunnel" (On the bus section), at pumapasok sa footer (PITX).
   Walang JS na gumagalaw sa bus: fixed siya sa gitna, at ang mga section na ang tumatakip. Kaya hindi nahuhuli sa scroll.
   Image: assets/images/top-view-bus.png (nakaharap sa kanan ang orihinal; iniikot dito pababa). */
(()=>{
if(!matchMedia("(min-width:1240px)").matches)return;   /* phone/tablet: walang kalsada, walang 1.4MB na bus image */
const FROM="Alabang TSC",TO="PITX";   /* pangalan ng terminal sa taas at sa baba */
const tick=document.querySelector(".tick"),foot=document.querySelector("footer.foot");
if(!tick||!foot)return;
const mk=(cls,html)=>{const e=document.createElement("div");e.className=cls;e.setAttribute("aria-hidden","true");e.innerHTML=html||"";document.body.append(e);return e};
const road=mk("rd",'<div class="rd-lane"></div>');
const t1=mk("rd-term t1","<b>"+FROM+"</b><small>Terminal</small>");
const t2=mk("rd-term t2","<b>"+TO+"</b><small>Terminal</small>");
const bus=mk("rd-bus",'<div class="rd-car"><img src="assets/images/top-view-bus.png" alt="" draggable="false"></div><div class="rd-smoke"><i></i><i></i><i></i></div>');
const img=bus.querySelector("img"),mq=matchMedia("(min-width:1240px)");
let mraf=0,gt=0;

function measure(){
  mraf=0;if(!mq.matches)return;
  const sy=scrollY,top=tick.getBoundingClientRect().bottom+sy,end=foot.getBoundingClientRect().top+sy;
  road.style.top=top+"px";road.style.height=Math.max(0,end-top)+"px";
  t1.style.top=top+"px";
  t2.style.top=(end-t2.offsetHeight)+"px";
}
const later=()=>{mraf||(mraf=requestAnimationFrame(measure))};
addEventListener("resize",later);addEventListener("load",later);
mq.addEventListener("change",later);
"ResizeObserver"in window&&new ResizeObserver(later).observe(document.body);
[600,2500,5000].forEach(t=>setTimeout(later,t));
img.addEventListener("load",()=>{if(img.naturalHeight)bus.style.setProperty("--ar",img.naturalWidth/img.naturalHeight)});
/* mas makapal ang usok habang gumagalaw (nag-i-scroll) */
addEventListener("scroll",()=>{bus.classList.add("rolling");clearTimeout(gt);gt=setTimeout(()=>bus.classList.remove("rolling"),200)},{passive:true});
later();
})();