/* Help widget + mobile menu actions. Hiwalay na file, hindi ginagalaw ang main.js at effects.js. */
(()=>{
const $=(s,r=document)=>r.querySelector(s),$$=(s,r=document)=>[...r.querySelectorAll(s)];
const C=(typeof CONFIG!=="undefined"&&CONFIG)||{};
const msgr=(C.messenger||"").trim(),phone=(C.phone||"").trim();

/* Mobile menu: ilagay ang Messenger/Call links, isara ang menu kapag pinindot ang CTA */
$$("[data-messenger]").forEach(a=>{if(msgr){a.href="https://m.me/"+msgr;a.target="_blank";a.rel="noopener"}else a.hidden=true});
$$("[data-call]").forEach(a=>{if(phone)a.href="tel:"+phone.replace(/[^\d+]/g,"");else a.hidden=true});
$$(".mfoot a").forEach(a=>a.addEventListener("click",()=>{
  document.body.classList.remove("menu");const b=$("#burger");if(b){b.setAttribute("aria-expanded","false");b.setAttribute("aria-label","Open menu")}
}));

/* +63 phone fields: 10 digits lang, auto-format na 963-0180-428. Ang buong numero (+63 963-0180-428) ang napupunta sa hidden "phone".
   Tinatanggap din ang paste na 0935..., 63935... o +63 935... */
$$(".ph").forEach(w=>{
  const i=$(".ph-in",w),h=$("input[type=hidden]",w);
  i.maxLength=14;i.inputMode="numeric";i.placeholder="9XX-XXXX-XXX";
  const digits=v=>{let d=v.replace(/\D/g,"");if(/^63/.test(d)&&d.length>=12)d=d.slice(2);return d.replace(/^0+/,"").slice(0,10)};
  const fmt=d=>d.length>7?d.slice(0,3)+"-"+d.slice(3,7)+"-"+d.slice(7):d.length>3?d.slice(0,3)+"-"+d.slice(3):d;
  const sync=()=>{
    const raw=i.value,pos=i.selectionStart,before=raw.slice(0,pos).replace(/\D/g,"").length;
    const d=digits(raw),f=fmt(d);
    if(f!==raw){
      i.value=f;
      if(document.activeElement===i){let n=0,c=0;while(c<f.length&&n<before){if(/\d/.test(f[c]))n++;c++}i.setSelectionRange(c,c)}
    }
    h.value=d?"+63 "+f:"";
    i.setCustomValidity(!d||/^9\d{9}$/.test(d)?"":"Enter a 10-digit mobile number, like 963-0180-428.");
  };
  i.addEventListener("input",sync);i.form&&i.form.addEventListener("reset",()=>setTimeout(sync));sync();
});

/* Email: kailangan may @ at tamang domain (hal. name@email.com). Ang native type=email ay tumatanggap pa ng "name@email" lang. */
$$("input[type=email]").forEach(e=>{
  const ok=v=>!v||/^[^\s@]+@([A-Za-z0-9-]+\.)+[A-Za-z]{2,}$/.test(v);
  const chk=()=>e.setCustomValidity(ok(e.value.trim())?"":"Enter a valid email, like name@email.com.");
  e.addEventListener("input",chk);
  e.addEventListener("blur",()=>{e.value=e.value.trim();chk()});
  e.form&&e.form.addEventListener("reset",()=>setTimeout(chk));chk();
});

/* Help widget */
const chat=$(".chat");if(!chat)return;
const panel=$(".chat-panel",chat),body=$(".chat-body",chat),chips=$(".chat-chips",chat),fab=$(".chat-fab",chat),head=$(".chat-head",chat),xb=$(".chat-x",chat);
const desktop=matchMedia("(min-width:900px)");

/* Common questions: sa DESKTOP nasa labas ng chat (kaliwa), sa MOBILE nasa loob at may 3-line button para show/hide */
const qs=document.createElement("div");qs.className="chat-qs";
const qh=document.createElement("div");qh.className="chat-qh";qh.textContent="Common questions";
qs.append(qh,chips);
const place=()=>{desktop.matches?chat.insertBefore(qs,panel):panel.append(qs)};
const MENU='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg>';
const mb=document.createElement("button");mb.type="button";mb.className="chat-menu";mb.setAttribute("aria-label","Common questions");mb.innerHTML=MENU;
const setList=o=>{qs.classList.toggle("open",o);mb.setAttribute("aria-expanded",o)};
mb.addEventListener("click",()=>setList(!qs.classList.contains("open")));
const sync=()=>{place();if(desktop.matches)qs.classList.remove("open");else if(!qs.dataset.seen){setList(true)}};
desktop.addEventListener?desktop.addEventListener("change",sync):desktop.addListener(sync);

const toggle=f=>{const on=typeof f==="boolean"?f:!chat.classList.contains("open");chat.classList.toggle("open",on);fab.setAttribute("aria-expanded",on);if(on)xb.focus({preventScroll:true})};
fab.addEventListener("click",()=>toggle());
xb.addEventListener("click",()=>toggle(false));
addEventListener("keydown",e=>{if(e.key==="Escape"&&chat.classList.contains("open"))toggle(false)});

const say=(t,me)=>{const d=document.createElement("div");d.className="cm "+(me?"mine":"bot");d.textContent=t;body.appendChild(d);return d};
const top=el=>{body.scrollTop=Math.max(0,el.offsetTop-12)};
const formFor=q=>/rent/i.test(q)?"rental":/left|lost/i.test(q)?"lost":/complaint/i.test(q)?"complaint":/feedback|\brate\b/i.test(q)?"feedback":"";

say("What do you need help with?");
/* Ang mga tanong at sagot ay kinukuha mismo sa Questions section ng site mo, kaya iisa lang ang pagbabago-an. */
$$(".qa").forEach(qa=>{
  const q=$("button",qa).childNodes[0].textContent.trim(),a=$(".ans p",qa);if(!a)return;
  const b=document.createElement("button");b.type="button";b.textContent=q;
  b.addEventListener("click",()=>{
    const m=say(q,true),r=say(a.textContent.trim()),f=formFor(q);
    qs.dataset.seen="1";if(!desktop.matches)setList(false);top(m);
    if(f){const g=document.createElement("button");g.type="button";g.textContent="Open the form";
      g.addEventListener("click",()=>{toggle(false);const t=$('[data-open="'+f+'"]');t&&t.click()});r.appendChild(g)}
  });
  chips.appendChild(b);
});
if(!chips.children.length){qs.hidden=true;mb.hidden=true}

/* Header: Messenger, Call, 3-line (mobile lang), X. Magkakatabi, pantay ang size at alignment */
const MSG='<svg viewBox="0 0 24 24" aria-hidden="true"><path fill-rule="evenodd" d="M12 2C6.36 2 2 6.13 2 11.7c0 2.91 1.2 5.42 3.15 7.16.16.14.26.35.27.57l.05 1.78c.02.57.6.94 1.12.71l1.98-.87c.17-.07.35-.09.53-.04.9.25 1.86.38 2.9.38 5.64 0 10-4.13 10-9.7S17.64 2 12 2zM6.32 14.42l2.94-4.67c.47-.74 1.47-.92 2.17-.4l2.34 1.75c.21.16.5.16.7 0l3.16-2.4c.42-.32.97.19.69.64l-2.94 4.67c-.47.74-1.47.92-2.17.4l-2.34-1.75a.6.6 0 0 0-.7 0l-3.16 2.4c-.42.32-.97-.19-.69-.64z"/></svg>';
const TEL='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6.6 10.8c1.4 2.8 3.8 5.1 6.6 6.6l2.2-2.2c.3-.3.7-.4 1-.2 1.1.4 2.3.6 3.6.6.6 0 1 .4 1 1V20c0 .6-.4 1-1 1C10.6 21 3 13.4 3 4c0-.6.4-1 1-1h3.5c.6 0 1 .4 1 1 0 1.3.2 2.5.6 3.6.1.3 0 .7-.2 1l-2.3 2.2z"/></svg>';
const tools=document.createElement("div");tools.className="chat-hb";head.append(tools);tools.append(xb);
const icon=(tag,label,svg,attrs)=>{const e=document.createElement(tag);e.className="chat-ic";e.setAttribute("aria-label",label);e.title=label;e.innerHTML=svg;Object.assign(e,attrs||{});tools.insertBefore(e,xb);return e};
if(msgr)icon("a","Message us on Messenger",MSG,{href:"https://m.me/"+msgr,target:"_blank",rel:"noopener"});
else{const a=icon("button","Send us a message",MSG);a.type="button";a.addEventListener("click",()=>{toggle(false);const t=$('[data-open="complaint"]');t&&t.click()})}
if(phone)icon("a","Call us",TEL,{href:"tel:"+phone.replace(/[^\d+]/g,"")});
tools.insertBefore(mb,tools.firstChild);
sync();
})();