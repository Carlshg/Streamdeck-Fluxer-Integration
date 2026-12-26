"use strict";

const byId=id=>document.getElementById(id);
let dialog=document.querySelector("dialog");
if (new URLSearchParams(location.search).get("modal")==="div") {
  const panel=document.createElement("div");
  panel.setAttribute("role","dialog");
  panel.setAttribute("aria-modal","true");
  panel.hidden=true;
  panel.append(...dialog.childNodes);
  dialog.replaceWith(panel);
  panel.close=()=>{panel.hidden=true;call.inert=false;};
  panel.showModal=()=>{panel.hidden=false;call.inert=true;byId("apps").focus();};
  window.addEventListener("keydown",event=>{if(event.key==="Escape") panel.close();});
  // Fluxer's focus manager places an accessible Dismiss control on either side of the panel.
  for (const edge of ["prepend","append"]) {
    const dismiss=document.createElement("button");
    dismiss.textContent="Dismiss";
    dismiss.tabIndex=-1;
    dismiss.onclick=panel.close;
    panel[edge](dismiss);
  }
  dialog=panel;
}
const call=byId("call");
const german=new URLSearchParams(location.search).get("language")==="de";
const words=german
  ? ["Bildschirm teilen","Bildschirmfreigabe beenden","Anwendungen","Gesamter Bildschirm","Bildschirm teilen"]
  : ["Share your screen","End screen share","Applications","Entire screen","Share screen"];
let sidebar=false;
function setLive(live){
  const menuLabel=german?"Bildschirmfreigabe konfigurieren oder beenden":"Configure or end screen share";
  call.setAttribute("aria-label",live && sidebar ? menuLabel : words[Number(live)]);
  call.setAttribute("aria-pressed",String(live));
  call.textContent=live?"Live":"Ready";
}
function tab(display){
  byId("apps").setAttribute("aria-selected",String(!display));
  byId("displays").setAttribute("aria-selected",String(display));
  const names=display?["Monitor 1","Monitor 2"]:["Demo editor","Sample slides"];
  byId("grid").replaceChildren(...names.map((name,index)=>{
    const card=document.createElement("button");
    card.setAttribute("aria-label",words[4]+": "+name);
    card.textContent=name;
    card.onclick=()=>{
      document.title=(display?"CD":"AB")[index];
      dialog.close();
      sidebar=!display;
      setLive(true);
    };
    return card;
  }));
}
setLive(false);
byId("apps").textContent=words[2];
byId("displays").textContent=words[3];
byId("apps").onclick=()=>tab(false);
byId("displays").onclick=()=>tab(true);
call.onclick=()=>{
  if (call.getAttribute("aria-pressed")==="true" && sidebar) {
    const menu=document.createElement("div");
    menu.setAttribute("role","menu");
    const stop=document.createElement("button");
    stop.setAttribute("role","menuitem");
    stop.textContent=german?"Streaming beenden":"Stop streaming";
    stop.onclick=()=>{ menu.remove();setLive(false); };
    menu.appendChild(stop);
    document.body.appendChild(menu);
  } else if (call.getAttribute("aria-pressed")==="true") setLive(false);
  else { tab(false);dialog.showModal(); }
};
