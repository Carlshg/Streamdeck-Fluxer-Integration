"use strict";
// This process only hosts local buttons. There is no call, media API, or network endpoint.
const {app, BrowserWindow} = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const log = process.env.DECKSHARE_FIXTURE_LOG;
if (!log) throw new Error("Launch from the Windows test suite.");
let windowRef;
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
  view.show();
  view.focus();
  fs.appendFileSync(log,"ready "+process.pid+" visible="+view.isVisible()+"\n");
});
app.on("window-all-closed",()=>app.quit());
