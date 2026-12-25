"use strict";

const first = document.getElementById("first");
const test = document.getElementById("test");
const statusLine = document.getElementById("status");
const messages = {
  home: "Ready. Fluxer’s Share your screen control is available.",
  live: "A screen share is already active. Press your key for Stop.",
  picker: "Fluxer’s source picker is open.",
  offline: "Launch the Fluxer Windows app and join a call.",
  tray: "Open Fluxer from the system tray, then check again.",
  wait: "Join a call, show the call controls and check your permission to share.",
  unreadable: "Bring Fluxer to the foreground. Check that both apps run at the same privilege level.",
  ambiguous: "Close extra dialogs in Fluxer and check again.",
  helper: "The Windows PowerShell or .NET helper did not start. Check local app restrictions.",
  timeout: "Fluxer did not respond. Bring it to the foreground and try again.",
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
    first.disabled = test.disabled = false;
  };
  socket.onclose = () => {
    clearTimeout(timer);
    first.disabled = test.disabled = true;
  };
  first.onchange = () => send({event:"setSettings", context:uuid, payload:{first:first.value}});
  const report = (result, details = {}) => {
    clearTimeout(timer);
    const model = details.model || ("Device type " + (details.deviceType ?? "unknown"));
    const prefix = details.version ? "DeckShare " + details.version + " · " + model + " · " : "";
    statusLine.textContent = prefix + (messages[result] || "Show the call in Fluxer and try again.");
    statusLine.dataset.good = ["home","live","picker"].includes(result) ? "yes" : "no";
    test.disabled = false;
  };
  test.onclick = () => {
    test.disabled = true;
    statusLine.textContent = "Looking for Fluxer’s call controls…";
    statusLine.removeAttribute("data-good");
    timer = setTimeout(() => report("timeout"), 14000);
    send({event:"sendToPlugin", action:action.action, context:uuid, payload:{task:"check"}});
  };
  socket.onmessage = ({data}) => {
    const msg = JSON.parse(data);
    if (msg.event === "didReceiveSettings") show(msg.payload?.settings);
    if (msg.event === "sendToPropertyInspector") report(msg.payload?.result, msg.payload);
  };
};
