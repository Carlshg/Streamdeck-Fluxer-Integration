"use strict";
// This process only hosts local buttons. There is no call, media API, or network endpoint.
const {app, BrowserWindow} = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const log = process.env.DECKSHARE_FIXTURE_LOG;
if (!log) throw new Error("Launch from the Windows test suite.");
let windowRef, gameRef;
app.whenReady().then(async () => {
  const view = windowRef = new BrowserWindow({
    width:640, height:420, show:false,
    webPreferences:{sandbox:true, contextIsolation:true, nodeIntegration:false}
  });
  view.webContents.session.setPermissionRequestHandler((_contents, _permission, callback)=>callback(false));
  view.webContents.on("page-title-updated", (_event,title)=>{
    if (/^[ABCD]$/.test(title)) fs.appendFileSync(log,title+"\n");
  });
  await view.loadFile(path.join(__dirname,"electron-fixture.html"),{query:{language:process.env.DECKSHARE_FIXTURE_LANG}});
  // Model joining a call first, then switching to the game.
  view.show();
  view.focus();
  await new Promise(resolve=>setTimeout(resolve,300));
  const signal = value=>fs.appendFileSync(log,value+"\n");
  signal("call-open");
  if (process.env.DECKSHARE_FIXTURE_SETUP==="checked") {
    while(!fs.existsSync(log+".checked")) await new Promise(r=>setTimeout(r,50));
  }

  // Cover the call window and observe even a brief switch away from the simulated game.
  const game = gameRef = new BrowserWindow({
    ...view.getBounds(), show:false,
    webPreferences:{sandbox:true, contextIsolation:true, nodeIntegration:false}
  });
  if (process.env.DECKSHARE_FIXTURE_SETUP==="partial") game.setSize(400,300);
  await game.loadURL("data:text/html,<title>Game</title><p>Keep this window active</p>");
  game.show();
  game.focus();
  for (let i=0; i<40 && !game.isFocused(); i++) await new Promise(r=>setTimeout(r,50));
  game.on("blur",()=>signal("game-lost-focus"));
  view.on("focus",()=>signal("call-gained-focus"));
  game.webContents.on("before-input-event",(_event,input)=>{
    if (input.key==="Escape") signal("game-received-escape");
  });
  signal("ready "+process.pid+" visible="+view.isVisible()+" game="+game.isFocused());
  setTimeout(async ()=>signal("page "+await view.webContents.executeJavaScript("document.visibilityState")),650);
});
app.on("window-all-closed",()=>app.quit());
