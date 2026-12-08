/* Help widget + mobile menu actions. Hiwalay na file, hindi ginagalaw ang main.js at effects.js. */
(()=>{
const $=(s,r=document)=>r.querySelector(s),$$=(s,r=document)=>[...r.querySelectorAll(s)];
const C=(typeof CONFIG!=="undefined"&&CONFIG)||{};
const msgr=(C.messenger||"").trim(),phone=(C.phone||"").trim();

/* Mobile menu: ilagay ang Messenger/Call links, isara ang menu kapag pinindot ang CTA */
$$("[data-messenger]").forEach(a=>{if(msgr){a.href="https://m.me/"+msgr;a.target="_blank";a.rel="noopener"}else a.hidden=true});
$$("[data-call]").forEach(a=>{if(phone)a.href="tel:"+phone;else a.hidden=true});
$$(".mfoot a").forEach(a=>a.addEventListener("click",()=>{
  document.body.classList.remove("menu");const b=$("#burger");if(b){b.setAttribute("aria-expanded","false");b.setAttribute("aria-label","Open menu")}
}));

/* +63 phone fields: 10 digits lang, auto-format na 935-8323-853. Ang buong numero (+63 935-8323-853) ang napupunta sa hidden "phone".
   Tinatanggap din ang paste na 0935..., 63935... o +63 935... */
$$(".ph").forEach(w=>{
  const i=$(".ph-in",w),h=$("input[type=hidden]",w);
  i.maxLength=14;i.inputMode="numeric";i.placeholder="935-8323-853";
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
    i.setCustomValidity(!d||/^9\d{9}$/.test(d)?"":"Enter a 10-digit mobile number, like 935-8323-853.");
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
const body=$(".chat-body",chat),chips=$(".chat-chips",chat),foot=$(".chat-foot",chat),fab=$(".chat-fab",chat);
const qs=document.createElement("div");qs.className="chat-qs open";
const qt=document.createElement("button");qt.type="button";qt.className="chat-qt";qt.setAttribute("aria-expanded","true");qt.innerHTML="<span>Common questions</span><i></i>";
chips.before(qs);qs.append(qt,chips);
qt.addEventListener("click",()=>{const o=qs.classList.toggle("open");qt.setAttribute("aria-expanded",o)});
const toggle=f=>{const on=typeof f==="boolean"?f:!chat.classList.contains("open");chat.classList.toggle("open",on);fab.setAttribute("aria-expanded",on);if(on)qt.focus()};
fab.addEventListener("click",()=>toggle());
$(".chat-x",chat).addEventListener("click",()=>toggle(false));
addEventListener("keydown",e=>{if(e.key==="Escape"&&chat.classList.contains("open"))toggle(false)});

const say=(t,me)=>{const d=document.createElement("div");d.className="cm "+(me?"mine":"bot");d.textContent=t;body.appendChild(d);return d};
const top=el=>{body.scrollTop=Math.max(0,el.offsetTop-12)};
const formFor=q=>/rent/i.test(q)?"rental":/left|lost/i.test(q)?"lost":/complaint|feedback/i.test(q)?"complaint":"";

say("What do you need help with?");
/* Ang mga tanong at sagot ay kinukuha mismo sa Questions section ng site mo, kaya iisa lang ang pagbabago-an. */
$$(".qa").forEach(qa=>{
  const q=$("button",qa).childNodes[0].textContent.trim(),a=$(".ans p",qa);if(!a)return;
  const b=document.createElement("button");b.type="button";b.textContent=q;
  b.addEventListener("click",()=>{
    const m=say(q,true),r=say(a.textContent.trim()),f=formFor(q);qs.classList.remove("open");qt.setAttribute("aria-expanded","false");top(m);
    if(f){const g=document.createElement("button");g.type="button";g.textContent="Open the form";
      g.addEventListener("click",()=>{toggle(false);const t=$('[data-open="'+f+'"]');t&&t.click()});r.appendChild(g)}
  });
  chips.appendChild(b);
});
if(!chips.children.length)qs.hidden=true;

/* "Hindi nasagot?" -> Messenger / tawag; kung wala pa sa config, dadalhin sa forms */
const add=(tag,cls,text,attrs)=>{const e=document.createElement(tag);e.className=cls;e.textContent=text;Object.assign(e,attrs||{});foot.appendChild(e);return e};
add("p","","Didn't find your answer?");
if(msgr)add("a","btn","Message us on Messenger",{href:"https://m.me/"+msgr,target:"_blank",rel:"noopener"});
else{const a=add("a","btn","Send us a message",{href:"#services"});a.addEventListener("click",e=>{e.preventDefault();toggle(false);const t=$('[data-open="complaint"]');t&&t.click()})}
if(phone)add("a","btn alt","Call us",{href:"tel:"+phone});
})();