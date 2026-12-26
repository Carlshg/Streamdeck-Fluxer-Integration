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
const hosts = process.env.DECKSHARE_TEST_ELECTRON ? ["game-mode en","game-mode de","checked en","partial de","covered en","ordinary en","ordinary de","fullscreen en"] : ["WPF"];
for (const host of hosts) test(host==="WPF" ? "Windows UI Automation invokes the selected WPF controls" :
     /^(checked|covered)/.test(host) ? host+" fully covered ordinary launch requests setup and leaves the game focused" :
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
  // Probe whether Electron will update a fully covered call window when it is composited
  // transparently for the duration of a command. Restricted to the local test child.
  if (/^(ordinary|fullscreen)/.test(host)) {
    const promote = host!=="ordinary en";
    const probe = [
      '[DllImport("user32.dll")] private static extern void NotifyWinEvent(uint evt,IntPtr w,int obj,int child);',
      '[DllImport("user32.dll")] private static extern bool SetLayeredWindowAttributes(IntPtr w,uint k,byte a,uint f);',
      '[DllImport("user32.dll")] private static extern bool SetWindowPos(IntPtr w,IntPtr after,int x,int y,int width,int height,uint flags);',
      '[DllImport("user32.dll")] private static extern IntPtr GetWindow(IntPtr w,uint cmd);',
      'private static IntPtr probeWindow, previousZ;',
      'private static int originalStyle;',
      'private static bool TryCover(IntPtr w) {',
      '    uint id;',
      '    if (GetWindowThreadProcessId(w,out id)==0 || id!='+ui.pid+' || IsIconic(w)) return false;',
      '    if (probeWindow==w) return true;',
      '    if (probeWindow!=IntPtr.Zero) return false;',
      '    originalStyle=ReadStyle(w,ExStyle);',
      '    if ((originalStyle & 0x80008)!=0) return false;',
      '    previousZ=GetWindow(w,3); probeWindow=w;',
      '    WriteStyle(w,ExStyle,originalStyle | NoActivate | 0x80020);',
      '    if (!SetLayeredWindowAttributes(w,0,0,2)) return false;',
      '    if (!SetWindowPos(w,'+(promote?'new IntPtr(-1)':'IntPtr.Zero')+',0,0,0,0,0x213)) return false;',
      '    NotifyWinEvent(0x800A,w,0,0);',
      '    Console.Error.WriteLine("before "+previousZ+" prev "+GetWindow(w,3)+" ex "+ReadStyle(w,ExStyle).ToString("X"));',
      '    Thread.Sleep(210);',
      '    return true;',
      '}',
      'private static object RunCommand(string line) {',
      '    try { return TryCommand(line); } finally {',
      '        uint id;',
      '        if (probeWindow!=IntPtr.Zero && GetWindowThreadProcessId(probeWindow,out id)!=0 && id=='+ui.pid+') {',
      '            if ((ReadStyle(probeWindow,ExStyle) & 8)!=0) SetWindowPos(probeWindow,new IntPtr(-2),0,0,0,0,0x213);',
      '            SetWindowPos(probeWindow,previousZ,0,0,0,0,0x213);',
      '            WriteStyle(probeWindow,ExStyle,originalStyle);',
      '            NotifyWinEvent(0x800A,probeWindow,0,0);',
      '        }',
      '        probeWindow=IntPtr.Zero;',
      '    }',
      '}',
      'private static object TryCommand(string line)'
    ].join("\n");
    fixtureSource=fixtureSource.replace("private static object RunCommand(string line)",probe)
      .replace("return allowed;\\n        }".replace("\\n","\n"),"return allowed || TryCover(hwnd);\n        }")
      .replace("out allowed)) return allowed;", "out allowed)) return allowed || TryCover(hwnd);");
    assert.ok(fixtureSource.includes("TryCover(hwnd)"));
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
  const bridge=connect((executable,args,options)=>{
    options.env.DECKSHARE_SOURCE=file;
    const worker=spawn(executable,args,options);
    worker.stderr.on("data", bytes=>{compiler=(compiler+bytes).slice(-1800);});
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
  if (/^(checked|covered)/.test(host)) {
    await expect("scan","setup");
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
    assert.deepEqual(signals().split("\n").filter(s=>/^[ABCD]$/.test(s)),["D","A"]);
  }
});
