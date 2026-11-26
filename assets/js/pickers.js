/* Custom dropdown at date/time picker. Pinapalitan ang native select, date at datetime-local.
   Nananatili ang totoong input (nakatago) kaya gumagana pa rin ang FormData, required at reset ng main.js. */
(()=>{
const $=(s,r=document)=>r.querySelector(s),$$=(s,r=document)=>[...r.querySelectorAll(s)];
const MON=["January","February","March","April","May","June","July","August","September","October","November","December"];
const MS=MON.map(m=>m.slice(0,3)),pad=n=>String(n).padStart(2,"0");
const today=()=>{const d=new Date();return{y:d.getFullYear(),m:d.getMonth(),d:d.getDate()}};
const CHEV='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';
const CAL='<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="5" width="17" height="15.5" rx="3"/><path d="M8 3v4M16 3v4M3.5 10h17"/></svg>';

/* ---------- popover helper ---------- */
const backdrop=document.createElement("div");backdrop.className="pop-bd";document.body.append(backdrop);
let current=null;
function place(anchor,pop){
  if(innerWidth<=640){pop.classList.add("pop-sheet");pop.style.left=pop.style.top="";return}
  pop.classList.remove("pop-sheet");
  const r=anchor.getBoundingClientRect(),w=pop.offsetWidth,h=pop.offsetHeight;
  let top=r.bottom+6;if(top+h>innerHeight-8&&r.top-6-h>8)top=r.top-6-h;
  pop.style.left=Math.min(Math.max(8,r.left),Math.max(8,innerWidth-w-8))+"px";pop.style.top=top+"px";
}
function openPop(anchor,pop){
  closePop();document.body.append(pop);pop.hidden=false;place(anchor,pop);
  backdrop.classList.toggle("on",innerWidth<=640);
  const rp=()=>place(anchor,pop),out=e=>{if(!pop.contains(e.target)&&!anchor.contains(e.target))closePop()},key=e=>{if(e.key==="Escape"){closePop();anchor.focus()}};
  addEventListener("scroll",rp,true);addEventListener("resize",rp);addEventListener("keydown",key);
  const t=setTimeout(()=>document.addEventListener("pointerdown",out),0);
  anchor.setAttribute("aria-expanded","true");
  current={anchor,close(){clearTimeout(t);pop.hidden=true;pop.remove();backdrop.classList.remove("on");removeEventListener("scroll",rp,true);removeEventListener("resize",rp);removeEventListener("keydown",key);document.removeEventListener("pointerdown",out);anchor.setAttribute("aria-expanded","false");current=null}};
}
function closePop(){current&&current.close()}
backdrop.addEventListener("click",closePop);

/* ---------- dropdown ---------- */
$$("select").forEach(sel=>{
  const wrap=document.createElement("div");wrap.className="sel";sel.before(wrap);wrap.append(sel);
  sel.classList.add("native-hid");sel.tabIndex=-1;sel.setAttribute("aria-hidden","true");
  const btn=document.createElement("button");btn.type="button";btn.className="sel-btn";btn.setAttribute("aria-haspopup","listbox");btn.setAttribute("aria-expanded","false");
  btn.innerHTML="<span></span>"+CHEV;wrap.prepend(btn);
  const txt=$("span",btn),list=document.createElement("div");list.className="pop sel-list";list.setAttribute("role","listbox");list.hidden=true;
  [...sel.options].forEach((o,i)=>{const d=document.createElement("button");d.type="button";d.className="opt";d.setAttribute("role","option");d.dataset.i=i;d.textContent=o.textContent;list.append(d)});
  const sync=()=>{const o=sel.options[sel.selectedIndex];txt.textContent=o.textContent;btn.classList.toggle("empty",!o.value);$$(".opt",list).forEach((d,i)=>{d.classList.toggle("on",i===sel.selectedIndex);d.setAttribute("aria-selected",i===sel.selectedIndex)})};
  list.addEventListener("click",e=>{const d=e.target.closest(".opt");if(!d)return;sel.selectedIndex=+d.dataset.i;sel.dispatchEvent(new Event("change",{bubbles:true}));sync();closePop();btn.focus()});
  list.addEventListener("keydown",e=>{const it=$$(".opt",list),i=it.indexOf(document.activeElement);if(e.key==="ArrowDown"){e.preventDefault();it[Math.min(it.length-1,i+1)].focus()}if(e.key==="ArrowUp"){e.preventDefault();it[Math.max(0,i-1)].focus()}});
  btn.addEventListener("click",()=>{
    if(btn.getAttribute("aria-expanded")==="true"){closePop();return}
    list.style.minWidth=btn.offsetWidth+"px";openPop(btn,list);place(btn,list);
    ($(".opt.on",list)||$(".opt",list)).focus();
  });
  btn.addEventListener("keydown",e=>{if(e.key==="ArrowDown"||e.key==="ArrowUp"){e.preventDefault();btn.click()}});
  sel.form&&sel.form.addEventListener("reset",()=>setTimeout(sync));sync();
});

/* ---------- date / date-time ---------- */
const parse=v=>{const m=/^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/.exec(v||"");return m?{y:+m[1],m:+m[2]-1,d:+m[3],h:m[4]!=null?+m[4]:null,mi:+(m[5]||0)}:null};
const nowTime=()=>{const n=new Date(),h=n.getHours();return{h:h%12||12,mi:Math.floor(n.getMinutes()/5)*5,pm:h>=12}};
$$("input[type=date],input[type=datetime-local]").forEach(inp=>{
  const withTime=inp.type==="datetime-local",ph=withTime?"Select date and time":"Select date";
  const wrap=document.createElement("div");wrap.className="sel";inp.before(wrap);wrap.append(inp);
  inp.type="text";inp.classList.add("native-hid");inp.tabIndex=-1;inp.autocomplete="off";
  const btn=document.createElement("button");btn.type="button";btn.className="sel-btn dp-btn";btn.setAttribute("aria-haspopup","dialog");btn.setAttribute("aria-expanded","false");
  btn.innerHTML="<span></span>"+CAL;wrap.prepend(btn);const txt=$("span",btn);
  let sel=null,time=nowTime(),view=today();
  const load=()=>{const p=parse(inp.value);sel=p?{y:p.y,m:p.m,d:p.d}:null;if(p&&p.h!=null)time={h:p.h%12||12,mi:p.mi,pm:p.h>=12}};
  const show=()=>{
    if(!sel){txt.textContent=ph;btn.classList.add("empty");return}
    let t=`${MS[sel.m]} ${sel.d}, ${sel.y}`;if(withTime)t+=` · ${time.h}:${pad(time.mi)} ${time.pm?"PM":"AM"}`;
    txt.textContent=t;btn.classList.remove("empty");
  };
  const commit=()=>{
    if(!sel)inp.value="";else{let v=`${sel.y}-${pad(sel.m+1)}-${pad(sel.d)}`;if(withTime)v+=`T${pad(time.h%12+(time.pm?12:0))}:${pad(time.mi)}`;inp.value=v}
    inp.dispatchEvent(new Event("input",{bubbles:true}));inp.dispatchEvent(new Event("change",{bubbles:true}));show();
  };
  const pop=document.createElement("div");pop.className="pop dp-pop";pop.setAttribute("role","dialog");pop.setAttribute("aria-label",ph);pop.hidden=true;
  const arrow=d=>`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
  function render(){
    const first=new Date(view.y,view.m,1).getDay(),days=new Date(view.y,view.m+1,0).getDate(),t=today();
    let h=`<div class="dp-h"><button type="button" class="dp-n" data-a="prev" aria-label="Previous month">${arrow("m15 6-6 6 6 6")}</button><strong>${MON[view.m]} ${view.y}</strong><button type="button" class="dp-n" data-a="next" aria-label="Next month">${arrow("m9 6 6 6-6 6")}</button></div>`;
    h+=`<div class="dp-w">${["Su","Mo","Tu","We","Th","Fr","Sa"].map(d=>`<span>${d}</span>`).join("")}</div><div class="dp-g">`+"<i></i>".repeat(first);
    for(let d=1;d<=days;d++){const on=sel&&sel.y===view.y&&sel.m===view.m&&sel.d===d,td=t.y===view.y&&t.m===view.m&&t.d===d;h+=`<button type="button" class="dp-d${on?" on":""}${td?" td":""}" data-d="${d}" aria-pressed="${!!on}">${d}</button>`}
    h+="</div>";
    if(withTime){
      h+=`<div class="dp-t"><span class="dp-l">Time</span><div class="dp-c">`+Array.from({length:12},(_,i)=>i+1).map(n=>`<button type="button" class="${time.h===n?"on":""}" data-h="${n}">${n}</button>`).join("")+`</div><div class="dp-c">`+Array.from({length:12},(_,i)=>i*5).map(n=>`<button type="button" class="${time.mi===n?"on":""}" data-mi="${n}">${pad(n)}</button>`).join("")+`</div><div class="dp-ap"><button type="button" class="${time.pm?"":"on"}" data-p="am">AM</button><button type="button" class="${time.pm?"on":""}" data-p="pm">PM</button></div></div>`;
    }
    h+=`<div class="dp-f"><button type="button" data-a="clear">Clear</button><button type="button" data-a="today">Today</button>${withTime?'<button type="button" class="dp-ok" data-a="done">Done</button>':""}</div>`;
    pop.innerHTML=h;place(btn,pop);
  }
  const ensure=()=>{if(!sel){const t=today();sel={y:t.y,m:t.m,d:t.d};view={y:t.y,m:t.m}}};
  pop.addEventListener("click",e=>{
    const b=e.target.closest("button");if(!b)return;const D=b.dataset;
    if(D.a==="prev"||D.a==="next"){view.m+=D.a==="prev"?-1:1;if(view.m<0){view.m=11;view.y--}if(view.m>11){view.m=0;view.y++}render();return}
    if(D.d){sel={y:view.y,m:view.m,d:+D.d};commit();if(withTime)render();else{closePop();btn.focus()}return}
    if(D.h){ensure();time.h=+D.h;commit();render();return}
    if(D.mi){ensure();time.mi=+D.mi;commit();render();return}
    if(D.p){ensure();time.pm=D.p==="pm";commit();render();return}
    if(D.a==="clear"){sel=null;commit();render();return}
    if(D.a==="today"){const t=today();sel={...t};view={y:t.y,m:t.m};commit();if(withTime)render();else{closePop();btn.focus()}return}
    if(D.a==="done"){closePop();btn.focus()}
  });
  btn.addEventListener("click",()=>{
    if(btn.getAttribute("aria-expanded")==="true"){closePop();return}
    load();if(!sel&&!parse(inp.value))time=nowTime();const t=today();view=sel?{y:sel.y,m:sel.m}:{y:t.y,m:t.m};
    openPop(btn,pop);render();($(".dp-d.on",pop)||$(".dp-d.td",pop)||$(".dp-d",pop)).focus();
  });
  inp.form&&inp.form.addEventListener("reset",()=>setTimeout(()=>{load();show()}));
  load();show();
});
})();