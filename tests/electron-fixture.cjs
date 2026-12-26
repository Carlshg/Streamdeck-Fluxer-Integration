"use strict";
// This process only hosts local buttons. There is no call, media API, or network endpoint.
const {app, BrowserWindow} = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const log = process.env.DECKSHARE_FIXTURE_LOG;
if (!log) throw new Error("Launch from the Windows test suite.");
const signal = value=>fs.appendFileSync(log,value+"\n");
const game = process.env.DECKSHARE_FIXTURE_GAME==="1";
const partial = process.env.DECKSHARE_FIXTURE_SETUP==="partial";
let windowRef;
app.whenReady().then(async () => {
  const view = windowRef = new BrowserWindow({
    ...(game ? {x:10,y:10,width:partial?400:740,height:540} : {x:45,y:45,width:620,height:400}),
    show:false, webPreferences:{sandbox:true, contextIsolation:true, nodeIntegration:false}
  });
  view.webContents.session.setPermissionRequestHandler((_contents, _permission, callback)=>callback(false));
  if (game) {
    await view.loadURL("data:text/html,<style>body{background:rgb(40,70,100)}</style><title>Game</title><p>Keep this window active</p>");
    if (process.env.DECKSHARE_FIXTURE_SETUP==="fullscreen") view.setFullScreen(true);
    view.show();
    view.focus();
    for (let i=0; i<40 && !view.isFocused(); i++) await new Promise(r=>setTimeout(r,50));
    view.on("blur",()=>signal("game-lost-focus"));
    view.webContents.on("before-input-event",(_event,input)=>{
      if (input.key==="Escape") signal("game-received-escape");
    });
    signal("ready "+process.pid+" game="+view.isFocused());
    return;
  }
  view.webContents.on("page-title-updated", (_event,title)=>{
    if (/^[ABCD]$/.test(title)) signal(title);
  });
  await view.loadFile(path.join(__dirname,"electron-fixture.html"),{query:{language:process.env.DECKSHARE_FIXTURE_LANG}});
  view.webContents.on("console-message",(_event, details)=>{if (/^page (hidden|visible)$/.test(details.message)) signal(details.message);});
  view.hookWindowMessage(0x0006, w=>{ if (w.readUInt16LE(0)!==0 && fs.existsSync(log)) signal("call-activated"); });
  view.show();
  view.focus();
  await new Promise(resolve=>setTimeout(resolve,300));
  view.on("focus",()=>signal("call-gained-focus"));
  view.once("blur",()=>{
    setTimeout(async ()=>signal("page "+await view.webContents.executeJavaScript("document.visibilityState")),650);
  });
  if (process.env.DECKSHARE_FIXTURE_SETUP==="minimized") view.minimize();
  if (process.env.DECKSHARE_FIXTURE_SETUP==="layered") view.setOpacity(0.9);
  signal("call-open "+process.pid+" visible="+(view.isVisible() || view.isMinimized()));
});
app.on("window-all-closed",()=>app.quit());
