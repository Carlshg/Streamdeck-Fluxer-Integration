"use strict";

const first = document.getElementById("first");
const test = document.getElementById("test");
const shortcut = document.getElementById("shortcut");
const statusLine = document.getElementById("status");
const messages = {
  setup: "Windows could not refresh the covered call. Use the optional gaming shortcut or keep Fluxer visible on a second screen.",
  shortcutCreated: "Created Fluxer (DeckShare) on your desktop. Quit Fluxer completely, then open that shortcut.",
  shortcutExists: "Fluxer (DeckShare) already exists on your desktop. Quit Fluxer completely, then launch it from that shortcut.",
  shortcutError: "Windows could not create the shortcut. See the manual setup in the plugin README.",
  home: "Ready. Fluxer’s Share your screen control is available.",
  live: "A screen share is already active. Press your key for Stop.",
  picker: "Fluxer’s source picker is open.",
  offline: "Launch the Fluxer Windows app and join a call.",
  tray: "Open Fluxer from the system tray, then check again.",
  minimized: "Restore Fluxer once and leave its window open behind your game.",
  wait: "Join a call, show the call controls and check your permission to share.",
  unreadable: "Keep the call window open behind your game. Run both apps as a normal user.",
  ambiguous: "Close extra dialogs in Fluxer and check again.",
  helper: "The Windows PowerShell or .NET helper did not start. Check local app restrictions.",
  timeout: "Fluxer did not respond. Check that its window is open and try again.",
  busy: "Finish the open picker or wait for the profile to load.",
  unsupportedDevice: "No picker profile matches this device. Choose the Neo or Stream Deck + in Stream Deck.",
  automation: "Windows could not read the Fluxer controls. Try with the call visible."
};

window.connectElgatoStreamDeckSocket = function(port, uuid, event, info, rawAction) {
  const action = JSON.parse(rawAction);
  const isTile = action.action.endsWith(".tile");
  document.getElementById("main").hidden = isTile;
  document.getElementById("tile").hidden = !isTile;
  const socket = new WebSocket("ws://127.0.0.1:" + Number(port));
  let timer;
  function show(settings) {
    first.value = settings?.first === "windows" ? "windows" : "screens";
  }
  show(action.payload?.settings);
  const send = obj => socket.send(JSON.stringify(obj));
  socket.onopen = () => {
    send({event, uuid});
    first.disabled = test.disabled = shortcut.disabled = false;
  };
  socket.onclose = () => {
    clearTimeout(timer);
    first.disabled = test.disabled = shortcut.disabled = true;
  };
  first.onchange = () => send({event:"setSettings", context:uuid, payload:{first:first.value}});
  const report = (result, details = {}) => {
    clearTimeout(timer);
    const model = details.model || ("Device type " + (details.deviceType ?? "unknown"));
    const prefix = details.version ? "DeckShare " + details.version + " · " + model + " · " : "";
    statusLine.textContent = prefix + (messages[result] || "Show the call in Fluxer and try again.");
    statusLine.dataset.good = ["home","live","picker","shortcutCreated","shortcutExists"].includes(result) ? "yes" : "no";
    test.disabled = shortcut.disabled = false;
  };
  const request = task => {
    test.disabled = shortcut.disabled = true;
    statusLine.textContent = task==="check" ? "Looking for Fluxer’s call controls…" : "Creating the desktop shortcut…";
    statusLine.removeAttribute("data-good");
    timer = setTimeout(() => report("timeout"), 23000);
    send({event:"sendToPlugin", action:action.action, context:uuid, payload:{task}});
  };
  test.onclick = () => request("check");
  shortcut.onclick = () => request("shortcut");
  socket.onmessage = ({data}) => {
    const msg = JSON.parse(data);
    if (msg.event === "didReceiveSettings") show(msg.payload?.settings);
    if (msg.event === "sendToPropertyInspector") report(msg.payload?.result, msg.payload);
  };
};
