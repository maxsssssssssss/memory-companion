import { useLayoutEffect, useRef, type RefObject } from "react";

type Strip = {x:number; width:number; scroll:number};
type Row = {y:number; height:number; strip:number};

// The selected row and letter have distinct lifetimes on phones. Carry only the
// strip and the visible baseline across the product's existing history pair.
export function useIndexPaper(root: RefObject<HTMLElement|null>, anchor:RefObject<Row|null>,
  key:string|undefined, filter:string, detail:boolean, compact:boolean, ready:boolean, source:boolean) {
  const last = useRef<{key?:string; filter:string; detail:boolean; compact:boolean; strip?:Strip} | null>(null);
  useLayoutEffect(()=>{
    const el=root.current;
    if (!el || !ready || source) return;
    const active = el.querySelector<HTMLElement>(".ix-filters [aria-pressed=true]");
    const box = active?.getBoundingClientRect();
    const scroll = active?.parentElement?.scrollLeft ?? 0;
    const prev = last.current;
    last.current={key,filter,detail,compact,strip:box && {x:box.x,width:box.width,scroll}};
    if (!prev || prev.compact!==compact || !el.animate || !window.matchMedia ||
        document.documentElement.hasAttribute("data-arriving")) return;
    const pref=matchMedia("(prefers-reduced-motion:reduce), (forced-colors:active)");
    if (pref.matches) return;
    const animations:Animation[]=[];
    const ease = "cubic-bezier(.2,.75,.25,1)";
    const play = (node:Element|null, frames:Keyframe[], duration:number, pseudoElement?:string) => {
      if (!node) return;
      try { animations.push(node.animate(frames,{duration,easing:ease,pseudoElement})); } catch { /* Static controls stay usable. */ }
    };
    if (prev.filter !== filter && active && box && prev.strip) {
      const delta=prev.strip.x-box.x;
      if (scroll===prev.strip.scroll && Math.abs(delta)<innerWidth*.55) play(active,[
        {transformOrigin:"left",transform:"translateX("+delta+"px) scaleX("+prev.strip.width/box.width+")"},
        {transformOrigin:"left",transform:"none"}],148,"::after");
    }
    if (compact && anchor.current && detail!==prev.detail) {
      const letter=el.querySelector<HTMLElement>(".ix-letter");
      const button=el.querySelector<HTMLElement>(".ix-select[aria-current]");
      const row=anchor.current;
      if (detail && letter) {
        const r=letter.getBoundingClientRect();
        const y=Math.min(r.height-row.height,Math.max(0,row.y-r.y));
        const origin="inset("+Math.max(0,y)+"px 0 "+Math.max(0,r.height-y-row.height)+"px 0 round 12px)";
        play(letter,[{clipPath:origin},{clipPath:"inset(-18px -14px -24px -16px round 12px)"}],225);
      } else if (button) {
        const row=button.parentElement!;
        play(row,[{transform:"translateY(-5px)"},{transform:"none"}],185);
        play(row,[{transform:"scaleY(1.28)",backgroundColor:"#fff3ed"},{transform:"none"}],185,"::before");
      }
    } else if (!compact && prev.key && prev.key!==key && key) {
      // One reading group. Neither the sheet nor the index rows move.
      for (const node of el.querySelectorAll(".ix-letter > :not(.ix-stock,.ix-liner,.ix-curl)")) {
        play(node,[{opacity:.22,translate:"0 5px"},{opacity:1,translate:"0 0"}],158);
      }
    }
    if (!animations.length) return;
    const controller=new AbortController();
    const clear=()=>{controller.abort();animations.forEach(a=>a.cancel());};
    for (const type of ["wheel","pointerdown","touchmove","pagehide","keydown","resize","visibilitychange"]) {
      window.addEventListener(type,clear,{capture:true,passive:true,signal:controller.signal});
    }
    pref.addEventListener("change",clear,{signal:controller.signal});
    void Promise.allSettled(animations.map(a=>a.finished)).then(clear);
    return clear;
  },[root,anchor,key,filter,detail,compact,ready,source]);
}
