"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {PassThrough} = require("node:stream");
const {EventEmitter} = require("node:events");
const {Picker} = require("../dev.deckshare.fluxer.sdPlugin/bin/picker.js");
const {Deck, position, OPEN, TILE} = require("../dev.deckshare.fluxer.sdPlugin/bin/plugin.js");
const {connect} = require("../dev.deckshare.fluxer.sdPlugin/bin/bridge.js");
const art = require("../dev.deckshare.fluxer.sdPlugin/bin/art.js");

class SimulatedFluxer {
  constructor() {
    this.kind = "home";
    this.tab = "windows";
    this.closed = false;
    this.commands = [];
    this.screens = ["Screen 1", "Screen 2"];
    this.windows = ["Design", "Notes", "Budget 2026", "Game", "Window 5", "Window 6"];
  }
  async send(cmd) {
    this.commands.push(cmd);
    if (this.closed) return {kind:"helper"};
    if (cmd === "scan") return {kind:this.kind, tab:this.tab, names:this[this.tab].slice()};
    if (cmd === "open") this.kind = "picker";
    if (cmd === "screens" || cmd === "windows") this.tab = cmd;
    if (cmd.startsWith("arm ")) return {kind:this.armResult || "armed"};
    if (cmd === "share") {
      if (this.shareResult) return {kind:this.shareResult};
      if (!this.uncertain) this.kind = "live";
    }
    if (cmd === "stop" || cmd === "cancel") this.kind = "home";
    return {kind:"done"};
  }
  close() {this.closed = true;}
}

const instantly = () => Promise.resolve();
function fixture() {
  const bridge = new SimulatedFluxer();
  let time = 0;
  const results = [];
  const picker = new Picker({connect:()=>bridge, paint:()=>{}, finish:reason=>results.push(reason),
    delay:instantly, clock:()=>time});
  return {bridge, picker, results, advance:()=>{time+=1000;}};
}

test("by default opening goes to the screens tab and never shares", async () => {
  const {picker, bridge} = fixture();
  await picker.start();
  assert.deepEqual(picker.model.names,bridge.screens);
  assert.deepEqual(bridge.commands,["scan","open","scan","screens","scan"]);
  await picker.press(3); // unoccupied
  await picker.press(7); // refresh
  assert.ok(!bridge.commands.includes("share"));
  await picker.press(4);
  assert.equal(bridge.commands.at(-1), "cancel");
  assert.ok(bridge.closed);
});

test("arming a monitor needs a separate delayed press, no repeat while committing", async () => {
  const {picker, bridge, advance, results} = fixture();
  await picker.start();
  await picker.press(1);
  assert.equal(bridge.commands.at(-1),"arm 1");
  await picker.press(7);
  assert.equal(bridge.commands.includes("share"),false);
  advance();
  await Promise.all([picker.press(7), picker.press(7), picker.press(4)]);
  assert.equal(bridge.commands.filter(c=>c==="share").length,1);
  assert.deepEqual(results,["shared"]);
  assert.ok(bridge.closed);
});

test("window paging, deselection and refresh do not commit a stale selection", async () => {
  const {picker, bridge, advance} = fixture();
  await picker.start();
  await picker.press(6);
  await picker.press(7);
  assert.equal(picker.model.page,1);
  await picker.press(1);
  assert.equal(bridge.commands.at(-1),"arm 5");
  assert.equal(picker.model.selected,5);
  await picker.press(1);
  assert.equal(picker.model.selected,-1);
  advance();
  await picker.press(7);
  assert.equal(picker.model.page,0);
  await picker.press(0);
  await picker.press(5);
  advance();
  await picker.press(7);
  assert.equal(bridge.commands.includes("share"),false);
});

test("a named window past the first four can be shared", async () => {
  const {picker, bridge, advance} = fixture();
  await picker.start();
  for (const key of [6,7,0]) await picker.press(key);
  assert.equal(bridge.commands.at(-1), "arm 4");
  advance();
  await picker.press(7);
  assert.equal(bridge.kind, "live");
});

test("changed identity before arming or confirmation fails closed", async () => {
  for (const prop of ["armResult","shareResult"]) {
    const {picker, bridge, advance} = fixture();
    bridge[prop] = "changed";
    await picker.start();
    await picker.press(0);
    advance();
    if (prop==="shareResult") await picker.press(7);
    assert.deepEqual(picker.model,{mode:"error",code:"changed"});
    assert.equal(bridge.kind,"picker");
    assert.ok(!bridge.commands.includes("stop"));
  }
});

test("a live share is detected and requires the explicit Stop key", async () => {
  const {picker, bridge, advance, results} = fixture();
  bridge.kind = "live";
  await picker.start();
  assert.equal(picker.model.mode,"live");
  await picker.press(0);
  assert.deepEqual(bridge.commands,["scan"]);
  advance();
  await picker.press(7);
  assert.equal(bridge.kind,"home");
  assert.deepEqual(results, ["stopped"]);
});

test("unknown outcome never reports success or retries sending the request", async () => {
  for (const result of ["timeout",null]) {
    const {picker, bridge, advance, results} = fixture();
    bridge.uncertain = true;
    bridge.shareResult = result;
    await picker.start();
    await picker.press(0);
    advance();
    await picker.press(7);
    await picker.press(7);
    assert.equal(picker.model.mode, "check");
    assert.deepEqual(results,[]);
    assert.equal(bridge.commands.filter(c=>c==="share").length,1);
    await picker.press(4);
    assert.ok(!bridge.commands.includes("cancel"));
  }
});

test("a previously open dialog is left alone on Cancel", async () => {
  const {picker, bridge} = fixture();
  bridge.kind = "picker";
  await picker.start();
  await picker.press(4);
  assert.equal(bridge.kind,"picker");
  assert.ok(!bridge.commands.includes("open"));
  assert.ok(!bridge.commands.includes("cancel"));
});

test("missing app, permissions, helper and idle call show a recoverable error", async () => {
  for (const kind of ["wait","tray","minimized","setup","unreadable","offline","timeout","helper","automation","ambiguous"]) {
    const {picker, bridge} = fixture();
    bridge.kind = kind;
    await picker.start();
    assert.equal(picker.model.mode,"error");
    assert.ok(bridge.commands.every(c=>c==="scan"));
    await picker.press(4);
    assert.equal(bridge.closed,true);
  }
});

test("uncertain tab cannot present the opposite category", async () => {
  const {picker, bridge} = fixture();
  const original = bridge.send.bind(bridge);
  bridge.send = cmd => cmd === "screens" ? Promise.resolve({kind:"done"}) : original(cmd);
  await picker.start();
  assert.deepEqual(picker.model,{mode:"error",code:"tabs"});
  assert.ok(!bridge.commands.includes("share"));
});

test("Cancel interrupts a delayed open and discards late results", async () => {
  const {picker, bridge, results} = fixture();
  let resume;
  bridge.send = () => new Promise(resolve=>{resume=resolve;});
  const pending = picker.start();
  await picker.press(4);
  resume({kind:"home"});
  await pending;
  assert.equal(bridge.closed,true);
  assert.deepEqual(results,["cancelled"]);
});

function deckFixture(type = 9) {
  const messages = [], bridge = new SimulatedFluxer();
  let now=0;
  const deck = new Deck({uuid:"plugin", devices:[{type,id:"dev"}], send:data=>messages.push(data),
    createBridge:()=>bridge, pickerOptions:{delay:instantly,clock:()=>now}});
  const launch = (event, settings={})=>deck.handle({event,device:"dev",context:"open",action:OPEN,payload:{settings}});
  const key = (event, n)=> deck.handle({event, device:"dev",context:"key"+n,action:TILE,
    payload:{coordinates:{column:n%4,row:Math.floor(n/4)},settings:{bundled:true}}});
  return {deck, bridge, key, launch, messages, advance:()=>{now+=1000;}};
}

for (const [type,variant] of [[7,"Plus"],[9,"Neo"]]) {
  test(variant + " loads eight keys, honors first tab, returns to previous profile", async t => {
    const {deck, bridge, key, launch, messages, advance} = deckFixture(type);
    t.after(()=>deck.dispose());
    launch("willAppear");
    launch("keyDown", {first:"windows"});
    assert.deepEqual(messages.at(-1),{event:"switchToProfile",device:"dev",context:"plugin",payload:{profile:"profiles/Fluxer-"+variant}});
    launch("willDisappear");
    for (const i of [3,0,4,6,2,7,5]) await key("willAppear",i);
    assert.equal(bridge.commands.length,0);
    await key("willAppear",1);
    assert.equal(deck.session.picker.model.category,"windows");
    assert.equal(deck.grid("dev").size,8);
    await key("keyDown",0);
    advance();
    await key("keyDown",7);
    assert.equal(bridge.kind,"live");
    assert.deepEqual(messages.at(-1),{event:"switchToProfile",device:"dev",context:"plugin",payload:{}});
    assert.equal(deck.session,null);
    assert.ok(![...deck.lastImages.values()].some(s=>s.includes("Design")));
  });
}

test("an independent profile change disposes the picker without reverting the other profile", async t => {
  const {deck, bridge, key, launch, messages} = deckFixture();
  t.after(()=>deck.dispose());
  launch("willAppear");
  launch("keyDown");
  for (let i=0;i<8;i++) await key("willAppear",i);
  await key("keyDown",0);
  await key("willDisappear",1);
  await key("keyDown",7);
  assert.equal(deck.session,null);
  assert.equal(bridge.closed,true);
  assert.equal(bridge.commands.includes("share"),false);
  assert.equal(messages.filter(m=>m.event==="switchToProfile").length,1);
});

test("the Neo diagnostic and first key press agree about the installed profile", async t => {
  const {deck, bridge, messages, launch} = deckFixture(9);
  t.after(()=>deck.dispose());
  launch("willAppear");
  await deck.handle({event:"sendToPlugin",context:"open",payload:{task:"check"}});
  const result = messages.at(-1).payload;
  assert.equal(result.result,"home");
  assert.equal(result.deviceType,9);
  assert.equal(result.model,"Stream Deck Neo");
  assert.deepEqual(bridge.commands,["scan"]);
  assert.ok(bridge.closed);
  launch("keyDown");
  assert.equal(messages.at(-1).event,"switchToProfile");
  assert.equal(messages.at(-1).payload.profile,"profiles/Fluxer-Neo");
  assert.ok(!messages.some(m=>m.event==="showAlert"));
});

test("only the launcher can request the desktop shortcut, independently of the read-only check", async t => {
  const {deck, bridge, launch, messages} = deckFixture();
  t.after(()=>deck.dispose());
  launch("willAppear");
  const event={event:"sendToPlugin",context:"open",payload:{task:"shortcut"}};
  await deck.handle({...event,action:TILE});
  assert.deepEqual(bridge.commands,[]);
  await deck.handle({...event,action:OPEN});
  assert.deepEqual(bridge.commands,["shortcut"]);
  assert.equal(messages.at(-1).event,"sendToPropertyInspector");
  assert.ok(bridge.closed);
});

test("SCUF type 8 cannot report Ready or access a Neo profile", async t => {
  const {deck, bridge, messages, launch} = deckFixture(8);
  t.after(()=>deck.dispose());
  launch("willAppear");
  await deck.handle({event:"sendToPlugin",context:"open",payload:{task:"check"}});
  assert.equal(messages.at(-1).payload.result,"unsupportedDevice");
  assert.equal(bridge.commands.length,0);
  launch("keyDown");
  assert.equal(messages.at(-1).event,"showAlert");
  assert.equal(position({row:0,column:4}), -1);
  assert.equal(position(null), -1);
});

test("standalone Neo page opens from its own first key without any profile-switch command", async t => {
  const {deck, bridge, messages, key} = deckFixture(9);
  t.after(()=>deck.dispose());
  for (let i=0;i<8;i++) await deck.handle({event:"willAppear",device:"dev",context:"key"+i,action:TILE,
    payload:{coordinates:{column:i%4,row:Math.floor(i/4)},settings:{bundled:false}}});
  await key("keyDown",0);
  assert.equal(deck.session.picker.model.mode,"list");
  assert.deepEqual(deck.session.picker.model.names,bridge.screens);
  await key("keyDown",4);
  assert.equal(deck.session,null);
  assert.ok(!messages.some(m=>m.event==="switchToProfile"));
});

test("titles are treated as text even with markup, bidi controls and unpaired surrogates", () => {
  const name = '<g>&"\'\ud800\u202e';
  const model = {mode:"list",names:[name],selected:0,page:0,category:"windows"};
  const result = art.draw(model)[0];
  assert.ok(result.includes("&lt;g&gt;"));
  assert.ok(!result.includes("\u202e"));
  assert.ok(!result.includes("\ud800"));
  assert.ok(!result.includes("<g>"));
  assert.ok(art.wrap("A very long weekly report on the quarterly results").length>3);
  assert.ok(art.dataUri(result).startsWith("data:image/svg+xml;base64,"));
});

test("bridge protocol uses a fixed executable, tolerates UTF-8 fragments and rejects foreign commands", async () => {
  const child = Object.assign(new EventEmitter(), {stdin:new PassThrough(), stdout:new PassThrough(), stderr:new PassThrough(), exitCode:null, kill(){this.killed=true;}});
  const bridge = connect((p,args,options)=>{
    assert.match(p,/powershell\.exe$/i);
    assert.ok(!args.some(s=>/ExecutionPolicy|EncodedCommand/i.test(s)));
    assert.equal(options.shell,false);
    assert.equal(options.windowsHide,true);
    return child;
  });
  const result = bridge.send("scan");
  assert.equal(child.stdin.read().toString(),"scan\n");
  child.stdout.write('{"kind":"picker","na');
  child.stdout.write('mes":["Schön"]}\r\n');
  assert.deepEqual(await result,{kind:"picker",names:["Schön"]});
  assert.deepEqual(await bridge.send("arm 1\nshare"),{kind:"helper"});
  assert.equal(child.stdin.read(),null);
  bridge.close();
  assert.ok(child.killed);
});

test("closing mid-command signals EOF so the helper can restore window state", async () => {
  const child = Object.assign(new EventEmitter(), {
    stdin:new PassThrough(), stdout:new PassThrough(), stderr:new PassThrough(),
    exitCode:null, kill(){this.killed=true;}, unref(){this.detached=true;}
  });
  const bridge = connect(()=>child);
  const pending = bridge.send("scan");
  bridge.close();
  assert.deepEqual(await pending,{kind:"helper"});
  assert.equal(child.stdin.writableEnded,true);
  assert.ok(child.detached);
  assert.ok(!child.killed);
});

test("the helper uses no window activation, focus, scroll or global input APIs", () => {
  const source = require("node:fs").readFileSync(require.resolve("../dev.deckshare.fluxer.sdPlugin/bin/WindowsBridge.cs"),"utf8");
  assert.doesNotMatch(source,/\b(?:SetForegroundWindow|SetActiveWindow|SetFocus|BringWindowToTop|ShowWindow(?:Async)?|ScrollIntoView|SendInput|SendKeys|keybd_event|mouse_event)\b/);
});

test("on Windows the built-in .NET helper can start and scan", {skip: process.platform !== "win32"}, async () => {
  const bridge = connect();
  try {
    const result = await bridge.send("scan");
    assert.ok(["home","live","picker","wait","offline","tray","minimized","setup","unreadable","ambiguous"].includes(result.kind));
  } finally {bridge.close();}
});
