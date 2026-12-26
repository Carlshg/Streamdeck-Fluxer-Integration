"use strict";

const { spawn } = require("node:child_process");
const path = require("node:path");
const readline = require("node:readline");

// No shell interpolation. All arguments are fixed and names only flow from the helper to the deck.
const bootstrap = [
  "$ErrorActionPreference = 'Stop'",
  "Add-Type -AssemblyName UIAutomationClient,UIAutomationTypes,WindowsBase,System.Web.Extensions",
  "$refs = @('System.dll','System.Core.dll','System.Management.dll',[System.Windows.Automation.AutomationElement].Assembly.Location,[System.Windows.Automation.AutomationElementIdentifiers].Assembly.Location,[System.Windows.Rect].Assembly.Location,[System.Web.Script.Serialization.JavaScriptSerializer].Assembly.Location)",
  "$src = [IO.File]::ReadAllText($env:DECKSHARE_SOURCE)",
  "Add-Type -TypeDefinition $src -Language CSharp -ReferencedAssemblies $refs",
  "[DeckShare.WindowsBridge]::Run()"
].join("; ");

function connect(spawnChild = spawn) {
  const cmd = path.join(process.env.SystemRoot || "C:\\Windows", "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
  const child = spawnChild(cmd, ["-NoLogo", "-NoProfile", "-NonInteractive", "-MTA", "-Command", bootstrap], {
    cwd: __dirname, windowsHide: true, shell: false, stdio: ["pipe", "pipe", "pipe"],
    env: {...process.env, DECKSHARE_SOURCE: path.join(__dirname, "WindowsBridge.cs")}
  });
  const reader = readline.createInterface({input: child.stdout, crlfDelay: Infinity});
  let pending = null, dead = false, started = false;
  function finish(data) {
    if (!pending) return;
    clearTimeout(pending.timer);
    pending.resolve(data);
    pending = null;
  }
  function close(reason = "helper") {
    if (dead) return;
    const inFlight = pending !== null;
    dead = true;
    finish({kind: reason});
    reader.close();
    if (!child.stdin.destroyed) child.stdin.end();
    const stop = () => { if (child.exitCode === null && !child.killed) child.kill(); };
    // A background press has a short-lived Windows style to restore in its finally block.
    // EOF exits the worker normally. Only force termination after its cleanup watchdog.
    if (inFlight) setTimeout(stop, 3000).unref();
    else stop();
  }
  child.once("error", () => close());
  child.once("close", () => close());
  child.stdin.on("error", () => close());
  // Avoid writing any accessibility data or exception contents to disk.
  child.stderr.resume();
  reader.on("line", line => {
    try {
      const parsed = JSON.parse(line);
      if (typeof parsed.kind !== "string") throw new Error();
      started = true;
      finish(parsed);
    } catch { close(); }
  });
  function send(command) {
    if (dead || pending || !/^(?:scan|shortcut|open|screens|windows|arm [0-9]+|share|stop|cancel)$/.test(command))
      return Promise.resolve({kind: "helper"});
    return new Promise(resolve => {
      // The first reply also includes Windows PowerShell startup and in-memory compilation.
      pending = {resolve, timer: setTimeout(() => close("timeout"), started ? 9500 : 18000)};
      child.stdin.write(command + "\n", "ascii");
    });
  }
  return {send, close: () => close()};
}

module.exports = {connect};
