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
const hosts = process.env.DECKSHARE_TEST_ELECTRON ? ["covered en","fullscreen de","checked en","game-mode en","partial de","minimized en","layered en"] : ["WPF"];
for (const host of hosts) test(host==="WPF" ? "Windows UI Automation invokes the selected WPF controls" :
     /^(minimized|layered)/.test(host) ? host+" unsupported window is left untouched" :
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
      DECKSHARE_FIXTURE_SETUP:host.split(" ")[0],DECKSHARE_FIXTURE_GAME:game?"1":"0"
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
  // Sandbox the shortcut operation to the child process and the test's temporary directory.
  fixtureSource=fixtureSource.replace('!Is(Path.GetFileName(exe), "Fluxer.exe"', '!Is(Path.GetFileName(exe), "electron.exe"')
    .replace("Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory)",
      'Path.GetDirectoryName(Environment.GetEnvironmentVariable("DECKSHARE_SOURCE"))');
  assert.ok(!fixtureSource.includes("SpecialFolder.Desktop"));
  fixtureSource=fixtureSource.replace("catch (Exception) { output.WriteLine", "catch (Exception ex) { Console.Error.WriteLine(ex); output.WriteLine");
  // Observe only the synthetic call and game. A constant-color game makes any window
  // accidentally covering its center observable. No screen data is logged or saved.
  if (/^(checked|covered|fullscreen)/.test(host)) {
    const observe = [
      '[DllImport("user32.dll")] private static extern IntPtr GetDC(IntPtr w);',
      '[DllImport("user32.dll")] private static extern int ReleaseDC(IntPtr w,IntPtr dc);',
      '[DllImport("gdi32.dll")] private static extern uint GetPixel(IntPtr dc,int x,int y);',
      'private static int testStyle; private static Point center; private static uint pixel;',
      'private static uint Sample() {',
      '    IntPtr dc=GetDC(IntPtr.Zero);',
      '    try { return GetPixel(dc,center.x,center.y); } finally { ReleaseDC(IntPtr.Zero,dc); }',
      '}',
      'private static void Observe(IntPtr h,int moment) {',
      '    int mask = Transient | Topmost;',
      '    if (moment==0) {',
      '        Bounds rect; GetWindowRect(h,out rect);',
      '        center=new Point { x=(rect.left+rect.right)/2, y=(rect.top+rect.bottom)/2 };',
      '        testStyle=ReadStyle(h,ExStyle) & mask;',
      '        pixel=Sample();',
      '    } else if (moment==1) {',
      '        if (GetAncestor(WindowFromPoint(center),2)!=GetForegroundWindow()) Console.Error.WriteLine("pointer-blocked");',
      '        if (pixel!=Sample()) Console.Error.WriteLine("pixel-changed");',
      '    } else if (testStyle!=(ReadStyle(h,ExStyle) & mask)) Console.Error.WriteLine("style-not-restored");',
      '}',
      'private sealed class CoveredCall : IDisposable'
    ].join("\n");
    fixtureSource=fixtureSource.replace("private sealed class CoveredCall : IDisposable",observe)
      .replace("changed = true;","Observe(handle,0); changed = true;")
      .replace("return Ready(handle);","Observe(handle,1); return Ready(handle);")
      .replace("~Transient);","~Transient); Observe(handle,2);");
    assert.ok(["0","1","2"].every(n=>fixtureSource.includes("Observe(handle,"+n+")")));
  }
  fs.writeFileSync(file,fixtureSource);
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
  if (host!=="WPF") await delay(1100);
  if (host!=="WPF") assert.match(signals(),new RegExp("ready "+game.pid+" game=true"));
  let observationError="";
  const bridge=connect((executable,args,options)=>{
    options.env.DECKSHARE_SOURCE=file;
    const worker=spawn(executable,args,options);
    worker.stderr.on("data", bytes=>{
      compiler=(compiler+bytes).slice(-1800);
      if (/pointer-blocked|pixel-changed|style-not-restored/.test(compiler)) observationError=compiler;
    });
    return worker;
  });
  t.after(()=>bridge.close());
  function checkFocus(command) {
    if (host!=="WPF") assert.doesNotMatch(signals(),/lost-focus|gained-focus|received-escape|call-activated/,command+"\n"+signals());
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
  if (/^(minimized|layered)/.test(host)) {
    await expect("scan",host.startsWith("minimized") ? "minimized" : "setup");
    await delay(200);
    checkFocus("setup");
    return;
  }
  if (host.startsWith("game-mode")) {
    await expect("shortcut","shortcutCreated");
    await expect("shortcut","shortcutExists");
    const link=path.join(temp,"Fluxer (DeckShare).lnk");
    assert.ok(fs.existsSync(link));
    const verify = require("node:child_process").execFileSync("powershell.exe",[
      "-NoProfile","-NonInteractive","-Command",
      '$s=(New-Object -ComObject WScript.Shell).CreateShortcut($env:TEST_LINK); [Console]::WriteLine($s.TargetPath); [Console]::WriteLine($s.Arguments)'
    ],{windowsHide:true,encoding:"utf8",env:{...process.env,TEST_LINK:link}}).trim().split(/\r?\n/);
    assert.deepEqual(verify.map(x=>x.toLowerCase()),[require("electron").toLowerCase(),"--disable-backgrounding-occluded-windows"]);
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
    if (/^(checked|covered|fullscreen)/.test(host)) {
      assert.match(signals(),/page hidden/);
      assert.match(signals(),/page visible/);
    }
    assert.deepEqual(signals().split("\n").filter(s=>/^[ABCD]$/.test(s)),["D","A"]);
  }
});
