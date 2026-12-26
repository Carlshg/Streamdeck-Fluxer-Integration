"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const {spawn} = require("node:child_process");
const {setTimeout: delay} = require("node:timers/promises");
const {connect} = require("../dev.deckshare.fluxer.sdPlugin/bin/bridge.js");

// Exercise the production UIA methods on controls belonging only to a child process.
// The production executable filter remains unchanged in the shipped installer.
const hosts = process.env.DECKSHARE_TEST_ELECTRON ? ["game-mode passive en","game-mode shield de","partial shield en","checked shield de","game-mode passive message de","game-mode shield message en"] : ["WPF"];
for (const host of hosts) test(host==="WPF" ? "Windows UI Automation invokes the selected WPF controls" :
     host+" monitor, window, stop and cancel leave the simulated game focused",
     {skip: process.platform !== "win32", timeout: 60000}, async t => {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(),"deckshare-fixture-"));
  const file = path.join(temp,"TestBridge.cs");
  const script=fs.readFileSync(path.join(__dirname,"fixture.ps1"),"utf8");
  const logfile=path.join(temp,"fixture.log");
  const options={windowsHide:true,stdio:["ignore","pipe","pipe"]};
  function electron(game) {
    const args = ["--user-data-dir="+path.join(temp,game?"game":"call"),path.join(__dirname,"electron-fixture.cjs")];
    if (!game && host.startsWith("game-mode")) args.unshift("--disable-backgrounding-occluded-windows");
    return spawn(require("electron"),args,{...options,windowsHide:false,env:{
      ...process.env,DECKSHARE_FIXTURE_LOG:logfile,DECKSHARE_FIXTURE_LANG:host.slice(-2),
      DECKSHARE_FIXTURE_SETUP:host.split(" ")[0],DECKSHARE_FIXTURE_MODAL:host.includes("dialog")?"native":"div",DECKSHARE_FIXTURE_GAME:game?"1":"0"
    }});
  }
  let game;
  const ui = host === "WPF"
    ? spawn("powershell.exe",["-NoLogo","-NoProfile","-NonInteractive","-STA","-Command",script],options)
    : electron(false);
  let output="", error="", compiler="";
  const signals=()=>host==="WPF" ? output : (fs.existsSync(logfile) ? fs.readFileSync(logfile,"utf8") : "");
  ui.stdout.on("data", bytes=>{output+=bytes;});
  ui.stderr.on("data", bytes=>{error+=bytes;});
  t.after(async ()=>{
    ui.kill();
    game?.kill();
    await fs.promises.rm(temp,{recursive:true,force:true,maxRetries:8});
  });
  assert.ok(Number.isInteger(ui.pid) && ui.pid>0);
  async function waitFor(message) {
    for (let i=0;i<150 && !signals().includes(message) && ui.exitCode===null;i++) await delay(100);
    assert.ok(signals().includes(message),error || "Missing test window state "+message);
  }
  const original=fs.readFileSync(path.join(__dirname,"../dev.deckshare.fluxer.sdPlugin/bin/WindowsBridge.cs"),"utf8");
  let fixtureSource=original.replace(/foreach \(string name in new string\[\] \{ "Fluxer"[\s\S]*?using \(proc\) pids\.Add\(\(uint\)proc\.Id\);/,
                                       "pids.Add((uint)"+ui.pid+");");
  assert.notEqual(fixtureSource,original);
  // Compare provider behavior on synthetic windows only. No desktop or global input.
  if (host.includes("legacy")) {
    fixtureSource=fixtureSource.replace("private static IClient client;", [
      '[ComImport, Guid("828055ad-355b-4435-86d5-3b51c14a9b1b"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]',
      'private interface ILegacy { void Slot03(); void DoDefaultAction(); }',
      'private static IClient client;'
    ].join("\n")).replace(/object p;\s+if \(item\.Element\.TryGetCurrentPattern[\s\S]*?else return false;/,
      '((ILegacy)target.Pattern(10018)).DoDefaultAction();');
  } else if (host.includes("message")) {
    fixtureSource=fixtureSource.replace("private static IClient client;", [
      '[StructLayout(LayoutKind.Sequential)] private struct Pt { public int x,y; }',
      '[DllImport("user32.dll")] private static extern bool ScreenToClient(IntPtr w, ref Pt p);',
      'private static IClient client;'
    ].join("\n")).replace(/object p;\s+if \(item\.Element\.TryGetCurrentPattern[\s\S]*?else return false;/, [
      'System.Windows.Rect rect = item.Element.Current.BoundingRectangle;',
      'if (!SameOwner(window) || rect.IsEmpty || item.Element.Current.IsOffscreen) return false;',
      'Pt pt = new Pt{x=(int)(rect.Left+rect.Width/2),y=(int)(rect.Top+rect.Height/2)};',
      'if (!ScreenToClient(window,ref pt) || pt.x<0 || pt.y<0) return false;',
      'IntPtr data = new IntPtr((pt.y<<16)|pt.x);',
      'PostMessage(window,0x201,new IntPtr(1),data);',
      'PostMessage(window,0x202,IntPtr.Zero,data);'
    ].join("\n"));
  }
  if (host!=="WPF") {
    const guard = host.includes("shield");
    fixtureSource=fixtureSource.replace("private static bool Press(Item item, bool tab)", [
      '[DllImport("user32.dll")] private static extern int GetWindowLong(IntPtr w,int key);',
      '[DllImport("user32.dll")] private static extern int SetWindowLong(IntPtr w,int key,int style);',
      '[DllImport("user32.dll")] private static extern bool EnableWindow(IntPtr w,bool on);',
      'private static bool Press(Item item, bool tab) {',
      'if (!SameOwner(window)) return false;',
      'int ex=GetWindowLong(window,-20);',
      guard?'EnableWindow(window,false);':'SetWindowLong(window,-20,ex|0x08000000);',
      'try { bool result=DoPress(item,tab); Thread.Sleep(260); return result; }',
      'finally { if (SameOwner(window)) '+(guard?'EnableWindow(window,true);':'SetWindowLong(window,-20,ex);')+' } }',
      'private static bool DoPress(Item item, bool tab)'
    ].join("\n"));
  }
  // Record only synthetic controls from this fixture when diagnosing a Windows test failure.
  const marker = "ControlType type = e.Cached.ControlType;";
  fs.writeFileSync(file,fixtureSource.replace("catch (Exception) {", "catch (Exception ex) { Console.Error.WriteLine(ex.ToString());").replace(marker, marker +
    ' Console.Error.WriteLine(hwnd+" "+type.ProgrammaticName+" "+name+" enabled="+e.Cached.IsEnabled+" offscreen="+e.Cached.IsOffscreen);'));
  if (host.startsWith("checked")) {
    await waitFor("call-open");
    const probe=connect((executable,args,options)=>{
      options.env.DECKSHARE_SOURCE=file;
      return spawn(executable,args,options);
    });
    try {
      let state;
      for (let i=0;i<15;i++) {
        state=await probe.send("scan");
        if (state.kind==="home") break;
        await delay(150);
      }
      assert.equal(state.kind,"home");
    } finally { probe.close(); }
  }
  if (host!=="WPF") {
    await waitFor("call-open");
    assert.match(signals(),new RegExp("call-open "+ui.pid+" visible=true"));
    game=electron(true);
    game.stderr.on("data", bytes=>{error+=bytes;});
    assert.notEqual(game.pid,ui.pid);
  }
  await waitFor("ready");
  if (host!=="WPF") assert.match(signals(),new RegExp("ready "+game.pid+" game=true"));
  const bridge=connect((executable,args,options)=>{
    options.env.DECKSHARE_SOURCE=file;
    const worker=spawn(executable,args,options);
    worker.stderr.on("data", bytes=>{compiler=(compiler+bytes).slice(-1800);});
    return worker;
  });
  t.after(()=>bridge.close());
  function checkFocus(command) {
    if (host!=="WPF") assert.doesNotMatch(signals(),/lost-focus|gained-focus|received-escape/,command+"\n"+signals());
  }
  async function expect(command, expected) {
    const reply=await bridge.send(command);
    checkFocus(command);
    assert.equal(reply.kind,expected,command+" got "+JSON.stringify(reply)+"\n"+compiler+"\n"+error);
    return reply;
  }
  async function until(kind,tab) {
    let v;
    for (let i=0;i<20;i++) {
      v=await bridge.send("scan");
      checkFocus("scan for "+kind);
      if (v.kind===kind && (!tab || (v.tab===tab && v.names.length===2))) return v;
      if (v.kind==="helper") break;
      await delay(150);
    }
    assert.fail("Expected "+kind+" "+(tab || "")+", saw "+JSON.stringify(v)+"\n"+compiler+"\n"+error+"\n"+signals());
  }
  await until("home");
  await expect("open","done");
  const apps=await until("picker","windows");
  assert.deepEqual(apps.names,["Demo editor","Sample slides"]);
  await expect("share","changed");
  await expect("screens","done");
  const screens=await until("picker","screens");
  assert.deepEqual(screens.names,["Monitor 1","Monitor 2"]);
  await expect("arm 1","armed");
  await expect("share","done");
  await until("live");
  assert.match(signals(),/D/);
  await expect("stop","done");
  await until("home");
  await expect("open","done");
  await until("picker");
  await expect("windows","done");
  await until("picker","windows");
  await expect("arm 0","armed");
  await expect("share","done");
  await until("live");
  assert.match(signals(),/A/);
  await expect("stop","done");
  await until("home");
  if (host!=="WPF") {
    await expect("open","done");
    await until("picker","windows");
    await expect("arm 0","armed");
    await expect("cancel","done");
    await until("home");
    await delay(200);
    checkFocus("cancel");
    assert.deepEqual(signals().split("\n").filter(s=>/^[ABCD]$/.test(s)),["D","A"]);
  }
});
