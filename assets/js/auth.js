/* Accounts (Firebase Auth + Firestore, compat SDK).
   - Sign up / Log in / Google / Forgot password / Email verification
   - Gmail lang ang tinatanggap (sinusuri rin sa firestore.rules, hindi lang dito)
   - Services ay para sa naka-login at verified lang
   - My account: profile (edit) + My requests (read, cancel, delete, filter)
   Password reset / email verify links ay dito na rin binubuksan (hindi na sa firebaseapp.com page).
   Nav dropdown (My account, My requests, Change password, Log out).
   Hiwalay na file. Ang main.js ay tatawag lang sa window.Barra.saveRequest(form). */
(()=>{
const $=(s,r=document)=>r.querySelector(s),$$=(s,r=document)=>[...r.querySelectorAll(s)];
const cfg=typeof FIREBASE_CONFIG!=="undefined"?FIREBASE_CONFIG:{};
const configured=typeof firebase!=="undefined"&&!!cfg.apiKey&&!/PASTE/.test(cfg.apiKey);
let auth=null,db=null;
const S={state:"loading",user:null,profile:null,reqs:[],filter:"all",pending:"",unsub:null,signingUp:false};
const root=document.documentElement,body=document.body;

const dlg=$("#authDlg"),authBtn=$("#authBtn"),gate=$("#svGate"),vbox=$("#svVerify"),app=$("#svApp"),acct=$("#account");
const fSignup=$("#fSignup"),fLogin=$("#fLogin"),fReset=$("#fReset"),fProfile=$("#fProfile");
if(!dlg||!fSignup)return;

/* ---------- small helpers ---------- */
let tt;
const toast=(t,err)=>{const e=$("#toast");if(!e)return;e.textContent=t;e.className="toast show"+(err?" err":"");clearTimeout(tt);tt=setTimeout(()=>e.classList.remove("show"),5200)};
const go=el=>{if(!el)return;if(body.classList.contains("page-account")&&!acct.contains(el))showAccount(false);window.__stopSmooth&&window.__stopSmooth();const nv=$("#nav");scrollTo({top:el.getBoundingClientRect().top+scrollY-(nv?nv.offsetHeight:70)-18,behavior:"smooth"})};
const busy=(b,on)=>{if(!b)return;b.disabled=on;b.classList.toggle("busy",on)};
const first=n=>(n||"").trim().split(/\s+/)[0]||"";
const el=(tag,cls,text)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(text!=null)e.textContent=text;return e};

/* ---------- validation ---------- */
const GMAIL=/^[a-z0-9]([a-z0-9]|\.(?!\.)){4,28}[a-z0-9]@gmail\.com$/i;   /* 6-30 characters bago ang @gmail.com, walang "+" */
const NAME=/^\p{L}[\p{L} .'-]{1,59}$/u;
const PW={len:p=>p.length>=8&&p.length<=64,up:p=>/[A-Z]/.test(p),low:p=>/[a-z]/.test(p),num:p=>/\d/.test(p)};
const pwOk=p=>Object.values(PW).every(f=>f(p));
const MSG_GMAIL="Please use your Gmail address, like name@gmail.com. Other email providers are not accepted.";

const fe=(f,name,msg)=>{const s=$('.fe[data-for="'+name+'"]',f),i=$('[name="'+name+'"]',f);if(s)s.textContent=msg||"";if(i)i.setAttribute("aria-invalid",msg?"true":"false");return !msg};
const fm=(f,msg,ok)=>{const m=$(".af-msg",f);if(!m)return;m.textContent=msg||"";m.className="af-msg"+(msg?(ok?" ok":" err"):"")};
const clearForm=f=>{$$(".fe",f).forEach(s=>s.textContent="");$$("[aria-invalid]",f).forEach(i=>i.removeAttribute("aria-invalid"));fm(f,"")};
const focusFirstBad=f=>{const i=$('[aria-invalid="true"]',f);i&&i.focus()};

const errText=e=>{
  const c=(e&&e.code)||"";
  return ({
    "auth/email-already-in-use":"This Gmail is already registered. Please log in instead.",
    "auth/invalid-email":MSG_GMAIL,
    "auth/weak-password":"That password is too weak. Use at least 8 characters with upper and lower case letters and a number.",
    "auth/invalid-credential":"Incorrect email or password.",
    "auth/wrong-password":"Incorrect email or password.",
    "auth/user-not-found":"Incorrect email or password.",
    "auth/invalid-login-credentials":"Incorrect email or password.",
    "auth/user-disabled":"This account has been disabled. Please contact us.",
    "auth/too-many-requests":"Too many attempts. Please wait a few minutes and try again.",
    "auth/network-request-failed":"No internet connection. Please check it and try again.",
    "auth/operation-not-allowed":"This sign-in method is not turned on in Firebase yet (Authentication > Sign-in method).",
    "auth/unauthorized-domain":"This website address is not allowed yet. Add it in Firebase: Authentication > Settings > Authorized domains.",
    "auth/expired-action-code":"This link has expired. Please ask for a new one.",
    "auth/invalid-action-code":"This link is invalid or was already used. Please ask for a new one.",
    "auth/requires-recent-login":"For your safety, please log in again and then retry.",
    "auth/popup-closed-by-user":"The Google window was closed. Please try again.",
    "auth/cancelled-popup-request":"The Google window was closed. Please try again.",
    "auth/provider-already-linked":"This account already has a password. Use Change password instead.",
    "auth/credential-already-in-use":"That Gmail is already linked to another account.",
    "auth/popup-blocked":"Your browser blocked the Google window. Allow pop-ups and try again.",
    "permission-denied":"You do not have permission to do that. Please log in again."
  })[c]||("Something went wrong"+(c?" ("+c+")":"")+". Please try again.");
};
const needReady=f=>{
  if(configured)return true;
  const t="Accounts are not set up yet. Add your Firebase config in assets/js/firebase-config.js.";
  f?fm(f,t):toast(t,true);return false;
};

/* ---------- dialog ---------- */
const fNewPw=$("#fNewPw"),fChange=$("#fChange"),fDelete=$("#fDelete"),fSetPw=$("#fSetPw");
const views={signup:fSignup,login:fLogin,reset:fReset,done:$("#adDone"),newpw:fNewPw,bad:$("#npBad"),change:fChange,delete:fDelete,setpw:fSetPw};
const tabsBar=$(".ad-tabs",dlg),note=$("#adNote");
function show(tab){
  Object.entries(views).forEach(([k,v])=>v.hidden=k!==tab);
  tabsBar.hidden=!(tab==="signup"||tab==="login");
  $$("[data-adtab]",dlg).forEach(b=>{const on=b.dataset.adtab===tab;b.classList.toggle("on",on);b.setAttribute("aria-selected",on)});
  $("#adTitle").textContent={signup:"Create your account",login:"Welcome back",reset:"Reset your password",done:"Check your Gmail",newpw:"Choose a new password",bad:"Link problem",change:"Change password",delete:"Delete account",setpw:"Set a password"}[tab];
  const g=$(".ad-g",dlg);if(g)g.hidden=!(tab==="signup"||tab==="login");
}
function openAuth(tab,msg){
  [fSignup,fLogin,fReset,fNewPw,fChange,fDelete,fSetPw].forEach(clearForm);
  note.hidden=!msg;note.textContent=msg||"";
  show(tab||"signup");
  if(!dlg.open){dlg.showModal?dlg.showModal():dlg.setAttribute("open","");body.classList.add("lock")}
  setTimeout(()=>{const i=$("input:not([type=hidden]):not([type=checkbox])",views[tab||"signup"]);i&&i.focus({preventScroll:true})},60);
}
dlg.addEventListener("close",()=>body.classList.remove("lock"));
dlg.addEventListener("click",e=>{if(e.target===dlg)dlg.close()});
$(".ad-x",dlg).addEventListener("click",()=>dlg.close());
$$("[data-adtab]",dlg).forEach(b=>b.addEventListener("click",()=>{[fSignup,fLogin].forEach(clearForm);show(b.dataset.adtab)}));
$$("[data-adgo]",dlg).forEach(b=>b.addEventListener("click",()=>{clearForm(fLogin);clearForm(fReset);show(b.dataset.adgo)}));
$$("[data-auth]").forEach(b=>b.addEventListener("click",e=>{e.preventDefault();openAuth(b.dataset.auth==="login"?"login":"signup")}));

/* show / hide password */
$$(".eye",dlg).forEach(b=>b.addEventListener("click",()=>{const i=$("input",b.parentElement),on=i.type==="password";i.type=on?"text":"password";b.textContent=on?"Hide":"Show";b.setAttribute("aria-label",on?"Hide password":"Show password")}));

/* live password checklist */
const liveRules=f=>{const i=$('[name="password"]',f),r=()=>$$(".pw-rules li",f).forEach(li=>li.classList.toggle("ok",PW[li.dataset.r](i.value)));i.addEventListener("input",r);return r};
const pwLive=liveRules(fSignup),npLive=liveRules(fNewPw),cpLive=liveRules(fChange),spLive=liveRules(fSetPw);
[fSignup,fLogin,fReset,fNewPw,fChange,fDelete,fSetPw,fProfile].forEach(f=>f&&$$("input",f).forEach(i=>i.addEventListener("input",()=>{if(i.name)fe(f,i.name,"")})));

/* ---------- Sign up ---------- */
fSignup.addEventListener("submit",async e=>{
  e.preventDefault();const f=fSignup,btn=$("button[type=submit]",f);clearForm(f);
  const name=f.elements.name.value.trim().replace(/\s+/g," "),email=f.elements.email.value.trim().toLowerCase(),pass=f.elements.password.value,conf=f.elements.confirm.value,phoneIn=$(".ph-in",f),phone=f.elements.phone.value;
  let ok=true;
  if(!name)ok=fe(f,"name","Please enter your full name.")&&ok;
  else if(!NAME.test(name))ok=fe(f,"name","Use letters only (2 to 60 characters).")&&ok;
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
    const cred=await auth.createUserWithEmailAndPassword(email,pass);
    await cred.user.updateProfile({displayName:name}).catch(()=>{});
    try{await createProfile(cred.user,{name,phone})}catch(x){console.warn("profile",x)}
    let sent=true;try{await cred.user.sendEmailVerification()}catch(x){sent=false;console.warn("verify",x)}
    S.signingUp=false;await onUser(auth.currentUser);
    $("#adMail").textContent=email;
    $("#adSentErr").hidden=sent;
    f.reset();pwLive();show("done");
  }catch(x){
    S.signingUp=false;
    if(x&&x.code==="auth/email-already-in-use")fe(f,"email",errText(x));else fm(f,errText(x));
    focusFirstBad(f);
  }finally{S.signingUp=false;busy(btn,false)}
});
$("#adDoneBtn").addEventListener("click",()=>{dlg.close();setTimeout(()=>go(S.state==="in"?$("#svApp"):vbox),150)});

/* ---------- Log in ---------- */
fLogin.addEventListener("submit",async e=>{
  e.preventDefault();const f=fLogin,btn=$("button[type=submit]",f);clearForm(f);
  const email=f.elements.email.value.trim().toLowerCase(),pass=f.elements.password.value;let ok=true;
  if(!email)ok=fe(f,"email","Please enter your Gmail.")&&ok;
  else if(!GMAIL.test(email))ok=fe(f,"email",MSG_GMAIL)&&ok;
  if(!pass)ok=fe(f,"password","Please enter your password.")&&ok;
  if(!ok){focusFirstBad(f);return}
  if(!needReady(f))return;
  busy(btn,true);
  try{
    await auth.signInWithEmailAndPassword(email,pass);
    f.reset();dlg.close();
  }catch(x){fm(f,errText(x))}
  finally{busy(btn,false)}
});

/* ---------- Google ---------- */
$$(".gbtn",dlg).forEach(b=>b.addEventListener("click",async()=>{
  const f=!fSignup.hidden?fSignup:fLogin;if(!needReady(f))return;
  busy(b,true);
  try{await auth.signInWithPopup(new firebase.auth.GoogleAuthProvider());dlg.close()}
  catch(x){if(!/popup-closed|cancelled-popup/.test((x&&x.code)||""))fm(f,errText(x))}
  finally{busy(b,false)}
}));

/* ---------- Forgot password ---------- */
fReset.addEventListener("submit",async e=>{
  e.preventDefault();const f=fReset,btn=$("button[type=submit]",f);clearForm(f);
  const email=f.elements.email.value.trim().toLowerCase();
  if(!GMAIL.test(email)){fe(f,"email",email?MSG_GMAIL:"Please enter your Gmail.");focusFirstBad(f);return}
  if(!needReady(f))return;
  busy(btn,true);
  try{await auth.sendPasswordResetEmail(email);fm(f,"If this Gmail has an account, a reset link is on its way. Check your inbox and spam folder.",true)}
  catch(x){/* hindi sinasabi kung may account o wala */fm(f,(x&&x.code==="auth/network-request-failed")?errText(x):"If this Gmail has an account, a reset link is on its way. Check your inbox and spam folder.",!(x&&x.code==="auth/network-request-failed"))}
  finally{busy(btn,false)}
});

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
    fLogin.elements.email.value=mail;setTimeout(()=>fLogin.elements.password.focus(),120);
  }catch(x){
    const c=(x&&x.code)||"";
    if(c==="auth/expired-action-code"||c==="auth/invalid-action-code")badLink(errText(x));
    else{fm(f,errText(x));focusFirstBad(f)}
  }finally{busy(btn,false)}
});

/* Firebase email links: ?mode=resetPassword|verifyEmail&oobCode=...
   Kailangan itakda sa Firebase console: Authentication > Templates > (Password reset / Email verification) > Customize action URL = link ng website mo. */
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
        toast("Gmail verified. Welcome!");go($("#svApp"))
      }else openAuth("login","Your Gmail is verified. Log in to continue.");
    }catch(x){toast(errText(x),true)}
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
    f.reset();cpLive();dlg.close();toast("Password changed.");
  }catch(x){
    if(/invalid-credential|wrong-password|invalid-login/.test((x&&x.code)||""))fe(f,"current","Current password is incorrect.");
    else fm(f,errText(x));
    focusFirstBad(f);
  }finally{busy(btn,false)}
});
/* ---------- Delete account (soft delete: naka-mark lang sa Firestore, hindi binubura) ---------- */
function openDelete(){
  const u=auth&&auth.currentUser;if(!u)return;
  const hasPw=u.providerData.some(p=>p.providerId==="password");
  fDelete.reset();clearForm(fDelete);
  $("#dlPw").hidden=!hasPw;$("#dlGoogle").hidden=hasPw;
  openAuth("delete");
}
fDelete.addEventListener("submit",async e=>{
  e.preventDefault();const f=fDelete,btn=$("button[type=submit]",f);clearForm(f);
  const u=auth.currentUser,hasPw=u&&u.providerData.some(p=>p.providerId==="password"),cur=f.elements.current.value;let ok=true;
  if(hasPw&&!cur)ok=fe(f,"current","Please enter your password.")&&ok;
  if(!f.elements.agree.checked)ok=fe(f,"agree","Please tick the box to continue.")&&ok;
  if(!ok){focusFirstBad(f);return}
  if(!needReady(f))return;
  busy(btn,true);
  try{
    if(hasPw)await u.reauthenticateWithCredential(firebase.auth.EmailAuthProvider.credential(u.email,cur));
    else await u.reauthenticateWithPopup(new firebase.auth.GoogleAuthProvider());
    await db.collection("users").doc(u.uid).update({deleted:true,deletedAt:TS()});   /* mark muna, bago burahin ang login */
    await u.delete();
    f.reset();dlg.close();toast("Your account was deleted.");
  }catch(x){
    if(/invalid-credential|wrong-password|invalid-login/.test((x&&x.code)||""))fe(f,"current","Password is incorrect.");
    else fm(f,errText(x));
    focusFirstBad(f);
  }finally{busy(btn,false)}
});
$("#delBtn").addEventListener("click",openDelete);

const sendLink=async(b,f)=>{
  busy(b,true);
  try{await auth.sendPasswordResetEmail(auth.currentUser.email);fm(f,"We sent a link to "+auth.currentUser.email+". Open it to set a new password.",true)}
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
    f.reset();spLive();dlg.close();refreshPwLabels();toast("Password set. You can now log in with Google or with your Gmail and password.");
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
const createProfile=(u,x)=>db.collection("users").doc(u.uid).set({name:(x.name||u.displayName||(u.email||"").split("@")[0]).slice(0,60),email:(u.email||"").toLowerCase(),phone:x.phone||"",role:"member",createdAt:TS()});
async function loadProfile(u){
  const ref=db.collection("users").doc(u.uid),s=await ref.get();
  if(!s.exists){await createProfile(u,{});S.profile=(await ref.get()).data()}else S.profile=s.data();
}

/* ---------- State ---------- */
async function onUser(u){
  if(S.signingUp)return;
  S.user=u;
  if(!u){stopReqs();S.profile=null;S.reqs=[];return setState("out")}
  if(!/@gmail\.com$/i.test(u.email||"")){await auth.signOut();toast("Only Gmail accounts can be used on this website.",true);return}
  try{await loadProfile(u)}catch(x){console.warn("profile",x);S.profile=S.profile||{name:u.displayName||"",email:u.email,phone:"",createdAt:null}}
  if(S.profile&&S.profile.deleted){await auth.signOut();toast("This account was deleted.",true);return}
  if(!u.emailVerified){stopReqs();return setState("unverified")}
  setState("in");listenReqs();
}
function setState(st){
  S.state=st;root.dataset.auth=st;
  const out=st==="out"||st==="loading";
  gate.hidden=true;vbox.hidden=st!=="unverified";app.hidden=st!=="in";
  if(st==="in"&&location.hash==="#account")body.classList.add("page-account");
  if(st!=="in")body.classList.remove("page-account");
  acct.hidden=!(st==="in"&&body.classList.contains("page-account"));
  const name=(S.profile&&S.profile.name)||(S.user&&S.user.displayName)||"";
  authBtn.textContent=out?"Log in":(first(name)?"Hi, "+first(name):"My account");
  authBtn.classList.toggle("in",!out);
  umSet(false);
  $("#umName").textContent=name||"My account";$("#umMail").textContent=(S.user&&S.user.email)||"";
  $$("[data-um=account],[data-um=requests]",umPop).forEach(b=>b.hidden=st!=="in");
  $("[data-um=verify]",umPop).hidden=st!=="unverified";
  refreshPwLabels();
  if(st==="unverified")$("#vMail").textContent=S.user.email;
  if(st==="in"){renderProfile();fill();renderReqs();
    if(S.pending){const t=S.pending;S.pending="";setTimeout(()=>{const c=$('.card[data-open="'+t+'"]');c&&c.click()},250)}}
}
/* ---------- My account = sariling page (ibang screen, hindi kasama ang home sections) ---------- */
function showAccount(on){
  body.classList.toggle("page-account",on);
  acct.hidden=!(on&&S.state==="in");
  if(on){window.__stopSmooth&&window.__stopSmooth();scrollTo(0,0)}
  else{
    if(location.hash==="#account")history.replaceState(null,"",location.pathname+location.search);
    requestAnimationFrame(()=>dispatchEvent(new Event("resize")));   /* para ma-resize ulit ang mapa at road */
  }
}
function openAccount(sec){
  if(S.state!=="in")return;
  if(location.hash!=="#account")history.pushState(null,"","#account");
  showAccount(true);
  if(sec)setTimeout(()=>go($(sec)),60);
}
addEventListener("hashchange",()=>{if(location.hash==="#account"){if(S.state==="in")showAccount(true)}else if(body.classList.contains("page-account"))showAccount(false)});
/* kahit anong link papunta sa ibang section: lumabas muna sa account page */
document.addEventListener("click",e=>{
  if(!body.classList.contains("page-account"))return;
  const a=e.target.closest('a[href^="#"]');if(!a)return;
  const h=a.getAttribute("href");if(h==="#account"||h.length<2)return;
  if(h==="#top"||document.querySelector(h)&&!acct.contains(document.querySelector(h)))showAccount(false);
},true);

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
  if(a==="account")openAccount();
  else if(a==="requests")openAccount("#myReqs");
  else if(a==="verify")go(vbox);
  else if(a==="password")openChange();
  else if(a==="logout")logout();
});
$("#chpwBtn").addEventListener("click",openChange);

/* logged-out visitors who press any "Rent a bus" / "Start a conversation" button */
document.addEventListener("click",e=>{
  const t=e.target.closest("[data-open]");if(!t||S.state==="in")return;
  e.preventDefault();e.stopImmediatePropagation();
  if(S.state==="unverified"){toast("Please verify your Gmail first.",true);go(vbox);return}
  S.pending=t.dataset.open;
  openAuth("login","Log in or create a free account to use our services.");
},true);

/* ---------- Verify email ---------- */
$("#vDone").addEventListener("click",async e=>{
  const b=e.currentTarget;busy(b,true);
  try{await auth.currentUser.reload();await auth.currentUser.getIdToken(true);
    if(auth.currentUser.emailVerified){await onUser(auth.currentUser);toast("Gmail verified. Welcome!");go($("#svApp"))}
    else toast("Not verified yet. Open the link we sent to your Gmail first.",true)}
  catch(x){toast(errText(x),true)}finally{busy(b,false)}
});
let cool=0;
$("#vResend").addEventListener("click",async e=>{
  const b=e.currentTarget;if(Date.now()<cool)return;busy(b,true);
  try{await auth.currentUser.sendEmailVerification();toast("Verification email sent. Check your inbox and spam folder.");
    cool=Date.now()+60000;let n=60;const o="Resend email",iv=setInterval(()=>{n--;b.textContent=n>0?"Resend in "+n+"s":o;if(n<=0){clearInterval(iv);b.disabled=false}},1000);b.disabled=true;b.textContent="Resend in 60s"}
  catch(x){toast(errText(x),true);busy(b,false)}
});
[$("#vOut"),$("#logoutBtn")].forEach(b=>b&&b.addEventListener("click",logout));
async function logout(){
  try{await auth.signOut();$$("form[data-form]").forEach(f=>f.reset());S.pending="";toast("You are logged out.");go($("#services"))}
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
  $("#acName").textContent=first(n)||"there";
  $("#acAv").textContent=(n.trim()[0]||"B").toUpperCase();
  fProfile.elements.name.value=n;fProfile.elements.email.value=(S.user&&S.user.email)||"";
  const ph=$(".ph-in",fProfile);ph.value=(p.phone||"").replace(/^\+63\s*/,"");ph.dispatchEvent(new Event("input",{bubbles:true}));
  const d=p.createdAt&&p.createdAt.toDate?p.createdAt.toDate():null;
  $("#acSince").textContent=d?d.toLocaleDateString("en-PH",{year:"numeric",month:"long",day:"numeric"}):"Today";
}
fProfile.addEventListener("submit",async e=>{
  e.preventDefault();const f=fProfile,btn=$("button[type=submit]",f);clearForm(f);
  const name=f.elements.name.value.trim().replace(/\s+/g," "),ph=$(".ph-in",f),phone=f.elements.phone.value;let ok=true;
  if(!NAME.test(name))ok=fe(f,"name","Use letters only (2 to 60 characters).")&&ok;
  if(!ph.checkValidity())ok=fe(f,"phone",ph.validationMessage)&&ok;
  if(!ok){focusFirstBad(f);return}
  busy(btn,true);
  try{
    await db.collection("users").doc(S.user.uid).update({name,phone});
    await auth.currentUser.updateProfile({displayName:name}).catch(()=>{});
    S.profile={...S.profile,name,phone};
    $$("form[data-form] [name=name]").forEach(i=>i.value=name);
    renderProfile();setState("in");fm(f,"Saved.",true);toast("Profile updated.");
  }catch(x){fm(f,errText(x))}finally{busy(btn,false)}
});

/* ---------- Requests (Create / Read / Update / Delete) ---------- */
const TYPES={rental:"Bus rental",complaint:"Complaint",lost:"Lost and found",feedback:"Feedback"};
const LABEL={name:"Name",email:"Email",phone:"Phone",date:"Date",route:"Route",passengers:"Passengers",details:"Details",bus:"Bus number",when:"Incident date and time",item:"Item",rating:"Rating (stars)",message:"Feedback"};
const STATUS={pending:"Pending",received:"Received",done:"Done",cancelled:"Cancelled"};
const cut=(s,n)=>{s=String(s||"").replace(/\s+/g," ").trim();return s.length>n?s.slice(0,n-1)+"…":s};

async function saveRequest(f){
  if(!db||!S.user||S.state!=="in")throw "please log in first";
  const type=f.dataset.form,fd={};
  new FormData(f).forEach((v,k)=>{v=String(v).trim();if(v&&k!=="_subject"&&k!=="access_key")fd[k]=v.slice(0,1500)});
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
window.Barra={active:()=>S.state==="in"&&!!db,saveRequest};

function listenReqs(){
  stopReqs();
  S.unsub=db.collection("requests").where("uid","==",S.user.uid).onSnapshot(snap=>{
    S.reqs=snap.docs.map(d=>({id:d.id,...d.data({serverTimestamps:"estimate"})})).sort((a,b)=>ms(b)-ms(a));
    renderReqs();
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
  if(!rows.length){list.replaceChildren(el("li","req-empty",S.reqs.length?"No requests in this category.":"You have not sent any request yet. Choose a service on the home page and it will show up here."));return}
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

/* ---------- Staff dashboard (mockup lang, hindi gumagana) ---------- */
const sd=$("#staffDlg");
if(sd){
  $$("[data-staff]").forEach(a=>a.addEventListener("click",e=>{e.preventDefault();sd.showModal?sd.showModal():sd.setAttribute("open","");body.classList.add("lock")}));
  $(".ad-x",sd).addEventListener("click",()=>sd.close());
  sd.addEventListener("close",()=>body.classList.remove("lock"));
  sd.addEventListener("click",e=>{if(e.target===sd)sd.close()});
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