/* Mobile keyboard helper.
   - Kapag bumukas ang keyboard: nilalagay ang body.kb at ang --vvh (taas ng natitirang screen) para ang dialog ay kasya sa itaas ng keyboard.
   - Kapag nag-focus sa input: ini-scroll ang field sa gitna para hindi matakpan ng keyboard (pati ang button sa ilalim nito). */
(()=>{
  const d=document,root=d.documentElement,body=d.body,vv=window.visualViewport;
  const isField=el=>!!el&&el.matches&&el.matches('input:not([type=checkbox]):not([type=radio]):not([type=hidden]):not([type=button]):not([type=submit]),textarea,select');
  let base=vv?vv.height:window.innerHeight,kb=false,t;

  const apply=()=>{
    const h=vv?vv.height:window.innerHeight;
    if(!isField(d.activeElement)&&!kb)base=h;          /* walang keyboard: ito ang buong taas */
    const open=isField(d.activeElement)&&base-h>120;                       /* keyboard = nawalan ng >120px at may field na naka-focus */
    if(open){root.style.setProperty('--vvh',Math.round(h)+'px');root.style.setProperty('--vvt',Math.round(vv?vv.offsetTop:0)+'px')}
    else{root.style.removeProperty('--vvh');root.style.removeProperty('--vvt')}
    if(open!==kb){kb=open;body.classList.toggle('kb',open);if(open)reveal()}
  };
  const reveal=()=>{
    clearTimeout(t);
    t=setTimeout(()=>{
      const a=d.activeElement;if(!isField(a))return;
      try{a.scrollIntoView({block:'center',behavior:'smooth'})}catch{a.scrollIntoView()}
    },260);
  };

  d.addEventListener('focusin',e=>{if(isField(e.target)){apply();reveal()}});
  d.addEventListener('focusout',()=>setTimeout(apply,120));
  if(vv){vv.addEventListener('resize',apply);vv.addEventListener('scroll',apply)}
  window.addEventListener('orientationchange',()=>{base=0;setTimeout(()=>{base=vv?vv.height:window.innerHeight;apply()},400)});
  apply();
})();
