/* Text animations per section. Walang binabago sa effects.js reveal; dagdag lang ito.
   - h2 / h3 ng bawat section: hinahati sa salita (kasama ang <em>), umaangat isa-isa
   - "03 / Today's trips": nagbibilang ang numero
   - mga listahan (trips, steps, FAQ, reviews, trust): lumalabas nang sunod-sunod */
(()=>{
  if(matchMedia("(prefers-reduced-motion: reduce)").matches)return;
  const $$=(s,r=document)=>[...r.querySelectorAll(s)];
  const io=new IntersectionObserver(es=>es.forEach(e=>{
    if(!e.isIntersecting)return;
    io.unobserve(e.target);e.target.classList.add("in");
    if(e.target._count)e.target._count();
  }),{threshold:.2,rootMargin:"0px 0px -8% 0px"});

  /* 1. headlines -> words (buo ang <em>, para hindi mawala ang italic) */
  $$(".head h2,.how h2,.foot-cta h3").forEach(h=>{
    if(h.classList.contains("split")||h.closest(".hero"))return;
    h.setAttribute("aria-label",h.textContent.trim());
    let n=0;
    (function walk(node){
      [...node.childNodes].forEach(c=>{
        if(c.nodeType===3){
          const f=document.createDocumentFragment();
          c.textContent.split(/(\s+)/).forEach(t=>{
            if(!t)return;
            if(/^\s+$/.test(t)){f.append(" ");return}
            const w=document.createElement("span"),i=document.createElement("i");
            w.className="w";w.setAttribute("aria-hidden","true");
            i.style.setProperty("--i",n++);i.textContent=t;w.append(i);f.append(w);
          });
          c.replaceWith(f);
        }else if(c.nodeType===1)walk(c);
      });
    })(h);
    h.classList.add("split");io.observe(h);
  });

  /* 2. section numbers count up: "03 / Today's trips" */
  $$(".head[data-r] .idx,.how[data-r] .idx").forEach(el=>{
    const m=/^(\d{1,2})(\s*\/[\s\S]*)$/.exec(el.textContent.trim());if(!m)return;
    const to=+m[1],len=m[1].length,num=document.createElement("span");
    num.className="num";num.textContent="0".repeat(len);
    el.textContent=m[2];el.prepend(num);
    el._count=()=>{
      const t0=performance.now(),D=700;
      (function f(t){const k=Math.min(1,(t-t0)/D);num.textContent=String(Math.round(to*(1-Math.pow(1-k,3)))).padStart(len,"0");if(k<1)requestAnimationFrame(f)})(t0);
    };
    io.observe(el);
  });

  /* 3. lists */
  $$("#trips,.faq,.voices,.trust-in,#steps").forEach(c=>{
    c.classList.add("rv");
    [...c.children].filter(x=>!x.classList.contains("spine")).forEach((x,i)=>x.style.setProperty("--k",Math.min(i,7)));
    io.observe(c);
  });
})();
