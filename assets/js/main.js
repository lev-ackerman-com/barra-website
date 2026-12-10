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

/* ---------- Attachments (Complaint, Lost and found, Feedback) ----------
   Hanggang 3 file (JPG, PNG, WebP, PDF), 5 MB bawat isa, 6 MB lahat. Ang litrato ay pinapaliit muna sa phone/laptop (max 1600 px) para mabilis ang upload.
   Ang input[type=file] ay WALANG name, kaya hindi ito napapasama sa FormData ng ibang code. Ang mga file ay nasa memory lang hanggang ipadala. */
const Att=(()=>{
  const MAX=3,EACH=5*1048576,TOTAL=6*1048576,RAW=25*1048576;
  const files=new WeakMap(),pend=new WeakMap();
  const kb=n=>n>=1048576?(n/1048576).toFixed(1)+" MB":Math.max(1,Math.round(n/1024))+" KB";
  const okType=f=>/^(image\/(jpeg|png|webp)|application\/pdf)$/.test(f.type)||(!f.type&&/\.(jpe?g|png|webp|pdf)$/i.test(f.name));
  const isPdf=f=>f.type==="application/pdf"||(!f.type&&/\.pdf$/i.test(f.name));
  const loadImg=file=>new Promise((res,rej)=>{const u=URL.createObjectURL(file),i=new Image();i.onload=()=>{URL.revokeObjectURL(u);res(i)};i.onerror=()=>{URL.revokeObjectURL(u);rej(new Error("img"))};i.src=u});
  /* pinaliit na JPEG kung mas maliit talaga ang resulta, kung hindi ay ang orihinal pa rin */
  async function squeeze(file){
    if(!/^image\/(jpeg|png|webp)$/.test(file.type)||file.size<350*1024)return file;
    try{
      let src,w,h;
      try{src=await createImageBitmap(file,{imageOrientation:"from-image"});w=src.width;h=src.height}
      catch(_){src=await loadImg(file);w=src.naturalWidth;h=src.naturalHeight}
      const k=Math.min(1,1600/Math.max(w,h)),c=document.createElement("canvas");
      c.width=Math.max(1,Math.round(w*k));c.height=Math.max(1,Math.round(h*k));
      const g=c.getContext("2d");g.fillStyle="#fff";g.fillRect(0,0,c.width,c.height);g.drawImage(src,0,0,c.width,c.height);
      if(src.close)src.close();
      const blob=await new Promise(r=>c.toBlob(r,"image/jpeg",.82));
      c.width=c.height=0;
      if(blob&&blob.size<file.size*.9)return new File([blob],file.name.replace(/\.[^.]*$/,"")+".jpg",{type:"image/jpeg",lastModified:Date.now()});
    }catch(e){console.warn("squeeze",e)}
    return file;
  }
  function init(box){
    const f=box.closest("form"),inp=$(".upl-in",box),list=$(".upl-list",box),err=$(".upl-err",box),zone=$(".upl-zone",box),lab=$(".upl-txt b",box),idle=lab.textContent;
    if(!f)return;files.set(f,[]);
    const cur=()=>files.get(f),say=t=>{err.hidden=!t;err.textContent=t||""};
    function draw(){
      list.replaceChildren(...cur().map((file,i)=>{
        const li=document.createElement("li");li.className="upl-item";let th;
        if(/^image\//.test(file.type)){th=new Image();th.alt="";th.className="upl-th";const u=URL.createObjectURL(file);th.onload=th.onerror=()=>URL.revokeObjectURL(u);th.src=u}
        else{th=document.createElement("span");th.className="upl-th";th.textContent="PDF"}
        const nm=document.createElement("span"),b=document.createElement("b"),sm=document.createElement("small");
        nm.className="upl-nm";b.textContent=file.name;sm.textContent=kb(file.size);nm.append(b,sm);
        const x=document.createElement("button");x.type="button";x.className="upl-x";x.setAttribute("aria-label","Remove "+file.name);x.textContent="\u00d7";
        x.addEventListener("click",()=>{cur().splice(i,1);say("");draw()});
        li.append(th,nm,x);return li;
      }));
      const full=cur().length>=MAX;box.classList.toggle("maxed",full);inp.disabled=full;
    }
    async function run(picked){
      const notes=[];lab.textContent="Preparing your files\u2026";box.classList.add("busy");
      try{
        for(const file of picked){
          if(cur().length>=MAX){notes.push("You can attach up to "+MAX+" files.");break}
          if(!okType(file)){notes.push(file.name+": only JPG, PNG, WebP or PDF files can be attached.");continue}
          if(file.size>RAW||(isPdf(file)&&file.size>EACH)){notes.push(file.name+" is too large. The limit is 5 MB per file.");continue}
          const out=await squeeze(file);
          if(out.size>EACH){notes.push(file.name+" is too large. The limit is 5 MB per file.");continue}
          if(cur().some(x=>x.name===out.name&&x.size===out.size))continue;
          if(cur().reduce((a,x)=>a+x.size,0)+out.size>TOTAL){notes.push("All files together can be 6 MB at most.");continue}
          cur().push(out);
        }
      }finally{lab.textContent=idle;box.classList.remove("busy")}
      draw();say(notes.join(" "));
    }
    const add=picked=>{say("");const p=(pend.get(f)||Promise.resolve()).then(()=>run(picked)).catch(e=>console.warn("attach",e));pend.set(f,p);return p};
    inp.addEventListener("change",()=>{const l=[...inp.files];inp.value="";if(l.length)add(l)});
    ["dragenter","dragover"].forEach(ev=>zone.addEventListener(ev,e=>{e.preventDefault();if(!inp.disabled)box.classList.add("drag")}));
    ["dragleave","drop"].forEach(ev=>zone.addEventListener(ev,e=>{e.preventDefault();box.classList.remove("drag")}));
    zone.addEventListener("drop",e=>{const l=e.dataTransfer?[...e.dataTransfer.files]:[];if(l.length&&!inp.disabled)add(l)});
    f.addEventListener("reset",()=>{files.set(f,[]);say("");draw()});
  }
  $$("[data-upl]").forEach(init);
  return{get:f=>(files.get(f)||[]).slice(),ready:f=>pend.get(f)||Promise.resolve()};
})();
const UPERR={token:"Your login expired. Please log in again and try once more.",verify:"Please verify your Gmail first, then try again.",slow:"Too many tries. Please wait a minute and try again.",
  "files-count":"You can attach up to 3 files.","file-size":"One of the files is larger than 5 MB.","total-size":"All files together can be 6 MB at most.",size:"The files are too large. Please use smaller files.",
  "file-type":"Only JPG, PNG, WebP or PDF files can be attached.",fields:"Please fill in the required fields and try again."};
/* ipadala ang request + mga file sa Worker (email sa team, kasama ang mismong litrato/PDF) */
async function sendWithFiles(f,files){
  const raw={};new FormData(f).forEach((v,k)=>{v=String(v).trim();if(v&&k!=="_subject")raw[k]=v});
  const fd=new FormData();
  fd.append("idToken",await Barra.token());fd.append("type",f.dataset.form);fd.append("data",JSON.stringify(raw));
  files.forEach(x=>fd.append("files",x,x.name));
  const ac=new AbortController(),t=setTimeout(()=>ac.abort(),90000);let r,j={};
  try{r=await fetch("/api/send-request",{method:"POST",body:fd,signal:ac.signal});j=await r.json().catch(()=>({}))}
  catch(x){throw{ux:x&&x.name==="AbortError"?"The upload took too long. Please try again with smaller files.":"We could not reach the server. Check your internet connection and try again."}}
  finally{clearTimeout(t)}
  if(!r.ok||!j.ok)throw{ux:UPERR[j.error]||(r.status===413?UPERR.size:"We could not send your files. Please try again.")};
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
    await Att.ready(f);const files=Att.get(f);
    if(files.length){
      /* may attachment: Worker ang magpapadala ng email (kasama ang file), saka ise-save sa My requests. Kapag pumalya ang email, wala pang na-save kaya walang doble kapag nag-retry */
      if(!(window.Barra&&Barra.active()))throw{ux:"Please log in with your verified Gmail to attach files."};
      m.textContent="Sending your files\u2026";
      await sendWithFiles(f,files);
      try{await Barra.saveRequest(f,{attachments:files.map(x=>x.name).join(", ")})}catch(saveErr){console.warn("Email sent, but could not save to My requests:",saveErr)}
    }else{
    let saved=false;
    if(window.Barra&&Barra.active()){await Barra.saveRequest(f);saved=true}   /* naka-save na sa account (Firestore) */
    try{
      if(!CONFIG.web3formsKey)throw "access key is missing in config.js";
      const r=await fetch("https://api.web3forms.com/submit",{method:"POST",headers:{"Content-Type":"application/json",Accept:"application/json"},body:JSON.stringify(data)});
      const j=await r.json().catch(()=>({}));
      if(!r.ok||!j.success){console.error("Web3Forms:",r.status,j);throw j.message||("Error "+r.status)}
    }catch(mailErr){if(!saved)throw mailErr;console.warn("Email notice failed (request is saved):",mailErr)}
    }
    f.reset();$$(".f-bus").forEach(i=>i.value=bus||"");
    m.className="msg ok";m.textContent="Sent. Our team will get back to you soon.";
    toast("Sent. Thank you! Our team will get back to you soon.");
  }catch(err){
    console.error("Send failed:",err);
    const why=typeof err==="string"?" ("+err+")":"";
    m.className="msg err";m.textContent=err&&err.ux?err.ux:"We could not send your message. Check your internet connection and try again."+why;
    toast("Could not send. Please try again.",true);
  }finally{btn.disabled=false;btn.classList.remove("busy")}
}));

/* ---------- Questions ---------- */
$$(".qa button").forEach(b=>b.addEventListener("click",()=>{
  const qa=b.parentElement,open=!qa.classList.contains("open");
  $$(".qa.open").forEach(o=>{o.classList.remove("open");$("button",o).setAttribute("aria-expanded","false")});
  if(open){qa.classList.add("open");b.setAttribute("aria-expanded","true")}
}));