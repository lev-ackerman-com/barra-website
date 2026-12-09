/* Data, dashboard, forms. Visual effects live in effects.js */
const $=(s,r=document)=>r.querySelector(s),$$=(s,r=document)=>[...r.querySelectorAll(s)];
{const em=$("#emailShow");(em.firstElementChild||em).textContent=CONFIG.email;em.href="mailto:"+CONFIG.email;
/* tap to call: use CONFIG.phone if set, otherwise the number shown (0900... becomes +63900...) */
const ph=$("#phoneShow");if(CONFIG.phone)(ph.firstElementChild||ph).textContent=CONFIG.phone;const raw=ph.textContent.replace(/[^\d+]/g,"");ph.href="tel:"+(raw[0]==="0"?"+63"+raw.slice(1):raw)}

/* ---------- Dashboard (sample data: replace or connect to a real source) ---------- */
const trips=[
  {bus:"8524",route:"Alabang TSC to PITX",time:"7:40 AM",p:62,status:"On time"},
  {bus:"8131",route:"PITX to Alabang TSC",time:"8:10 AM",p:38,status:"On time"},
  {bus:"8210",route:"Alabang TSC to PITX",time:"8:25 AM",p:21,status:"Delayed 10 min"},
  {bus:"8077",route:"PITX to Alabang TSC",time:"9:00 AM",p:8,status:"On time"}
];
function renderTrips(){
  $("#trips").innerHTML='<div class="row th"><span>Bus</span><span>Route and progress</span><span>Departs</span><span>Status</span></div>'+
  trips.map(t=>`<div class="row"><b>${t.bus}</b><div class="rt"><span>${t.route}</span><div class="track"><i style="--p:${t.p}%"></i></div></div><span>${t.time}</span><span class="pill ${t.status==="On time"?"":"late"}">${t.status}</span></div>`).join("");
}
renderTrips();
/* hero departure board: reads the same trips list as the dashboard, so one data source feeds both */
let dir="Alabang TSC to PITX";
function renderBoard(){
  const [from,to]=dir.split(" to ");
  $("#boardRoute").innerHTML=`${from} <i>→</i> ${to}`;
  $("#boardList").innerHTML=trips.filter(t=>t.route===dir).map((t,i)=>`<li${i?"":' class="next"'}><time>${t.time}</time><b>Bus ${t.bus}</b><span class="pill ${t.status==="On time"?"":"late"}">${t.status}</span></li>`).join("");
}
$$(".bd-switch button").forEach(b=>b.addEventListener("click",()=>{
  dir=b.dataset.dir;$$(".bd-switch button").forEach(x=>x.setAttribute("aria-pressed",x===b));renderBoard();
}));
renderBoard();
/* ticker band under the hero */
(()=>{const g="Alabang TSC ⇄ PITX  ✦  Bus rental  ✦  Lost and found  ✦  Complaints  ✦  Feedback  ✦  ";$("#tick").innerHTML=`<span>${g.repeat(4)}</span><span>${g.repeat(4)}</span>`})();
/* gentle live movement so the board feels alive */
setInterval(()=>{
  const bars=$$("#trips .track i");
  trips.forEach((t,i)=>{if(t.p<96&&t.status==="On time"||t.p<60){t.p=Math.min(96,t.p+1);bars[i]&&bars[i].style.setProperty("--p",t.p+"%")}});
},4000);
const clock=()=>{const el=$("#clock");if(el)el.textContent="Updated "+new Date().toLocaleTimeString([],{hour:"numeric",minute:"2-digit"})};
clock();setInterval(clock,30000);

/* count-up numbers */
const cio=new IntersectionObserver(es=>es.forEach(e=>{
  if(!e.isIntersecting)return;cio.unobserve(e.target);
  const n=+e.target.dataset.count,t0=performance.now(),D=1600;
  (function f(t){const k=Math.min(1,(t-t0)/D),v=1-Math.pow(1-k,4);e.target.textContent=Math.round(n*v);if(k<1)requestAnimationFrame(f)})(t0);
}),{threshold:.6});
$$("[data-count]").forEach(b=>cio.observe(b));

/* ---------- Toast ---------- */
let tt;function toast(text,err){const t=$("#toast");t.textContent=text;t.className="toast show"+(err?" err":"");clearTimeout(tt);tt=setTimeout(()=>t.classList.remove("show"),5200)}

/* ---------- Forms panel ---------- */
const panel=$("#panel");
function openTab(tab){
  const first=panel.hidden;panel.hidden=false;
  if(first){panel.style.animation="none";panel.offsetWidth;panel.style.animation=""}
  $$("[data-form]").forEach(f=>{const on=f.dataset.form===tab;if(on&&f.hidden){f.style.animation="none";f.offsetWidth;f.style.animation=""}f.hidden=!on});
  $$("[data-tab]").forEach(b=>b.classList.toggle("on",b.dataset.tab===tab));
  $("#msg").textContent="";
}
$$("[data-open]").forEach(b=>b.addEventListener("click",e=>{
  e.preventDefault();openTab(b.dataset.open);
  /* start at the top of the form (the tabs), just under the navbar, so no input is skipped */
  setTimeout(()=>{window.__stopSmooth&&window.__stopSmooth();let y=0,n=panel;while(n){y+=n.offsetTop;n=n.offsetParent}const nv=$("#nav");scrollTo({top:Math.max(0,y-(nv?nv.offsetHeight:70)-18),behavior:"smooth"})},60);
}));
$$("[data-tab]").forEach(b=>b.addEventListener("click",()=>openTab(b.dataset.tab)));

/* ---------- Bus QR: ?bus=8524 (one QR per bus) ---------- */
const q=new URLSearchParams(location.search),bus=q.get("bus");
if(bus){
  const n=$("#seatNote");n.hidden=false;n.textContent=`Bus ${bus}`;
  $$(".f-bus").forEach(i=>i.value=bus);
  addEventListener("load",()=>setTimeout(()=>$("#services").scrollIntoView({behavior:"smooth"}),1800));
}

/* ---------- Send to email (Web3Forms) ---------- */
$$("form[data-form]").forEach(f=>f.addEventListener("submit",async e=>{
  e.preventDefault();
  const btn=$("button[type=submit]",f),m=$("#msg");
  btn.disabled=true;btn.classList.add("busy");m.className="msg";m.textContent="";
  /* Plain JSON object so every field reaches the email. Empty optional fields are skipped.
     "name" and "email" keep their names: Web3Forms uses them as the sender, so Reply goes to the customer. */
  const LABELS={phone:"Phone",date:"Date",route:"Route",passengers:"Passengers",details:"Details",bus:"Bus number",when:"Date and time of incident",item:"Item",rating:"Rating (stars)",message:"Feedback",time:"Pick-up time",trip:"Trip type",category:"Category"};
  const data={access_key:CONFIG.web3formsKey,from_name:"Barra's Website"};
  new FormData(f).forEach((v,k)=>{
    v=String(v).trim();if(!v)return;
    if(k==="_subject"){data.subject=v;return}
    data[k==="name"||k==="email"?k:(LABELS[k]||k)]=v;
  });
  try{
    let saved=false;
    if(window.Barra&&Barra.active()){await Barra.saveRequest(f);saved=true}   /* naka-save na sa account (Firestore) */
    try{
      if(!CONFIG.web3formsKey)throw "access key is missing in config.js";
      const r=await fetch("https://api.web3forms.com/submit",{method:"POST",headers:{"Content-Type":"application/json",Accept:"application/json"},body:JSON.stringify(data)});
      const j=await r.json().catch(()=>({}));
      if(!r.ok||!j.success){console.error("Web3Forms:",r.status,j);throw j.message||("Error "+r.status)}
    }catch(mailErr){if(!saved)throw mailErr;console.warn("Email notice failed (request is saved):",mailErr)}
    f.reset();$$(".f-bus").forEach(i=>i.value=bus||"");
    m.className="msg ok";m.textContent="Sent. Our team will get back to you soon.";
    toast("Sent. Thank you! Our team will get back to you soon.");
  }catch(err){
    console.error("Send failed:",err);
    const why=typeof err==="string"?" ("+err+")":"";
    m.className="msg err";m.textContent="We could not send your message. Check your internet connection and try again."+why;
    toast("Could not send. Please try again.",true);
  }finally{btn.disabled=false;btn.classList.remove("busy")}
}));

/* ---------- Questions ---------- */
$$(".qa button").forEach(b=>b.addEventListener("click",()=>{
  const qa=b.parentElement,open=!qa.classList.contains("open");
  $$(".qa.open").forEach(o=>{o.classList.remove("open");$("button",o).setAttribute("aria-expanded","false")});
  if(open){qa.classList.add("open");b.setAttribute("aria-expanded","true")}
}));