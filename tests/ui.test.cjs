"use strict";

const {test} = require("node:test");
const vm = require("node:vm");
const path = require("node:path");
const fs = require("node:fs");
const assert = require("node:assert/strict");
const art = require("../dev.deckshare.fluxer.sdPlugin/bin/art.js");
const sharp = require("sharp");
const ui = path.resolve(__dirname, "../dev.deckshare.fluxer.sdPlugin/ui");

function inspector(tile=false) {
  const elements={}, messages=[];
  let socket;
  const html=fs.readFileSync(path.join(ui,"setup.html"),"utf8");
  for (const match of html.matchAll(/ id="([a-z]+)"/g)) {
    elements[match[1]] = {dataset:{},removeAttribute:()=>{}};
  }
  const mock={
    window:{}, document:{getElementById:id=>elements[id]},
    setTimeout,clearTimeout,WebSocket:class {
      constructor(url) {assert.equal(url,"ws://127.0.0.1:8888"); socket=this;}
      send(data){messages.push(JSON.parse(data));}
    }
  };
  vm.runInNewContext(fs.readFileSync(path.join(ui,"setup.js"),"utf8"),mock);
  const event={action:tile?"dev.deckshare.fluxer.tile":"dev.deckshare.fluxer.open",payload:{settings:{first:"windows"}}};
  mock.window.connectElgatoStreamDeckSocket(8888,"ctx","registerPropertyInspector","{}",JSON.stringify(event));
  socket.onopen();
  return {elements,messages,socket};
}

test("property inspector registers, saves category, and sends a read-only check",()=>{
  const {elements:e,messages,socket} = inspector();
  assert.equal(e.main.hidden,false);
  assert.equal(e.tile.hidden,true);
  assert.equal(e.first.value,"windows");
  e.first.value="screens";
  e.first.onchange();
  e.test.onclick();
  assert.deepEqual(messages.map(x=>x.event),["registerPropertyInspector","setSettings","sendToPlugin"]);
  assert.deepEqual(messages[1].payload,{first:"screens"});
  assert.deepEqual(messages[2].payload,{task:"check"});
  socket.onmessage({data:JSON.stringify({event:"sendToPropertyInspector",payload:{result:"home",model:"Stream Deck Neo",version:"1.1.1"}})});
  assert.match(e.status.textContent,/Ready/);
  assert.match(e.status.textContent,/1\.1\.1.*Stream Deck Neo/);
  assert.equal(e.test.disabled,false);
  socket.onmessage({data:JSON.stringify({event:"sendToPropertyInspector",payload:{result:"minimized"}})});
  assert.match(e.status.textContent,/behind your game/);
  e.shortcut.onclick();
  assert.equal(e.test.disabled,true);
  assert.deepEqual(messages.at(-1).payload,{task:"shortcut"});
  socket.onmessage({data:JSON.stringify({event:"sendToPropertyInspector",payload:{result:"shortcutCreated"}})});
  assert.match(e.status.textContent,/Fluxer \(DeckShare\)/);
  assert.equal(e.shortcut.disabled,false);
  socket.onclose();
  assert.equal(inspector(true).elements.main.hidden,true);
});

test("representative key states render without clipping, including special characters",async()=>{
  const states=[
    {mode:"list",category:"screens",page:0,selected:-1,names:["Screen 1","Screen 2"]},
    {mode:"list",category:"windows",page:0,selected:1,names:["Notes","99% & <b>News</b>","Window 3","MMMMMMMMMM", "超宽屏幕"]},
    {mode:"list",category:"windows",page:0,selected:-1,names:Array(44).fill("Web Browser")},
    {mode:"list",category:"windows",page:0,selected:-1,names:["OBS Studio","Very very long label", "Élément", "Window 4", "Other"]},
    ...Object.keys(art.errorMessages).map(code=>({mode:"error",code})),
    ...["live","idle","check","success"].map(mode=>({mode}))
  ];
  const svgs = [...new Set(states.flatMap(m=>art.draw(m)))];
  for (const svg of svgs) {
    await sharp(Buffer.from(svg)).png().toBuffer();
    const lines=svg.match(/<text .+?<\/text>/g);
    if (!lines) continue;
    const pixels=await sharp(Buffer.from(art.svg(lines.join("")))).ensureAlpha().raw().toBuffer();
    for(let i=0;i<144;i++) for(const j of [0,1,2,141,142,143]) {
      assert.equal(pixels[(i*144+j)*4+3],0,lines.join(""));
      assert.equal(pixels[(j*144+i)*4+3],0,lines.join(""));
    }
  }
  console.log("Verified "+svgs.length+" key images.");
});
