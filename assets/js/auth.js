/* Accounts (Firebase Auth + Firestore, compat SDK).
   - Sign up / Log in / Google / Forgot password / Email verification
   - Gmail lang ang tinatanggap (sinusuri rin sa firestore.rules, hindi lang dito)
   - Services ay para sa naka-login at verified lang
   - My account: profile (edit) + My requests (read, cancel, delete, filter)
   Password reset / email verify links ay dito na rin binubuksan (hindi na sa firebaseapp.com page).
   Nav dropdown (My account, My requests, Change password, Log out).
   Sign up: First name + Last name + Username. Log in: Username O Gmail (usernames/{username} -> email lookup sa Firestore).
   Auth dialog v2: loading state sa button, shake pag may mali, success animation (check + confetti + bus), password strength bar, animated na close.
   Delete account: password + 6-digit code sa Gmail (Worker ang nagde-delete).
   Verify Gmail (Sign up) at Reset password: 6-digit code sa Gmail (sa server tine-tsek) O ang button na link sa parehong email.
   Hiwalay na file. Ang main.js ay tatawag lang sa window.Barra.saveRequest(form). */
(()=>{
const $=(s,r=document)=>r.querySelector(s),$$=(s,r=document)=>[...r.querySelectorAll(s)];
const cfg=typeof FIREBASE_CONFIG!=="undefined"?FIREBASE_CONFIG:{};
const configured=typeof firebase!=="undefined"&&!!cfg.apiKey&&!/PASTE/.test(cfg.apiKey);
let auth=null,db=null;
const S={state:"loading",user:null,profile:null,reqs:[],filter:"all",pending:"",unsub:null,signingUp:false,vAsked:false};
const FROM_LINK=!!new URLSearchParams(location.search).get("oobCode");   /* galing sa email link: huwag munang buksan ang verify window */
const root=document.documentElement,body=document.body;

const dlg=$("#authDlg"),authBtn=$("#authBtn"),gate=$("#svGate"),vbox=$("#svVerify"),app=$("#svApp"),acct=$("#account");
const fSignup=$("#fSignup"),fLogin=$("#fLogin"),fReset=$("#fReset"),fProfile=$("#fProfile");
if(!dlg||!fSignup)return;

/* Verify email: Worker (/api/send-verify) ang nagpapadala ng email na may 6-digit code + button na link (bumabalik sa mismong website) */
let vfClock=null;   /* timer ng code sa verify window (nilalagay sa ibaba) */
const sendVerify=async user=>{
  let r;try{r=await fetch("/api/send-verify",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({idToken:await user.getIdToken()})})}
  catch{throw {code:"auth/network-request-failed"}}
  let j={};try{j=await r.json()}catch{}
  if(!r.ok||!j.ok)throw {code:"custom/send-failed",error:j&&j.error};
  if(!j.verified&&vfClock)vfClock.arm(j.expiresIn||600);
  return j;
};
/* Sariling reset email: Worker (/api/send-reset) ang gumagawa ng code + link at nagpapadala sa SMTP mo */
const sendReset=async email=>{
  let r;try{r=await fetch("/api/send-reset",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({email})})}
  catch{throw {code:"auth/network-request-failed"}}
  if(r.status===404)throw {code:"custom/not-registered"};
  let j={};try{j=await r.json()}catch{}
  if(!r.ok||!j.ok)throw {code:"custom/send-failed",error:j&&j.error};
  return j;
};
/* ---------- small helpers ---------- */
let tt;
const toast=(t,err)=>{const e=$("#toast");if(!e)return;e.textContent=t;e.className="toast show"+(err?" err":"");clearTimeout(tt);tt=setTimeout(()=>e.classList.remove("show"),5200)};
const go=el=>{if(!el)return;if(body.classList.contains("page-account")&&!acct.contains(el))showAccount(false);window.__stopSmooth&&window.__stopSmooth();const nv=$("#nav");scrollTo({top:el.getBoundingClientRect().top+scrollY-(nv?nv.offsetHeight:70)-18,behavior:"smooth"})};
const reduceMotion=matchMedia("(prefers-reduced-motion: reduce)").matches;
const wait=ms=>new Promise(r=>setTimeout(r,ms));
/* busy: nagiging "loading" ang button (spinner + bagong text), dim ang form, may gumagalaw na bar sa taas ng dialog */
const busy=(b,on)=>{
  if(!b)return;
  b.disabled=on;b.classList.toggle("busy",on);
  const f=b.closest&&b.closest("#authDlg form"),box=$(".ad-in",dlg);
  if(f){f.classList.toggle("loading",on);f.setAttribute("aria-busy",on)}
  if(box&&(f||b.classList.contains("gbtn")))box.classList.toggle("loading",on);
  clearTimeout(b._bt);
  if(b.dataset.busy){
    if(on){
      if(b._o==null)b._o=b.innerHTML;
      b.innerHTML='<span class="sp"></span><span class="bt"></span>';$(".bt",b).textContent=b.dataset.busy;
      if(b.dataset.busy2)b._bt=setTimeout(()=>{const t=$(".bt",b);if(t){t.style.animation="none";void t.offsetWidth;t.style.animation="";t.textContent=b.dataset.busy2}},1300);
    }else if(b._o!=null){b.innerHTML=b._o;b._o=null}
  }
};
/* shake ang form pag may mali */
const shake=f=>{if(!f||reduceMotion)return;f.classList.remove("shake");void f.offsetWidth;f.classList.add("shake");clearTimeout(f._sk);f._sk=setTimeout(()=>f.classList.remove("shake"),700)};   /* tanggalin ang class pagkatapos, para hindi mag-shake ulit pag binalikan ang form */
/* Gawing Capital ang unang letra ng bawat salita sa pangalan ("juan dela cruz" -> "Juan Dela Cruz"). Hindi binababa ang ibang letra, kaya OK ang "McDonald". */
const cap=n=>(n||"").replace(/(^|[\s'.-])(\p{L})/gu,(m,p,l)=>p+l.toUpperCase());
const first=n=>(n||"").trim().split(/\s+/)[0]||"";
const el=(tag,cls,text)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(text!=null)e.textContent=text;return e};

/* pangalan: awtomatikong capital ang unang letra paglipat sa susunod na field */
$$('input[name="firstName"],input[name="lastName"],form[data-form] input[name="name"]').forEach(i=>{i.setAttribute("autocapitalize","words");i.addEventListener("blur",()=>{if(i.value)i.value=cap(i.value)})});

/* ---------- validation ---------- */
const GMAIL=/^[a-z0-9]([a-z0-9]|\.(?!\.)){4,28}[a-z0-9]@gmail\.com$/i;   /* 6-30 characters bago ang @gmail.com, walang "+" */
const NAME=/^\p{L}[\p{L} .'-]{1,59}$/u;
const PART=/^\p{L}[\p{L} .'-]{0,27}$/u;   /* First name / Last name (1 hanggang 28 characters) */
const USER=/^[a-z0-9][a-z0-9_.]{2,19}$/;   /* username: 3-20, lowercase, letters/numbers/_/. */
const MSG_USER="Username must be 3 to 20 characters: letters, numbers, dot or underscore.";
const MSG_BAD="Incorrect username, email or password.";
const splitName=n=>{const p=(n||"").trim().split(/\s+/).filter(Boolean);return p.length>1?{f:p.slice(0,-1).join(" "),l:p[p.length-1]}:{f:p[0]||"",l:""}};
const PW={len:p=>p.length>=8&&p.length<=64,up:p=>/[A-Z]/.test(p),low:p=>/[a-z]/.test(p),num:p=>/\d/.test(p)};
const pwOk=p=>Object.values(PW).every(f=>f(p));
const MSG_GMAIL="Please use your Gmail address, other email providers are not accepted.";

const fe=(f,name,msg)=>{const s=$('.fe[data-for="'+name+'"]',f),i=$('[name="'+name+'"]',f);if(s){s.textContent=msg||"";s.className="fe"}if(i)i.setAttribute("aria-invalid",msg?"true":"false");return !msg};
const fm=(f,msg,ok)=>{const m=$(".af-msg",f);if(!m)return;m.textContent=msg||"";m.className="af-msg"+(msg?(ok?" ok":" err"):"");if(msg){m.scrollIntoView({block:"nearest",behavior:reduceMotion?"auto":"smooth"});if(!ok)shake(f)}};
const clearForm=f=>{clearTimeout(f._sk);f.classList.remove("shake");$$(".fe",f).forEach(s=>{s.textContent="";s.className="fe"});$$("[aria-invalid]",f).forEach(i=>i.removeAttribute("aria-invalid"));fm(f,"")};
const focusFirstBad=f=>{const i=$('[aria-invalid="true"]',f);if(i){i.focus();shake(f)}};

const errText=e=>{
  const c=(e&&e.code)||"";
  return ({
    "auth/email-already-in-use":"This Gmail is already registered. Please log in instead.",
    "auth/invalid-email":MSG_GMAIL,
    "auth/weak-password":"That password is too weak. Use at least 8 characters with upper and lower case letters and a number.",
    "auth/invalid-credential":MSG_BAD,
    "auth/wrong-password":MSG_BAD,
    "auth/user-not-found":MSG_BAD,
    "auth/invalid-login-credentials":MSG_BAD,
    "auth/user-disabled":"This account has been disabled. Please contact us.",
    "auth/too-many-requests":"Too many attempts. Please wait a few minutes and try again.",
    "auth/network-request-failed":"No internet connection. Please check it and try again.",
    "auth/operation-not-allowed":"This way of logging in is not available right now. Please try another way.",
    "auth/unauthorized-domain":"We cannot log you in from this web address. Please open our official website and try again.",
    "auth/expired-action-code":"This link has expired. Please ask for a new one.",
    "auth/invalid-action-code":"This link is invalid or was already used. Please ask for a new one.",
    "auth/requires-recent-login":"For your safety, please log in again and then retry.",
    "auth/popup-closed-by-user":"The Google window was closed. Please try again.",
    "auth/cancelled-popup-request":"The Google window was closed. Please try again.",
    "auth/provider-already-linked":"This account already has a password. Use Change password instead.",
    "auth/credential-already-in-use":"That Gmail is already linked to another account.",
    "auth/popup-blocked":"Your browser blocked the Google window. Allow pop-ups and try again.",
    "custom/not-registered":"This Gmail is not registered yet. Please sign up first.",
    "custom/send-failed":"We could not send the email right now. Please try again in a moment.",
    "permission-denied":"We could not save that. Please log in again and try once more."
  })[c]||(c&&console.warn("auth error:",c),"Oops, something went wrong on our side. Please try again in a moment.");
};
const needReady=f=>{
  if(configured)return true;
  console.warn("Firebase is not configured (assets/js/firebase-config.js).");const t="Log in and sign up are not available right now. Please refresh the page or try again in a little while.";
  f?fm(f,t):toast(t,true);return false;
};

/* ---------- dialog ---------- */
const fNewPw=$("#fNewPw"),fChange=$("#fChange"),fDelete=$("#fDelete"),fSetPw=$("#fSetPw");
const views={signup:fSignup,login:fLogin,reset:fReset,done:$("#adDone"),newpw:fNewPw,bad:$("#npBad"),change:fChange,delete:fDelete,setpw:fSetPw};
const tabsBar=$(".ad-tabs",dlg),note=$("#adNote"),sub=$("#adSub"),okEl=$("#adOk"),adIn=$(".ad-in",dlg),adPane=$("#adPane");
const SUB={signup:"It only takes a minute. Free for every passenger.",login:"Log in to follow your requests and send new ones.",done:""};
let curTab=null;
function show(tab){
  if(!dlg.open||reduceMotion||!curTab||curTab===tab||!adIn){curTab=tab;_show(tab);return}
  curTab=tab;adIn.classList.add("swap");clearTimeout(adIn._sw);
  adIn._sw=setTimeout(()=>{_show(tab);void adIn.offsetWidth;adIn.classList.remove("swap");
    if(matchMedia("(hover:hover)").matches){const i=$("input:not([type=hidden]):not([type=checkbox])",views[tab]);i&&i.focus({preventScroll:true})}},210);
}
function _show(tab){
  if(tab==="reset")rsReset();   /* laging nagsisimula sa step 1 (Gmail) */
  Object.entries(views).forEach(([k,v])=>v.hidden=k!==tab);
  tabsBar.hidden=!(tab==="signup"||tab==="login");
  dlg.dataset.v={signup:"signup",done:"verify",login:"login",reset:"login",newpw:"login",bad:"login"}[tab]||"plain";
  $$("[data-adtab]",dlg).forEach(b=>{const on=b.dataset.adtab===tab;b.classList.toggle("on",on);b.setAttribute("aria-selected",on)});
  $("#adTitle").textContent={signup:"Create your account",login:"Welcome back",reset:"Reset your password",done:"Check your Gmail",newpw:"Choose a new password",bad:"Link problem",change:"Change password",delete:"Delete account",setpw:"Set a password"}[tab];
  const g=$(".ad-g",dlg);if(g)g.hidden=!(tab==="signup"||tab==="login");
  if(sub){sub.textContent=SUB[tab]||"";sub.hidden=!SUB[tab]}
  if(adPane)adPane.scrollTop=0;
}
/* isara na may animation */
function shut(){
  if(!dlg.open)return;
  if(reduceMotion){dlg.close();return}
  dlg.classList.add("out");
  setTimeout(()=>{dlg.classList.remove("out");dlg.close()},230);
}
/* success splash: lumalaki mula sa button, may check, confetti at bus */
const CF=["#f2b705","#ffffff","#e0472b","#ffd86b","#ffb4a2"];
function burst(){
  const box=$("#okCf");if(!box||reduceMotion)return;
  box.replaceChildren(...Array.from({length:34},(_,k)=>{
    const p=document.createElement("i"),a=Math.random()*Math.PI*2,d=90+Math.random()*190;
    p.style.cssText="--dx:"+Math.round(Math.cos(a)*d)+"px;--dy:"+Math.round(Math.sin(a)*d*.8-30+Math.random()*90)+"px;--r:"+Math.round(Math.random()*720-360)+"deg;--c:"+CF[k%CF.length]+";--w:"+(5+Math.round(Math.random()*5))+"px;--h:"+(8+Math.round(Math.random()*8))+"px;--t:"+(1.1+Math.random()*.7).toFixed(2)+"s;--dl:"+(1.05+Math.random()*.25).toFixed(2)+"s";
    return p;
  }));
}
// no success animation: just a short pause, then the caller closes the dialog
async function celebrate(){await wait(150)}
const hideOk=()=>{okEl.classList.remove("on");dlg.classList.remove("celebrating")};
function openAuth(tab,msg){
  [fSignup,fLogin,fReset,fNewPw,fChange,fDelete,fSetPw].forEach(clearForm);
  note.hidden=!msg;note.textContent=msg||"";
  okEl.style.transition="none";hideOk();void okEl.offsetWidth;okEl.style.transition="";dlg.classList.remove("out");
  show(tab||"signup");
  if(!dlg.open){dlg.showModal?dlg.showModal():dlg.setAttribute("open","");body.classList.add("lock")}
  setTimeout(()=>{const i=$("input:not([type=hidden]):not([type=checkbox])",views[tab||"signup"]);i&&i.focus({preventScroll:true})},60);
}
dlg.addEventListener("close",()=>{curTab=null;body.classList.remove("lock")});
dlg.addEventListener("click",e=>{if(e.target===dlg)shut()});
$(".ad-x",dlg).addEventListener("click",shut);
$$("[data-adtab]",dlg).forEach(b=>b.addEventListener("click",()=>{[fSignup,fLogin].forEach(clearForm);show(b.dataset.adtab)}));
$$("[data-adgo]",dlg).forEach(b=>b.addEventListener("click",()=>{clearForm(fLogin);clearForm(fReset);show(b.dataset.adgo)}));
$$("[data-auth]").forEach(b=>b.addEventListener("click",e=>{e.preventDefault();openAuth(b.dataset.auth==="login"?"login":"signup")}));

/* show / hide password */
$$(".eye",dlg).forEach(b=>b.addEventListener("click",()=>{const i=$("input",b.parentElement),on=i.type==="password";i.type=on?"text":"password";b.classList.toggle("on",on);b.setAttribute("aria-label",on?"Hide password":"Show password");i.focus({preventScroll:true})}));

/* live password checklist */
const liveRules=f=>{
  const i=$('[name="password"]',f),ul=$(".pw-rules",f),
  r=()=>{let n=0;$$(".pw-rules li",f).forEach(li=>{const ok=PW[li.dataset.r](i.value);if(ok)n++;li.classList.toggle("ok",ok)});if(ul){ul.dataset.lv=i.value?n:0;ul.style.setProperty("--s",i.value?n/4:0)}};
  i.addEventListener("input",r);return r};
/* check ang icon ng Confirm password pag magkapareho */
[fSignup,fNewPw,fChange,fSetPw].forEach(f=>{const p=$('[name="password"]',f),c=$('[name="confirm"]',f);if(!p||!c)return;const m=()=>c.parentElement.classList.toggle("match",!!c.value&&c.value===p.value);p.addEventListener("input",m);c.addEventListener("input",m)});
const pwLive=liveRules(fSignup),npLive=liveRules(fNewPw),cpLive=liveRules(fChange),spLive=liveRules(fSetPw);
[fSignup,fLogin,fReset,fNewPw,fChange,fDelete,fSetPw,fProfile].forEach(f=>f&&$$("input",f).forEach(i=>i.addEventListener("input",()=>{if(i.name)fe(f,i.name,"")})));

/* ---------- Live check habang nagta-type sa Sign up: username at Gmail ---------- */
const liveCheck=(name,test)=>{
  const i=$('[name="'+name+'"]',fSignup),s=$('.fe[data-for="'+name+'"]',fSignup);if(!i||!s)return;
  let t,n=0;
  const say=(msg,kind)=>{s.textContent=msg||"";s.className="fe"+(kind?" "+kind:"");i.setAttribute("aria-invalid",kind==="bad"?"true":"false")};
  i.addEventListener("input",()=>{
    clearTimeout(t);const my=++n;say("");
    t=setTimeout(async()=>{
      const v=i.value.trim().toLowerCase();if(!v||!configured)return;
      let r=null;
      try{r=await test(v,()=>my===n&&say("Checking…","chk"))}catch(x){console.warn("live check",name,x)}
      if(my!==n)return;
      say(r&&r.msg,r&&r.kind);
    },550);
  });
};
liveCheck("username",async(v,busyMsg)=>{
  if(v.length<3)return null;
  if(!USER.test(v)||/\.\./.test(v))return {kind:"bad",msg:MSG_USER};
  busyMsg();
  const snap=await db.collection("usernames").doc(v).get();
  return snap.exists?{kind:"bad",msg:"That username is already taken. Please try another."}:{kind:"ok",msg:"\u2713 This username is available."};
});
liveCheck("email",async(v,busyMsg)=>{
  if(!GMAIL.test(v)){
    const at=v.indexOf("@");
    if(at<0)return null;                                    /* hindi pa tapos mag-type */
    const dom=v.slice(at+1);
    if(!"gmail.com".startsWith(dom)||v.split("@").length>2)return {kind:"bad",msg:MSG_GMAIL};
    return dom==="gmail.com"?{kind:"bad",msg:MSG_GMAIL}:null;
  }
  busyMsg();
  const r=await fetch("/api/check-email",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({email:v})});
  if(!r.ok)return null;                                     /* kung hindi masuri, wala munang sasabihin (susuriin pa rin pag Create account) */
  const j=await r.json();
  return j.taken?{kind:"bad",msg:"This Gmail is already registered. Please log in instead."}:{kind:"ok",msg:"\u2713 This Gmail is available."};
});

/* ripple sa mga button ng dialog */
dlg.addEventListener("pointerdown",e=>{
  const b=e.target.closest(".btn");if(!b||b.disabled||reduceMotion)return;
  const r=b.getBoundingClientRect(),d=Math.max(r.width,r.height)*1.6,s=document.createElement("span");
  s.className="rp";s.style.cssText="width:"+d+"px;height:"+d+"px;left:"+(e.clientX-r.left-d/2)+"px;top:"+(e.clientY-r.top-d/2)+"px";
  b.append(s);setTimeout(()=>s.remove(),700);
});

/* ---------- Sign up ---------- */
fSignup.addEventListener("submit",async e=>{
  e.preventDefault();const f=fSignup,btn=$("button[type=submit]",f);clearForm(f);
  const fn=cap(f.elements.firstName.value.trim().replace(/\s+/g," ")),ln=cap(f.elements.lastName.value.trim().replace(/\s+/g," ")),username=f.elements.username.value.trim().toLowerCase(),name=(fn+" "+ln).trim(),email=f.elements.email.value.trim().toLowerCase(),pass=f.elements.password.value,conf=f.elements.confirm.value,phoneIn=$(".ph-in",f),phone=f.elements.phone.value;
  let ok=true;
  if(!fn)ok=fe(f,"firstName","Please enter your first name.")&&ok;
  else if(!PART.test(fn))ok=fe(f,"firstName","Use letters only.")&&ok;
  if(!ln)ok=fe(f,"lastName","Please enter your last name.")&&ok;
  else if(!PART.test(ln))ok=fe(f,"lastName","Use letters only.")&&ok;
  if(!username)ok=fe(f,"username","Please choose a username.")&&ok;
  else if(!USER.test(username)||/\.\./.test(username))ok=fe(f,"username",MSG_USER)&&ok;
  if(!email)ok=fe(f,"email","Please enter your Gmail.")&&ok;
  else if(!GMAIL.test(email))ok=fe(f,"email",MSG_GMAIL)&&ok;
  if(phoneIn&&!phoneIn.checkValidity())ok=fe(f,"phone",phoneIn.validationMessage)&&ok;
  if(!pass)ok=fe(f,"password","Please create a password.")&&ok;
  else if(!pwOk(pass))ok=fe(f,"password","Password needs 8+ characters, an uppercase and a lowercase letter, and a number.")&&ok;
  if(!conf)ok=fe(f,"confirm","Please retype your password.")&&ok;
  else if(conf!==pass)ok=fe(f,"confirm","Passwords do not match.")&&ok;
  if(!f.elements.agree.checked)ok=fe(f,"agree","Please agree to continue.")&&ok;
  if(!ok){focusFirstBad(f);return}
  if(!needReady(f))return;
  busy(btn,true);S.signingUp=true;
  try{
    /* 1) libre ba ang username? (public get lang sa usernames/{username}) */
    try{if((await db.collection("usernames").doc(username).get()).exists){fe(f,"username","That username is already taken. Please try another.");focusFirstBad(f);return}}
    catch(x){console.warn("username",x);fm(f,"We could not check that username right now. Please try again in a moment.");return}
    /* 2) gawa ng account */
    const cred=await auth.createUserWithEmailAndPassword(email,pass);
    await cred.user.updateProfile({displayName:name}).catch(()=>{});
    /* 3) profile + username sa isang batch (sabay o wala) */
    try{
      const b=db.batch();
      b.set(db.collection("users").doc(cred.user.uid),{name:name.slice(0,60),firstName:fn,lastName:ln,username,email,phone:phone||"",role:"user",createdAt:TS()});
      b.set(db.collection("usernames").doc(username),{uid:cred.user.uid,email,createdAt:TS()});
      await b.commit();
    }catch(x){
      console.warn("profile",x);
      await cred.user.delete().catch(()=>{});   /* huwag iwan ang account na walang profile/username */
      S.signingUp=false;await onUser(auth.currentUser);
      if(x&&x.code==="permission-denied")fe(f,"username","That username is already taken. Please try another.");else fm(f,errText(x));
      focusFirstBad(f);return;
    }
    let sent=true;try{await sendVerify(cred.user)}catch(x){sent=false;console.warn("verify",x)}
    S.signingUp=false;await onUser(auth.currentUser);
    $("#adMail").textContent=email;
    fm($("#adDone"),sent?"":"We could not send the email just now. Press Resend email.");
    busy(btn,false);
    await celebrate("Account created!","Sending a verification code to your Gmail…",btn,1700);
    f.reset();pwLive();$$(".pw.match",f).forEach(p=>p.classList.remove("match"));show("done");setTimeout(hideOk,150);
  }catch(x){
    S.signingUp=false;
    if(x&&x.code==="auth/email-already-in-use")fe(f,"email",errText(x));else fm(f,errText(x));
    focusFirstBad(f);
  }finally{S.signingUp=false;busy(btn,false)}
});

/* ---------- Log in ---------- */
fLogin.addEventListener("submit",async e=>{
  e.preventDefault();const f=fLogin,btn=$("button[type=submit]",f);clearForm(f);
  const id=f.elements.login.value.trim().toLowerCase().replace(/^@/,""),pass=f.elements.password.value,isMail=id.includes("@");let ok=true;
  if(!id)ok=fe(f,"login","Please enter your username or Gmail.")&&ok;
  else if(isMail&&!GMAIL.test(id))ok=fe(f,"login",MSG_GMAIL)&&ok;
  else if(!isMail&&!USER.test(id))ok=fe(f,"login","Enter your username, or your Gmail like name@gmail.com.")&&ok;
  if(!pass)ok=fe(f,"password","Please enter your password.")&&ok;
  if(!ok){focusFirstBad(f);return}
  if(!needReady(f))return;
  busy(btn,true);
  try{
    let email=id;
    if(!isMail){   /* username -> email */
      let snap;
      try{snap=await db.collection("usernames").doc(id).get()}
      catch(x){console.warn("username",x);fm(f,"We could not look up that username right now. Please log in with your Gmail instead.");return}
      if(!snap.exists){fm(f,MSG_BAD);return}
      email=String(snap.data().email||"").toLowerCase();
    }
    const cred=await auth.signInWithEmailAndPassword(email,pass);
    const nm=first((cred&&cred.user&&cred.user.displayName)||"");
    busy(btn,false);
    await celebrate(nm?"Welcome back, "+nm+"!":"Welcome back!","Taking you to your account…",btn,1500);
    f.reset();
    if(S.state==="unverified"){openVerify(true);setTimeout(hideOk,150)}else{shut();setTimeout(hideOk,400)}
  }catch(x){fm(f,errText(x))}
  finally{busy(btn,false)}
});

/* ---------- Google ---------- */
$$(".gbtn",dlg).forEach(b=>b.addEventListener("click",async()=>{
  const f=!fSignup.hidden?fSignup:fLogin;if(!needReady(f))return;
  busy(b,true);
  try{
    const cred=await auth.signInWithPopup(new firebase.auth.GoogleAuthProvider());
    const nm=first((cred&&cred.user&&cred.user.displayName)||"");
    busy(b,false);
    await celebrate(nm?"Welcome, "+nm+"!":"Welcome!","Signed in with Google.",b,1500);
    if(S.state==="unverified"){openVerify(true);setTimeout(hideOk,150)}else{shut();setTimeout(hideOk,400)}
  }
  catch(x){if(!/popup-closed|cancelled-popup/.test((x&&x.code)||""))fm(f,errText(x))}
  finally{busy(b,false)}
}));

/* ---------- Forgot password: step 1 = Gmail, step 2 = 6-digit code (o pindutin ang button sa email) ---------- */
const R={step:1,email:"",via:false};
const maskMail=m=>{const [u,d]=String(m).split("@");return (u.slice(0,2)||"")+"***@"+(d||"gmail.com")};   /* ana.test@gmail.com -> an***@gmail.com (kapag username ang ginamit) */
const rsSteps=[$("#rsStep1"),$("#rsStep2")],rsCode=$("#rsCode"),rsResend=$("#rsResend");
const rsClock=otpClock($("#rsTimer"),rsResend,"Resend code");
function rsStep(n){R.step=n;fReset.dataset.step=n;rsSteps[0].hidden=n!==1;rsSteps[1].hidden=n!==2;if(n===1)rsClock.stop()}
function rsReset(){R.email="";R.via=false;rsCode.value="";rsStep(1)}
function rsArm(j,email,via){
  R.email=email;R.via=!!via;$("#rsMail").textContent=via?maskMail(email):email;rsCode.value="";
  rsStep(2);rsClock.arm(j.expiresIn||600,j.resendIn||60);
  setTimeout(()=>{if(R.step===2&&dlg.open)rsCode.focus({preventScroll:true})},120);
}
async function rsSend(f,btn,resend){
  clearForm(f);
  let email=resend?R.email:f.elements.email.value.trim().toLowerCase().replace(/^@/,""),via=resend?R.via:false;
  if(!resend){
    if(!email){fe(f,"email","Please enter your Gmail or username.");focusFirstBad(f);return}
    if(email.includes("@")){if(!GMAIL.test(email)){fe(f,"email",MSG_GMAIL);focusFirstBad(f);return}}
    else if(!USER.test(email)||/\.\./.test(email)){fe(f,"email","Enter your username, or your Gmail like name@gmail.com.");focusFirstBad(f);return}
    else via=true;   /* username: hahanapin muna ang Gmail niya */
  }
  if(!needReady(f))return;
  busy(btn,true);
  try{
    if(via&&!resend){
      let snap;
      try{snap=await db.collection("usernames").doc(email).get()}
      catch(x){console.warn("username",x);fm(f,"We could not look up that username right now. Please use your Gmail instead.");return}
      if(!snap.exists){fe(f,"email","This username is not registered yet. Please sign up first.");focusFirstBad(f);return}
      email=String(snap.data().email||"").toLowerCase();
      if(!GMAIL.test(email)){fm(f,errText({}));return}
    }
    const j=await sendReset(email);
    rsArm(j,email,via);
    if(resend)fm(f,"We sent a new code to "+(via?maskMail(email):email)+".",true);
    else if(j.already)fm(f,"We already sent a code a moment ago. Enter it below, or wait to resend.",true);
  }catch(x){
    const c=(x&&x.code)||"";
    if(c==="custom/not-registered"){rsStep(1);fe(f,"email","This Gmail is not registered yet. Please sign up first.");focusFirstBad(f)}
    else if(x&&x.error==="locked")fm(f,"Too many wrong codes. For your safety, please try again in a few minutes.");
    else if(x&&x.error==="slow")fm(f,"Too many attempts. Please wait a few minutes and try again.");
    else fm(f,c==="auth/network-request-failed"?errText(x):"We could not send the email right now. Please try again in a moment.")
  }
  finally{busy(btn,false);if(R.step===2)rsClock.tick()}
}
/* step 2: tama ang code (sa server) -> lalabas ang "Choose a new password" */
async function rsConfirm(f,btn){
  clearForm(f);
  const code=rsCode.value.replace(/\D/g,"");
  if(code.length!==6){fe(f,"code","Please enter the 6-digit code from your Gmail.");focusFirstBad(f);return}
  if(!needReady(f))return;
  busy(btn,true);
  try{
    const x=await delPost("/api/reset-confirm",{email:R.email,code});
    if(x.j.ok&&x.j.oobCode){
      const mail=R.email;actionCode=x.j.oobCode;resetMail=mail;
      const p=$("#npFor");p.textContent="Choose a new password for ";p.append(el("b",null,mail),".");
      fNewPw.reset();npLive();rsReset();f.reset();show("newpw");
      return;
    }
    codeFail(f,x,"This code has expired. Press Resend code to get a new one.");
  }catch(x){fm(f,errText(x))}
  finally{busy(btn,false)}
}
fReset.addEventListener("submit",e=>{
  e.preventDefault();
  R.step===2?rsConfirm(fReset,$("#rsConfirm")):rsSend(fReset,$("#rsSend"),false);
});
rsCode.addEventListener("input",()=>{const v=rsCode.value.replace(/\D/g,"").slice(0,6);if(v!==rsCode.value)rsCode.value=v});
rsResend.addEventListener("click",()=>{if(Date.now()<rsClock.cool)return;rsSend(fReset,rsResend,true)});
$("#rsBack").addEventListener("click",()=>{clearForm(fReset);rsStep(1);const i=$('#rsStep1 input[name="email"]');i&&i.focus({preventScroll:true})});

/* ---------- New password (galing sa link sa email, dito na sa website) ---------- */
let actionCode="",resetMail="";
const badLink=msg=>{$("#npBadMsg").textContent=msg;show("bad")};
fNewPw.addEventListener("submit",async e=>{
  e.preventDefault();const f=fNewPw,btn=$("button[type=submit]",f);clearForm(f);
  const pass=f.elements.password.value,conf=f.elements.confirm.value;let ok=true;
  if(!pass)ok=fe(f,"password","Please create a new password.")&&ok;
  else if(!pwOk(pass))ok=fe(f,"password","Password needs 8+ characters, an uppercase and a lowercase letter, and a number.")&&ok;
  if(!conf)ok=fe(f,"confirm","Please retype your password.")&&ok;
  else if(conf!==pass)ok=fe(f,"confirm","Passwords do not match.")&&ok;
  if(!ok){focusFirstBad(f);return}
  if(!needReady(f))return;
  busy(btn,true);
  try{
    await auth.confirmPasswordReset(actionCode,pass);
    const mail=resetMail;actionCode="";resetMail="";f.reset();npLive();
    if(auth.currentUser)await auth.signOut().catch(()=>{});
    openAuth("login","Password updated. Log in with your new password.");
    fLogin.elements.login.value=mail;setTimeout(()=>fLogin.elements.password.focus(),120);
  }catch(x){
    const c=(x&&x.code)||"";
    if(c==="auth/expired-action-code"||c==="auth/invalid-action-code")badLink(errText(x));
    else{fm(f,errText(x));focusFirstBad(f)}
  }finally{busy(btn,false)}
});

/* Firebase email links: ?mode=resetPassword|verifyEmail&oobCode=...
   Ang links ay galing na sa Worker (SITE_URL/?mode=...), hindi na kailangan ang Firebase template. */
async function handleAction(){
  const q=new URLSearchParams(location.search),mode=q.get("mode"),code=q.get("oobCode");
  if(!mode||!code)return;
  ["mode","oobCode","apiKey","lang","continueUrl"].forEach(k=>q.delete(k));
  history.replaceState(null,"",location.pathname+(q.toString()?"?"+q:"")+location.hash);
  if(auth.authStateReady)await auth.authStateReady().catch(()=>{});
  await new Promise(r=>setTimeout(r,1000));
  if(mode==="resetPassword"){
    try{
      const mail=await auth.verifyPasswordResetCode(code);
      actionCode=code;resetMail=mail;
      const p=$("#npFor");p.textContent="Choose a new password for ";p.append(el("b",null,mail),".");
      fNewPw.reset();npLive();openAuth("newpw");
    }catch(x){openAuth("bad");badLink(errText(x))}
  }else if(mode==="verifyEmail"){
    try{
      await auth.applyActionCode(code);
      if(auth.currentUser){
        await auth.currentUser.reload();await auth.currentUser.getIdToken(true);await onUser(auth.currentUser);
        openAuth("done");
        await celebrate("Gmail verified!","Welcome to Barra's. Taking you to your account…",null,1500);
        shut();setTimeout(hideOk,400);openAccount("services");
      }else openAuth("login","Your Gmail is verified. Log in to continue.");
    }catch(x){openAuth("bad");badLink(errText(x))}
  }
}

/* ---------- Change password (naka-login) ---------- */
function openChange(){
  const u=auth&&auth.currentUser;if(!u)return;
  const hasPw=u.providerData.some(p=>p.providerId==="password");
  if(!hasPw){fSetPw.reset();spLive();clearForm(fSetPw);openAuth("setpw");return}
  fChange.reset();cpLive();clearForm(fChange);
  openAuth("change");
}
fChange.addEventListener("submit",async e=>{
  e.preventDefault();const f=fChange,btn=$("button[type=submit]",f);clearForm(f);
  const cur=f.elements.current.value,pass=f.elements.password.value,conf=f.elements.confirm.value;let ok=true;
  if(!cur)ok=fe(f,"current","Please enter your current password.")&&ok;
  if(!pass)ok=fe(f,"password","Please create a new password.")&&ok;
  else if(!pwOk(pass))ok=fe(f,"password","Password needs 8+ characters, an uppercase and a lowercase letter, and a number.")&&ok;
  else if(pass===cur)ok=fe(f,"password","Your new password must be different from the current one.")&&ok;
  if(!conf)ok=fe(f,"confirm","Please retype your password.")&&ok;
  else if(conf!==pass)ok=fe(f,"confirm","Passwords do not match.")&&ok;
  if(!ok){focusFirstBad(f);return}
  if(!needReady(f))return;
  busy(btn,true);
  try{
    const u=auth.currentUser;
    await u.reauthenticateWithCredential(firebase.auth.EmailAuthProvider.credential(u.email,cur));
    await u.updatePassword(pass);
    f.reset();cpLive();shut();toast("Password changed.");
  }catch(x){
    if(/invalid-credential|wrong-password|invalid-login/.test((x&&x.code)||""))fe(f,"current","Current password is incorrect.");
    else fm(f,errText(x));
    focusFirstBad(f);
  }finally{busy(btn,false)}
});
/* ---------- Delete account: password (tine-tsek sa SERVER) + 6-digit code sa Gmail.
   Ang Worker (/api/delete-start, /api/delete-confirm) ang nagde-delete. Wala nang kakayahan ang browser na mag-delete ng account. ---------- */
const D={step:1,exp:0,cool:0,iv:null};
const dlSteps=[$("#dlStep1"),$("#dlStep2")],dlCode=$("#dlCode"),dlTimer=$("#dlTimer"),dlResend=$("#dlResend");
const delPost=async(path,body)=>{
  let r;try{r=await fetch(path,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body)})}
  catch{throw {code:"auth/network-request-failed"}}
  let j={};try{j=await r.json()}catch{}
  return {s:r.status,j:j||{}};
};
const mmss=s=>Math.floor(s/60)+":"+String(s%60).padStart(2,"0");
/* timer: "expires in m:ss" + Resend (60s cooldown) */
function delTick(){
  const now=Date.now(),left=Math.max(0,Math.ceil((D.exp-now)/1000)),cd=Math.max(0,Math.ceil((D.cool-now)/1000));
  dlTimer.textContent=left>0?"The code expires in "+mmss(left)+".":"This code has expired. Press Resend code to get a new one.";
  if(!dlResend.classList.contains("busy")){dlResend.disabled=cd>0;dlResend.textContent=cd>0?"Resend in "+cd+"s":"Resend code"}
  if(left<=0&&cd<=0){clearInterval(D.iv);D.iv=null}
}
function delStep(n){
  D.step=n;fDelete.dataset.step=n;
  dlSteps[0].hidden=n!==1;dlSteps[1].hidden=n!==2;
  if(n===1){clearInterval(D.iv);D.iv=null}
}
function delReset(){D.exp=0;D.cool=0;delStep(1);dlCode.value="";dlResend.disabled=false;dlResend.textContent="Resend code"}
function delArm(expiresIn,resendIn,email){
  const now=Date.now();D.exp=now+expiresIn*1000;D.cool=now+resendIn*1000;
  $("#dlMail").textContent=email;dlCode.value="";
  delStep(2);clearInterval(D.iv);D.iv=setInterval(delTick,1000);delTick();
  setTimeout(()=>{if(D.step===2&&dlg.open)dlCode.focus({preventScroll:true})},120);
}
/* mga sagot ng server na pare-pareho sa start at confirm */
function delFail(f,x){
  const e=x.j.error,m=Math.max(1,Math.ceil((x.j.wait||60)/60));
  if(e==="password"||e==="nopass"){delStep(1);fe(f,"current",e==="nopass"?"Please enter your password.":"Password is incorrect.");focusFirstBad(f)}
  else if(e==="too-many"||e==="slow")fm(f,"Too many attempts. Please wait a few minutes and try again.");
  else if(e==="locked"){delStep(1);fm(f,"Too many wrong codes. For your safety, please try again in "+m+" minute"+(m>1?"s":"")+".")}
  else if(e==="reauth"){delStep(1);fm(f,"For your safety, please confirm with Google again.")}
  else if(e==="token")fm(f,errText({code:"auth/requires-recent-login"}));
  else if(e==="verify")fm(f,"Please verify your Gmail first.");
  else fm(f,errText({}));
}
function openDelete(){
  const u=auth&&auth.currentUser;if(!u)return;
  const hasPw=u.providerData.some(p=>p.providerId==="password");
  delReset();fDelete.reset();clearForm(fDelete);
  $("#dlPw").hidden=!hasPw;$("#dlGoogle").hidden=hasPw;
  openAuth("delete");
}
/* step 1: password (o Google) -> padala ng code. resend=true: ulit na padala mula sa step 2 */
async function delSend(f,btn,resend){
  clearForm(f);
  const u=auth&&auth.currentUser;if(!u)return;
  const hasPw=u.providerData.some(p=>p.providerId==="password"),cur=f.elements.current.value;let ok=true;
  if(!resend){
    if(hasPw&&!cur)ok=fe(f,"current","Please enter your password.")&&ok;
    if(!f.elements.agree.checked)ok=fe(f,"agree","Please tick the box to continue.")&&ok;
    if(!ok){focusFirstBad(f);return}
  }
  if(!needReady(f))return;
  busy(btn,true);
  try{
    if(!hasPw&&!resend)await u.reauthenticateWithPopup(new firebase.auth.GoogleAuthProvider());
    const idToken=await u.getIdToken(!hasPw&&!resend);
    const x=await delPost("/api/delete-start",{idToken,password:hasPw?cur:undefined});
    if(x.j.ok){delArm(x.j.expiresIn||600,x.j.resendIn||60,x.j.email||u.email);if(resend)fm(f,"We sent a new code to "+(x.j.email||u.email)+".",true);return}
    if(x.j.error==="wait"){delArm(x.j.expiresIn||600,x.j.wait||60,u.email);fm(f,"We already sent a code a moment ago. Enter it below, or wait to resend.",true);return}
    if(x.j.error==="server"){fm(f,errText({code:"custom/send-failed"}));return}
    delFail(f,x);
  }catch(x){fm(f,errText(x))}
  finally{busy(btn,false);if(D.step===2)delTick()}
}
/* step 2: ilagay ang code -> burahin (sa server) */
async function delConfirm(f,btn){
  clearForm(f);
  const u=auth&&auth.currentUser;if(!u)return;
  const code=dlCode.value.replace(/\D/g,"");
  if(code.length!==6){fe(f,"code","Please enter the 6-digit code from your Gmail.");focusFirstBad(f);return}
  if(!needReady(f))return;
  busy(btn,true);
  try{
    const x=await delPost("/api/delete-confirm",{idToken:await u.getIdToken(),code});
    if(x.j.ok){
      delReset();f.reset();
      await auth.signOut().catch(()=>{});   /* wala na ang account sa server, linisin ang session sa browser */
      shut();toast("Your account was deleted. We sent a confirmation to your Gmail.");return;
    }
    const e=x.j.error,l=x.j.left;
    if(e==="wrong"){fe(f,"code","That code is not correct. "+(l>1?l+" tries left.":"1 try left."));dlCode.select();focusFirstBad(f)}
    else if(e==="expired"||e==="none"){fe(f,"code","This code has expired. Press Resend code to get a new one.");D.exp=0;delTick();focusFirstBad(f)}
    else if(e==="format"){fe(f,"code","Please enter the 6-digit code from your Gmail.");focusFirstBad(f)}
    else delFail(f,x);
  }catch(x){fm(f,errText(x))}
  finally{busy(btn,false)}
}
fDelete.addEventListener("submit",e=>{
  e.preventDefault();
  D.step===2?delConfirm(fDelete,$("#dlConfirm")):delSend(fDelete,$("#dlSend"),false);
});
dlCode.addEventListener("input",()=>{const v=dlCode.value.replace(/\D/g,"").slice(0,6);if(v!==dlCode.value)dlCode.value=v});
dlResend.addEventListener("click",()=>{if(Date.now()<D.cool)return;delSend(fDelete,dlResend,true)});
$("#dlBack").addEventListener("click",()=>{clearForm(fDelete);delStep(1);const p=$("#dlPw input");if(p&&!$("#dlPw").hidden)p.focus({preventScroll:true})});
dlg.addEventListener("close",delReset);

/* ---------- 6-digit code: mga gamit ng Verify Gmail at Reset password (Worker ang nagtse-tsek, hindi ang browser) ---------- */
/* timer na "expires in m:ss" (+ cooldown ng Resend kung may button) */
function otpClock(timerEl,resendBtn,idle){
  const o={exp:0,cool:0,iv:null};
  o.tick=()=>{
    const now=Date.now(),left=Math.max(0,Math.ceil((o.exp-now)/1000)),cd=Math.max(0,Math.ceil((o.cool-now)/1000));
    timerEl.textContent=o.exp?(left>0?"The code expires in "+mmss(left)+".":"This code has expired. Press "+idle+" to get a new one."):"";
    if(resendBtn&&o.cool&&!resendBtn.classList.contains("busy")){resendBtn.disabled=cd>0;resendBtn.textContent=cd>0?"Resend in "+cd+"s":idle}
    if(left<=0&&cd<=0){clearInterval(o.iv);o.iv=null}
  };
  o.arm=(expiresIn,resendIn)=>{const n=Date.now();o.exp=n+expiresIn*1000;if(resendIn!=null)o.cool=n+resendIn*1000;clearInterval(o.iv);o.iv=setInterval(o.tick,1000);o.tick()};
  o.stop=()=>{clearInterval(o.iv);o.iv=null;o.exp=0;o.cool=0;timerEl.textContent="";if(resendBtn){resendBtn.disabled=false;resendBtn.textContent=idle}};
  return o;
}
/* mga sagot ng server kapag mali ang code (Verify at Reset) */
function codeFail(f,x,expiredMsg){
  const e=x.j.error,l=x.j.left,m=Math.max(1,Math.ceil((x.j.wait||60)/60));
  if(e==="wrong"){fe(f,"code","That code is not correct. "+(l>1?l+" tries left.":"1 try left."));const i=$('[name="code"]',f);i&&i.select();focusFirstBad(f)}
  else if(e==="expired"||e==="none"){fe(f,"code",expiredMsg);focusFirstBad(f)}
  else if(e==="format"){fe(f,"code","Please enter the 6-digit code from your Gmail.");focusFirstBad(f)}
  else if(e==="locked")fm(f,"Too many wrong codes. For your safety, please try again in "+m+" minute"+(m>1?"s":"")+".");
  else if(e==="slow")fm(f,"Too many attempts. Please wait a few minutes and try again.");
  else if(e==="token")fm(f,errText({code:"auth/requires-recent-login"}));
  else fm(f,errText({}));
}
/* Verify Gmail: ilagay ang 6-digit code -> (server) -> verified */
const adCode=$("#adCode");
vfClock=otpClock($("#adTimer"),null,"Resend email");
async function verifyWithCode(b){
  const f=$("#adDone"),u=auth&&auth.currentUser;if(!u)return;
  clearForm(f);
  const code=adCode.value.replace(/\D/g,"");
  if(code.length!==6){fe(f,"code","Please enter the 6-digit code from your Gmail.");focusFirstBad(f);return}
  if(!needReady(f))return;
  busy(b,true);
  try{
    const x=await delPost("/api/verify-code",{idToken:await u.getIdToken(),code});
    if(x.j.ok){
      if(x.j.oobCode)await auth.applyActionCode(x.j.oobCode);
      adCode.value="";vfClock.stop();
      await checkVerified(b);   /* reload + celebrate + buksan ang Services */
      return;
    }
    codeFail(f,x,"This code has expired. Press Resend email to get a new one.");
  }catch(x){fm(f,errText(x))}
  finally{busy(b,false)}
}
adCode.addEventListener("input",()=>{const v=adCode.value.replace(/\D/g,"").slice(0,6);if(v!==adCode.value)adCode.value=v;fe($("#adDone"),"code","")});
adCode.addEventListener("keydown",e=>{if(e.key==="Enter"){e.preventDefault();verifyWithCode($("#adVerify"))}});
$("#adVerify").addEventListener("click",e=>verifyWithCode(e.currentTarget));
dlg.addEventListener("close",()=>{vfClock.stop();adCode.value="";rsReset()});
$("#delBtn").addEventListener("click",openDelete);

const sendLink=async(b,f)=>{
  busy(b,true);
  try{await sendReset(auth.currentUser.email);fm(f,"We sent an email to "+auth.currentUser.email+". Press the button in it to set a new password.",true)}
  catch(x){fm(f,errText(x))}finally{busy(b,false)}
};
$("#cpForgot").addEventListener("click",e=>sendLink(e.currentTarget,fChange));

/* ---------- Set a password (Google accounts, dito mismo sa website) ---------- */
fSetPw.addEventListener("submit",async e=>{
  e.preventDefault();const f=fSetPw,btn=$("button[type=submit]",f);clearForm(f);
  const pass=f.elements.password.value,conf=f.elements.confirm.value;let ok=true;
  if(!pass)ok=fe(f,"password","Please create a password.")&&ok;
  else if(!pwOk(pass))ok=fe(f,"password","Password needs 8+ characters, an uppercase and a lowercase letter, and a number.")&&ok;
  if(!conf)ok=fe(f,"confirm","Please retype your password.")&&ok;
  else if(conf!==pass)ok=fe(f,"confirm","Passwords do not match.")&&ok;
  if(!ok){focusFirstBad(f);return}
  if(!needReady(f))return;
  busy(btn,true);
  try{
    const u=auth.currentUser,cred=firebase.auth.EmailAuthProvider.credential(u.email,pass);
    try{await u.linkWithCredential(cred)}
    catch(x){
      if(x&&x.code==="auth/requires-recent-login"){await u.reauthenticateWithPopup(new firebase.auth.GoogleAuthProvider());await u.linkWithCredential(cred)}
      else throw x;
    }
    f.reset();spLive();shut();refreshPwLabels();toast("Password set. You can now log in with Google or with your Gmail and password.");
  }catch(x){fm(f,errText(x));focusFirstBad(f)}
  finally{busy(btn,false)}
});
const hasPassword=()=>!!(S.user&&S.user.providerData.some(p=>p.providerId==="password"));
function refreshPwLabels(){
  const t=hasPassword()?"Change password":"Set a password";
  $("#chpwBtn").textContent=t;$("[data-um=password] span",umPop).textContent=t;
}

/* ---------- Profile in Firestore ---------- */
const TS=()=>firebase.firestore.FieldValue.serverTimestamp();
const createProfile=(u,x)=>{const name=(x.name||u.displayName||(u.email||"").split("@")[0]).slice(0,60),n=splitName(name);const d={name,email:(u.email||"").toLowerCase(),phone:x.phone||"",role:"user",createdAt:TS()};if(n.f&&n.l){d.firstName=n.f.slice(0,28);d.lastName=n.l.slice(0,28)}return db.collection("users").doc(u.uid).set(d)};
async function loadProfile(u){
  const ref=db.collection("users").doc(u.uid),s=await ref.get();
  if(!s.exists){await createProfile(u,{});S.profile=(await ref.get()).data()}else S.profile=s.data();
}

/* ---------- State ---------- */
async function onUser(u){
  if(S.signingUp)return;
  S.user=u;
  if(!u){stopReqs();S.profile=null;S.reqs=[];S.vAsked=false;return setState("out")}
  if(!/@gmail\.com$/i.test(u.email||"")){await auth.signOut();toast("Only Gmail accounts can be used on this website.",true);return}
  try{await loadProfile(u)}catch(x){console.warn("profile",x);S.profile=S.profile||{name:u.displayName||"",email:u.email,phone:"",createdAt:null}}
  if(S.profile&&S.profile.deleted){await auth.signOut();toast("This account was deleted.",true);return}
  if(!u.emailVerified){stopReqs();setState("unverified");if(!dlg.open&&!S.vAsked&&!FROM_LINK){S.vAsked=true;openVerify()}return}
  setState("in");listenReqs();
}
function setState(st){
  S.state=st;root.dataset.auth=st;
  const out=st==="out"||st==="loading";
  gate.hidden=true;vbox.hidden=st!=="unverified";app.hidden=st!=="in";
  if(st==="in"&&!S.landed){S.landed=1;const qb=new URLSearchParams(location.search).get("bus");history.replaceState(null,"",location.pathname+location.search+(qb?"#account-services":/^#account/.test(location.hash)?location.hash:"#account"));body.classList.add("page-account")}
  if(st!=="in"){S.landed=0;body.classList.remove("page-account")}
  acct.hidden=!(st==="in"&&body.classList.contains("page-account"));
  const name=(S.profile&&S.profile.name)||(S.user&&S.user.displayName)||"";
  const fnm=(S.profile&&S.profile.firstName)||first(name);
  authBtn.textContent=out?"Log in":(fnm?"Hi, "+fnm:"My account");
  authBtn.classList.toggle("in",!out);
  umSet(false);
  $("#umName").textContent=name||"My account";$("#umMail").textContent=(S.user&&S.user.email)||"";
  $$("[data-um=account],[data-um=services],[data-um=requests]",umPop).forEach(b=>b.hidden=st!=="in");
  $("[data-um=verify]",umPop).hidden=st!=="unverified";
  refreshPwLabels();
  if(st==="unverified")$("#vMail").textContent=S.user.email;
  if(st==="in"){renderProfile();fill();renderReqs();portalView();
    if(S.pending){const t=S.pending;S.pending="";setTimeout(()=>{const c=$('.card[data-open="'+t+'"]');c&&c.click()},250)}}
}
/* ---------- My account = sariling portal (Profile settings / Services / My requests) ---------- */
const HASH={profile:"#account",services:"#account-services",requests:"#account-requests"};
const pvName=()=>location.hash==="#account-services"?"services":location.hash==="#account-requests"?"requests":"profile";
const PVT={profile:"My account / Profile settings",services:"My account / Services",requests:"My account / My requests"};
function portalView(){
  const v=pvName();
  $$("[data-pvp]").forEach(p=>p.hidden=p.dataset.pvp!==v);
  $$("#ptabs [data-pv]").forEach(b=>{const on=b.dataset.pv===v;b.classList.toggle("on",on);b.setAttribute("aria-selected",on)});
  $("#acIdx").textContent=PVT[v];
  const qb=new URLSearchParams(location.search).get("bus"),sb=$("#svBus");if(sb){sb.hidden=!qb;sb.textContent=qb?"Bus "+qb+" detected from the QR code. It will be filled in for you.":""}
}
/* mobile scroll bug fix: the burger menu / dialogs lock page scroll with body.menu / body.lock.
   Opening My account from the menu never cleared them, so the page stayed frozen. */
function unlockScroll(){
  body.classList.remove("menu");
  if(!document.querySelector("dialog[open]"))body.classList.remove("lock");
  const b=$("#burger");if(b){b.setAttribute("aria-expanded","false");b.setAttribute("aria-label","Open menu")}
}
function showAccount(on){
  unlockScroll();
  body.classList.toggle("page-account",on);
  acct.hidden=!(on&&S.state==="in");
  if(on){window.__stopSmooth&&window.__stopSmooth();scrollTo(0,0)}
  else{
    if(/^#account/.test(location.hash))history.replaceState(null,"",location.pathname+location.search);
    requestAnimationFrame(()=>dispatchEvent(new Event("resize")));
  }
}
function openAccount(v){
  if(S.state!=="in")return;
  const h=HASH[v||"profile"]||"#account";
  if(location.hash!==h)history.pushState(null,"",h);
  unlockScroll();showAccount(true);portalView();scrollTo(0,0);
}
addEventListener("pageshow",()=>{if(body.classList.contains("page-account"))unlockScroll()});
addEventListener("hashchange",()=>{if(/^#account/.test(location.hash)){if(S.state==="in"){showAccount(true);portalView()}}else if(body.classList.contains("page-account"))showAccount(false)});
$$("#ptabs [data-pv]").forEach(b=>b.addEventListener("click",()=>openAccount(b.dataset.pv)));
document.addEventListener("click",e=>{const g=e.target.closest("[data-goto]");if(g){e.preventDefault();openAccount(g.dataset.goto)}});
document.addEventListener("click",e=>{
  if(!body.classList.contains("page-account"))return;
  const a=e.target.closest('a[href^="#"]');if(!a)return;
  const h=a.getAttribute("href");if(/^#account/.test(h)||h.length<2)return;
  if(h==="#top"||document.querySelector(h)&&!acct.contains(document.querySelector(h)))showAccount(false);
},true);

/* ---------- Services page: detailed guide per service ---------- */
const SVC={
  rental:{b:["Trip date and pick-up time","Pick-up point and destination","Number of passengers","Trip type (outing, school trip, wedding, company event)"],n:["Our team reviews your trip details.","We contact you by phone or email with a quotation.","Confirm the quotation and the bus is reserved for your date."]},
  complaint:{b:["Bus number (found inside the bus, optional)","Route, date and time of the incident","A clear description of what happened"],n:["Your complaint goes straight to our team.","We trace the trip using the bus number and time.","The status changes to Received, then Done. You can follow it in My requests."]},
  lost:{b:["What you left behind, with color and brand","Bus number and trip date if you remember","A phone number where we can reach you"],n:["We check with the terminal for the item.","If we find it, we contact you with pick-up details.","The status changes to Done once it is settled."]},
  feedback:{b:["Your star rating for the trip","Bus number if you remember it","What went well, or what we can improve"],n:["Your note is sent to our team.","We pass it to the right crew.","Thank you. Feedback helps us improve every trip."]}
};
const li=a=>a.map(t=>"<li>"+t+"</li>").join("");
function svInfo(t){const s=SVC[t],i=$("#svInfo");if(!s||!i)return;i.innerHTML="<div><h4>Have these ready</h4><ul>"+li(s.b)+"</ul></div><div><h4>What happens next</h4><ol>"+li(s.n)+"</ol></div>"}
function openSvc(tab){
  const p=$("#panel");if(!p)return;
  p.hidden=false;
  $$("[data-form]").forEach(f=>f.hidden=f.dataset.form!==tab);
  $$("[data-tab]").forEach(b=>b.classList.toggle("on",b.dataset.tab===tab));
  $$(".svc").forEach(c=>c.classList.toggle("on",c.dataset.open===tab));
  $("#msg").textContent="";svInfo(tab);fill();
  setTimeout(()=>go(p),80);
}
$$("[data-tab]").forEach(b=>b.addEventListener("click",()=>{svInfo(b.dataset.tab);$$(".svc").forEach(c=>c.classList.toggle("on",c.dataset.open===b.dataset.tab))}));
/* naka-login: lahat ng "Rent a bus" / service buttons ay papunta sa Services page */
document.addEventListener("click",e=>{
  const t=e.target.closest("[data-open]");if(!t||S.state!=="in")return;
  e.preventDefault();e.stopImmediatePropagation();
  openAccount("services");openSvc(t.dataset.open);
},true);

function renderPortal(){
  const n=S.reqs.length;
  $("#stTotal").textContent=n;
  $("#stPending").textContent=S.reqs.filter(r=>r.status==="pending").length;
  $("#stDone").textContent=S.reqs.filter(r=>r.status==="done").length;
  const mini=r=>{const x=el("li","mini");x.append(el("span","rq-tag",TYPES[r.type]||r.type),el("span","mini-s",cut(r.summary,70)),el("span","rq-st rq-st-"+r.status,STATUS[r.status]||r.status));return x};
  const fillList=(id,rows)=>{const u=$(id);if(u)u.replaceChildren(...(rows.length?rows.map(mini):[el("li","req-empty","No requests yet.")]))};
  fillList("#lastReq",S.reqs.slice(0,1));fillList("#recentReqs",S.reqs.slice(0,3));
}

/* ---------- Nav dropdown (pag naka-login, pindutin ang pangalan) ---------- */
const um=$("#userMenu"),umPop=$("#umPop"),umItems=()=>$$("[role=menuitem]",umPop).filter(b=>!b.hidden);
function umSet(o,focus){
  umPop.hidden=!o;authBtn.setAttribute("aria-expanded",o);um.classList.toggle("open",o);
  if(o&&focus){const i=umItems()[0];i&&i.focus()}
}
authBtn.addEventListener("click",e=>{
  if(S.state==="in"||S.state==="unverified")umSet(umPop.hidden,e.detail===0);else openAuth("login");
});
document.addEventListener("click",e=>{if(!umPop.hidden&&!um.contains(e.target))umSet(false)});
document.addEventListener("keydown",e=>{
  if(umPop.hidden)return;
  if(e.key==="Escape"){umSet(false);authBtn.focus();return}
  if(e.key==="ArrowDown"||e.key==="ArrowUp"){
    e.preventDefault();const it=umItems(),i=it.indexOf(document.activeElement),d=e.key==="ArrowDown"?1:-1;
    it[(i+d+it.length)%it.length].focus();
  }
});
window.addEventListener("scroll",()=>{if(!umPop.hidden)umSet(false)},{passive:true});
umPop.addEventListener("click",e=>{
  const b=e.target.closest("[data-um]");if(!b)return;
  umSet(false);
  const a=b.dataset.um;
  if(a==="account")openAccount("profile");
  else if(a==="services")openAccount("services");
  else if(a==="requests")openAccount("requests");
  else if(a==="verify")openVerify();
  else if(a==="password")openChange();
  else if(a==="logout")logout();
});
$("#chpwBtn").addEventListener("click",openChange);

/* logged-out visitors who press any "Rent a bus" / "Start a conversation" button */
document.addEventListener("click",e=>{
  const t=e.target.closest("[data-open]");if(!t||S.state==="in")return;
  e.preventDefault();e.stopImmediatePropagation();
  if(S.state==="unverified"){openVerify();return}
  S.pending=t.dataset.open;
  openAuth("login","Log in or create a free account to use our services.");
},true);

/* ---------- Verify email (sariling window + gate sa Services, parehong gumagana) ---------- */
function openVerify(keepOk){
  const u=auth&&auth.currentUser;if(!u)return;
  $("#adMail").textContent=u.email;
  if(keepOk&&dlg.open){fm($("#adDone"),"");show("done")}else{openAuth("done");fm($("#adDone"),"")}
}
const checkVerified=async b=>{
  busy(b,true);
  try{await auth.currentUser.reload();await auth.currentUser.getIdToken(true);
    if(auth.currentUser.emailVerified){
      await onUser(auth.currentUser);
      if(dlg.open){fm($("#adDone"),"");busy(b,false);await celebrate("Gmail verified!","Welcome to Barra's. Taking you to your account…",b,1500);shut();setTimeout(hideOk,400)}
      else toast("Gmail verified. Welcome!");
      openAccount("services");
    }else{
      const t="Not verified yet. Enter the code we sent, or press the button in the email, first.";
      dlg.open&&!$("#adDone").hidden?fm($("#adDone"),t):toast(t,true);
    }}
  catch(x){const t=errText(x);dlg.open&&!$("#adDone").hidden?fm($("#adDone"),t):toast(t,true)}finally{busy(b,false)}
};
let cool=0,coolIv=null;
const resendBtns=()=>[$("#vResend"),$("#adResend")].filter(Boolean);
const startCool=()=>{
  cool=Date.now()+60000;let n=60;const bs=resendBtns(),o="Resend email";
  bs.forEach(b=>{b.disabled=true;b.textContent="Resend in 60s"});
  clearInterval(coolIv);
  coolIv=setInterval(()=>{n--;bs.forEach(b=>{b.textContent=n>0?"Resend in "+n+"s":o});if(n<=0){clearInterval(coolIv);bs.forEach(b=>b.disabled=false)}},1000);
};
const resendMail=async b=>{
  if(Date.now()<cool)return;busy(b,true);
  try{await sendVerify(auth.currentUser);
    if(dlg.open&&!$("#adDone").hidden)fm($("#adDone"),"Verification email sent. Check your inbox and spam folder.",true);
    else toast("Verification email sent. Check your inbox and spam folder.");
    busy(b,false);startCool()}
  catch(x){const t=errText(x);dlg.open&&!$("#adDone").hidden?fm($("#adDone"),t):toast(t,true);busy(b,false)}
};
$("#vDone").addEventListener("click",()=>openVerify());   /* "Enter code" -> bubukas ang verify window */
$("#adDoneBtn").addEventListener("click",e=>checkVerified(e.currentTarget));
$("#vResend").addEventListener("click",e=>resendMail(e.currentTarget));
$("#adResend").addEventListener("click",e=>resendMail(e.currentTarget));
$("#adOut").addEventListener("click",()=>{shut();logout()});
[$("#vOut"),$("#logoutBtn")].forEach(b=>b&&b.addEventListener("click",logout));
async function logout(){
  try{await auth.signOut();$$("form[data-form]").forEach(f=>f.reset());S.pending="";toast("You have been logged out. See you again!");history.replaceState(null,"",location.pathname+location.search);window.__stopSmooth&&window.__stopSmooth();scrollTo({top:0,behavior:"smooth"})}
  catch(x){toast(errText(x),true)}
}

/* ---------- Autofill forms ---------- */
function fill(){
  if(S.state!=="in")return;const p=S.profile||{};
  $$("form[data-form]").forEach(f=>{
    const n=$('[name="name"]',f),m=$('[name="email"]',f),ph=$(".ph-in",f);
    if(n&&!n.value)n.value=p.name||"";
    if(m&&!m.value)m.value=S.user.email||"";
    if(ph&&!ph.value&&p.phone){ph.value=p.phone.replace(/^\+63\s*/,"");ph.dispatchEvent(new Event("input",{bubbles:true}))}
  });
}
$$("form[data-form]").forEach(f=>f.addEventListener("reset",()=>setTimeout(fill,40)));

/* ---------- My account: profile ---------- */
function renderProfile(){
  const p=S.profile||{},n=p.name||"";
  $("#acName").textContent=p.firstName||first(n)||"there";
  $("#acAv").textContent=(n.trim()[0]||"B").toUpperCase();
  const full=((p.firstName&&p.lastName)?p.firstName+" "+p.lastName:n).trim()||"Your profile";$("#acFull").textContent=full;
  const au=$("#acUser");if(au){au.textContent=p.username?"@"+p.username:"";au.hidden=!p.username}
  const sp=splitName(n);fProfile.elements.firstName.value=p.firstName||sp.f;fProfile.elements.lastName.value=p.lastName||sp.l;
  fProfile.elements.email.value=(S.user&&S.user.email)||"";
  const un=fProfile.elements.username;un.value=p.username||"";un.readOnly=!!p.username;un.tabIndex=p.username?-1:0;
  $("#pfUserHint").textContent=p.username?"Your username cannot be changed.":"Choose a username so you can log in with it. You can set it only once.";
  const su=$("#secUser");if(su)su.textContent=p.username||"Not set yet";
  const ph=$(".ph-in",fProfile);ph.value=(p.phone||"").replace(/^\+63\s*/,"");ph.dispatchEvent(new Event("input",{bubbles:true}));
  const d=p.createdAt&&p.createdAt.toDate?p.createdAt.toDate():null;
  const m=$("#secMail");if(m){m.textContent=(S.user&&S.user.email)||"";$("#secVer").textContent=S.user&&S.user.emailVerified?"Verified":"Not verified";$("#secWay").textContent=hasPassword()&&S.user.providerData.some(p=>p.providerId==="google.com")?"Google and password":S.user&&S.user.providerData.some(p=>p.providerId==="google.com")?"Google":"Gmail and password"}
  fProfile.elements.contact.value=p.contact||"phone";
  $("#acSince").textContent=d?d.toLocaleDateString("en-PH",{year:"numeric",month:"long",day:"numeric"}):"Today";
}
fProfile.addEventListener("submit",async e=>{
  e.preventDefault();const f=fProfile,btn=$("button[type=submit]",f);clearForm(f);
  const fn=cap(f.elements.firstName.value.trim().replace(/\s+/g," ")),ln=cap(f.elements.lastName.value.trim().replace(/\s+/g," ")),name=(fn+" "+ln).trim(),claim=!(S.profile&&S.profile.username)&&f.elements.username.value.trim().toLowerCase(),ph=$(".ph-in",f),phone=f.elements.phone.value,contact=f.elements.contact.value==="email"?"email":"phone";let ok=true;
  if(!fn)ok=fe(f,"firstName","Please enter your first name.")&&ok;
  else if(!PART.test(fn))ok=fe(f,"firstName","Use letters only.")&&ok;
  if(!ln)ok=fe(f,"lastName","Please enter your last name.")&&ok;
  else if(!PART.test(ln))ok=fe(f,"lastName","Use letters only.")&&ok;
  if(claim&&(!USER.test(claim)||/\.\./.test(claim)))ok=fe(f,"username",MSG_USER)&&ok;
  if(!ph.checkValidity())ok=fe(f,"phone",ph.validationMessage)&&ok;
  if(!ok){focusFirstBad(f);return}
  busy(btn,true);
  try{
    const ref=db.collection("users").doc(S.user.uid),data={name,firstName:fn,lastName:ln,phone,contact};
    if(claim){
      if((await db.collection("usernames").doc(claim).get()).exists){fe(f,"username","That username is already taken. Please try another.");focusFirstBad(f);return}
      const b=db.batch();
      b.update(ref,{...data,username:claim});
      b.set(db.collection("usernames").doc(claim),{uid:S.user.uid,email:(S.user.email||"").toLowerCase(),createdAt:TS()});
      try{await b.commit()}catch(x){if(x&&x.code==="permission-denied"){fe(f,"username","That username is already taken. Please try another.");focusFirstBad(f);return}throw x}
      data.username=claim;
    }else await ref.update(data);
    await auth.currentUser.updateProfile({displayName:name}).catch(()=>{});
    S.profile={...S.profile,...data};
    $$("form[data-form] [name=name]").forEach(i=>i.value=name);
    renderProfile();setState("in");fm(f,"Saved.",true);toast("Profile updated.");
  }catch(x){fm(f,errText(x))}finally{busy(btn,false)}
});

/* ---------- Requests (Create / Read / Update / Delete) ---------- */
const TYPES={rental:"Bus rental",complaint:"Complaint",lost:"Lost and found",feedback:"Feedback"};
const LABEL={name:"Name",email:"Email",phone:"Phone",date:"Date",route:"Route",passengers:"Passengers",details:"Details",bus:"Bus number",when:"Incident date and time",item:"Item",rating:"Rating (stars)",message:"Feedback",time:"Pick-up time",trip:"Trip type",category:"Category",attachments:"Attachments"};
const STATUS={pending:"Pending",received:"Received",done:"Done",cancelled:"Cancelled"};
const cut=(s,n)=>{s=String(s||"").replace(/\s+/g," ").trim();return s.length>n?s.slice(0,n-1)+"…":s};

async function saveRequest(f,extra){
  if(!db||!S.user||S.state!=="in")throw "please log in first";
  const type=f.dataset.form,fd={};
  new FormData(f).forEach((v,k)=>{v=String(v).trim();if(v&&k!=="_subject"&&k!=="access_key")fd[k]=v.slice(0,1500)});
  if(extra&&extra.attachments)fd.attachments=String(extra.attachments).slice(0,1500);
  const summary=type==="rental"?[fd.route,fd.passengers&&fd.passengers+" pax",fd.date].filter(Boolean).join(" · ")
    :type==="complaint"?fd.details:type==="lost"?[fd.item,fd.bus&&"Bus "+fd.bus].filter(Boolean).join(" · "):[fd.rating&&fd.rating+"★",fd.message].filter(Boolean).join(" · ");
  try{
    await db.collection("requests").add({
      uid:S.user.uid,type,status:"pending",
      name:cut((S.profile&&S.profile.name)||S.user.displayName||"",60),
      email:(S.user.email||"").toLowerCase(),
      phone:(fd.phone||(S.profile&&S.profile.phone)||"").slice(0,20),
      summary:cut(summary||TYPES[type],140),fields:fd,createdAt:TS()
    });
  }catch(x){console.warn("save",x);throw "could not save it to your account"+(x&&x.code?" ("+x.code+")":"")}
}
window.Barra={active:()=>S.state==="in"&&!!db,saveRequest,token:()=>auth&&auth.currentUser?auth.currentUser.getIdToken():Promise.reject("please log in first")};

function listenReqs(){
  stopReqs();
  S.unsub=db.collection("requests").where("uid","==",S.user.uid).onSnapshot(snap=>{
    S.reqs=snap.docs.map(d=>({id:d.id,...d.data({serverTimestamps:"estimate"})})).sort((a,b)=>ms(b)-ms(a));
    renderReqs();renderPortal();
  },x=>{console.warn("requests",x);const l=$("#reqList");l.replaceChildren(el("li","req-empty","Could not load your requests ("+(x.code||"error")+")."))});
}
const stopReqs=()=>{if(S.unsub){S.unsub();S.unsub=null}};
const ms=r=>r.createdAt&&r.createdAt.toMillis?r.createdAt.toMillis():0;
const fmt=t=>t?new Date(t).toLocaleString("en-PH",{year:"numeric",month:"short",day:"numeric",hour:"numeric",minute:"2-digit"}):"";

const sure=(b,label,fn)=>{
  if(b.dataset.sure){clearTimeout(b._t);delete b.dataset.sure;fn();return}
  const o=b.textContent;b.dataset.sure="1";b.textContent=label;b._t=setTimeout(()=>{delete b.dataset.sure;b.textContent=o},3000);
};
function renderReqs(){
  const bar=$("#reqFilter"),list=$("#reqList");
  const counts={all:S.reqs.length};Object.keys(TYPES).forEach(k=>counts[k]=S.reqs.filter(r=>r.type===k).length);
  bar.replaceChildren(...["all",...Object.keys(TYPES)].map(k=>{
    const b=el("button","rq-chip"+(S.filter===k?" on":""),(k==="all"?"All":TYPES[k])+" "+counts[k]);b.type="button";
    b.addEventListener("click",()=>{S.filter=k;renderReqs()});return b}));
  const rows=S.reqs.filter(r=>S.filter==="all"||r.type===S.filter);
  if(!rows.length){list.replaceChildren(el("li","req-empty",S.reqs.length?"No requests in this category.":"You have not sent any request yet. Open Services to send your first one and it will show up here."));return}
  list.replaceChildren(...rows.map(r=>{
    const li=el("li","req"),top=el("div","req-top");
    top.append(el("span","rq-tag",TYPES[r.type]||r.type),el("span","rq-st rq-st-"+r.status,STATUS[r.status]||r.status));
    const sum=el("p","req-sum",r.summary||""),dt=el("small","req-date",fmt(ms(r)||Date.now())),act=el("div","req-act");
    const det=el("dl","req-det");det.hidden=true;
    Object.entries(r.fields||{}).forEach(([k,v])=>{det.append(el("dt",null,LABEL[k]||k),el("dd",null,String(v)))});
    const vb=el("button","lnk","Details");vb.type="button";vb.addEventListener("click",()=>{det.hidden=!det.hidden;vb.textContent=det.hidden?"Details":"Hide details"});
    act.append(vb);
    if(r.status==="pending"){const c=el("button","lnk warn","Cancel request");c.type="button";c.addEventListener("click",()=>sure(c,"Tap again to cancel",async()=>{try{await db.collection("requests").doc(r.id).update({status:"cancelled"});toast("Request cancelled.")}catch(x){toast(errText(x),true)}}));act.append(c)}
    if(r.status==="cancelled"){const d=el("button","lnk warn","Delete");d.type="button";d.addEventListener("click",()=>sure(d,"Tap again to delete",async()=>{try{await db.collection("requests").doc(r.id).delete();toast("Request deleted.")}catch(x){toast(errText(x),true)}}));act.append(d)}
    li.append(top,sum,dt,act,det);return li;
  }));
}

/* ---------- Start ---------- */
if(configured){
  firebase.initializeApp(cfg);auth=firebase.auth();db=firebase.firestore();auth.languageCode="en";
  auth.onAuthStateChanged(u=>{onUser(u).catch(x=>console.warn(x))});
  handleAction().catch(x=>console.warn("action",x));
}else{
  if(typeof firebase==="undefined")console.warn("Firebase SDK did not load.");
  setState("out");
}
})();