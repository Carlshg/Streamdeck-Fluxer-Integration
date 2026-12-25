// Preloaded in the packaging test process only. Stand in for a Fluxer UIA session.
const processModule = require("node:child_process");
const {PassThrough} = require("node:stream");
const {EventEmitter} = require("node:events");
const {createInterface} = require("node:readline");
const assert = require("node:assert/strict");
let live = false;
processModule.spawn = function(file, args, opts) {
  assert.match(file, /powershell.exe$/i);
  assert.equal(opts.shell,false);
  assert.equal(opts.windowsHide,true);
  assert.match(args.at(-1), /DECKSHARE_SOURCE/);
  assert.match(opts.env.DECKSHARE_SOURCE, /WindowsBridge\.cs$/);
  const c = Object.assign(new EventEmitter(), {stdin:new PassThrough(), stdout:new PassThrough(), stderr:new PassThrough(), exitCode:null, kill(){this.killed=true; this.stdout.end();}});
  const r = createInterface({input:c.stdin});
  let dialog=false, tab="windows", selected=null;
  r.on("line", command => {
    let v = {kind:"done"};
    switch(command) {
      case "scan":
        v = live ? {kind:"live"} : !dialog ? {kind:"home"} : {
          kind:"picker",tab,names: tab==="screens" ? ["Screen 1","Screen 2"] : ["Notes","Demo","Budget","Editor","Map"]};
        break;
      case "open": dialog=true; break;
      case "screens": case "windows": assert.ok(dialog);tab=command;break;
      case "arm 4": assert.equal(tab,"windows"); selected=4;v={kind:"armed"};break;
      case "share": assert.equal(selected,4); live=true;dialog=false;break;
      case "stop": assert.ok(live);live=false;break;
      case "cancel": dialog=false;break;
      default: throw new Error("Unexpected bridge call");
    }
    c.stdout.write(JSON.stringify(v)+"\n");
  });
  return c;
};
