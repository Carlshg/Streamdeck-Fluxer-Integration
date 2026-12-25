"use strict";

const byId=id=>document.getElementById(id);
const dialog=document.querySelector("dialog");
const call=byId("call");
const german=new URLSearchParams(location.search).get("language")==="de";
const words=german
  ? ["Bildschirm teilen","Bildschirmfreigabe beenden","Anwendungen","Gesamter Bildschirm","Bildschirm teilen"]
  : ["Share your screen","End screen share","Applications","Entire screen","Share screen"];
function setLive(live){
  call.setAttribute("aria-label",words[Number(live)]);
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
  if (call.getAttribute("aria-pressed")==="true") setLive(false);
  else { tab(false);dialog.showModal(); }
};
