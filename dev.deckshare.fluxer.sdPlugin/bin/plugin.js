"use strict";

const manifest = require("../manifest.json");
const {Picker} = require("./picker.js");
const {connect} = require("./bridge.js");
const art = require("./art.js");
const [OPEN, TILE] = manifest.Actions.map(a => a.UUID);
const idle = art.draw({mode: "idle"});
const PROFILE_TIMEOUT = 60000, IDLE_TIMEOUT = 90000;

function position(coordinates) {
  const {column, row} = coordinates || {};
  if (!Number.isInteger(column) || !Number.isInteger(row) || column < 0 || column > 3 || row < 0 || row > 1)
    return -1;
  return row*4 + column;
}

class Deck {
  constructor({send, uuid, devices, createBridge = connect, pickerOptions = {}}) {
    Object.assign(this, {send, uuid, createBridge, pickerOptions});
    this.deviceTypes = new Map((devices || []).map(d => [d.id, d.type]));
    this.tiles = new Map();
    this.launchers = new Map();
    this.lastImages = new Map();
    this.pending = null;
    this.session = null;
  }
  image(context, picture) {
    if (!picture || picture === this.lastImages.get(context)) return;
    this.lastImages.set(context, picture);
    this.send({event: "setImage", context, payload: {image: art.dataUri(picture), target: 0}});
  }
  switchTo(device, profile) {
    this.send({event: "switchToProfile", device, context: this.uuid, payload: profile ? {profile} : {}});
  }
  profileFor(device) {
    const type = this.deviceTypes.get(device);
    return manifest.Profiles.find(p => p.DeviceType === type);
  }
  grid(device) {
    const grid = new Map();
    for (const [context, tile] of this.tiles)
      if (tile.device === device) grid.set(tile.slot, context);
    return grid;
  }
  render(device, images) {
    for (const [slot, context] of this.grid(device)) this.image(context, images[slot]);
  }
  launch(e) {
    if (this.session || this.pending) {
      this.send({event: "showAlert", context: e.context});
      return;
    }
    const profile = this.profileFor(e.device);
    if (!profile) {
      this.send({event: "showAlert", context: e.context});
      return;
    }
    const timer = setTimeout(() => {
      this.pending = null;
      if (this.launchers.has(e.context)) {
        this.image(e.context, art.home());
        this.send({event: "showAlert", context: e.context});
      }
    }, PROFILE_TIMEOUT);
    this.pending = {device: e.device, context: e.context, timer, first: e.payload?.settings?.first};
    this.image(e.context, art.message("clock", ["Opening"]));
    this.switchTo(e.device, profile.Name);
  }
  resetTimeout() {
    clearTimeout(this.timeout);
    const session = this.session;
    if (session) this.timeout = setTimeout(() => {
      if (session === this.session && !session.picker.busy) session.picker.cancel();
      else if (session === this.session) this.resetTimeout();
    }, IDLE_TIMEOUT);
  }
  start(device, goBack) {
    if (this.session || this.grid(device).size !== 8) return;
    const first = this.pending?.first;
    this.clearPending();
    const session = {device, goBack};
    this.session = session;
    session.picker = new Picker({
      ...this.pickerOptions,
      connect: this.createBridge,
      paint: model => {
        if (session !== this.session) return;
        clearInterval(this.scroll);
        this.render(device, art.draw(model));
        if (model.mode === "list" && model.selected >= 0 && art.wrap(model.names[model.selected]).length > 3) {
          let tick = 0;
          this.scroll = setInterval(() => {
            if (session === this.session) this.render(device, art.draw(model, ++tick));
          }, 1600);
        }
      },
      finish: () => {
        if (session !== this.session) return;
        this.drop();
        this.renderIdle(device);
        if (goBack) this.switchTo(device);
      }
    });
    if (first === "windows") session.picker.category = "windows";
    this.resetTimeout();
    return session.picker.start();
  }
  clearPending() {
    clearTimeout(this.pending?.timer);
    this.pending = null;
  }
  renderIdle(device) {
    for (const [slot, context] of this.grid(device))
      this.image(context, slot === 4 && !this.tiles.get(context).bundled ? art.blank : idle[slot]);
  }
  drop() {
    clearTimeout(this.timeout);
    clearInterval(this.scroll);
    this.session?.picker.dispose();
    this.session = null;
  }
  dispose() {
    this.probe?.close();
    this.probe = null;
    this.clearPending();
    this.drop();
    this.lastImages.clear();
  }
  async check(context, createShortcut = false) {
    const device = this.launchers.get(context);
    const profile = this.profileFor(device);
    const model = profile ? (profile.Name.endsWith("-Neo") ? "Stream Deck Neo" : "Stream Deck +") : "";
    const version = manifest.Version.split(".").slice(0,3).join(".");
    const reply = result => this.send({event: "sendToPropertyInspector", context,
      payload: {result, model, version, deviceType: this.deviceTypes.get(device)}});
    if (!profile) return reply("unsupportedDevice");
    if (this.session || this.pending || this.probe) return reply("busy");
    const bridge = this.probe = this.createBridge();
    try {
      if (createShortcut) {
        const state = await bridge.send("shortcut");
        if (this.probe === bridge) reply(state.kind);
        return;
      }
      let state;
      for (let i = 0; i < 5; i++) {
        state = await bridge.send("scan");
        if (!["unreadable", "wait", "changed"].includes(state.kind)) break;
        await new Promise(resolve => setTimeout(resolve, 200));
      }
      if (this.probe === bridge) reply(state.kind);
    } finally {
      bridge.close();
      if (bridge === this.probe) this.probe = null;
    }
  }
  handle(e) {
    const {device, context, event, action, payload} = e;
    if (event === "deviceDidConnect" || event === "deviceDidChange") {
      this.deviceTypes.set(device, e.deviceInfo?.type);
      return;
    }
    if (event === "deviceDidDisconnect") {
      if (device === this.session?.device) this.drop();
      if (device === this.pending?.device) this.clearPending();
      this.deviceTypes.delete(device);
      for (const [key, obj] of this.tiles) if (obj.device === device) {
        this.tiles.delete(key);
        this.lastImages.delete(key);
      }
      for (const [key, id] of this.launchers) if (id === device) {
        this.launchers.delete(key);
        this.lastImages.delete(key);
      }
      return;
    }
    if (event === "systemDidWakeUp") {
      const current = this.session;
      this.dispose();
      if (current) this.renderIdle(current.device);
      for (const [key] of this.launchers) this.image(key, art.home());
      return;
    }
    if (event === "sendToPlugin" && this.launchers.has(context)) {
      if (payload?.task === "check") return this.check(context);
      if (payload?.task === "shortcut" && action === OPEN) return this.check(context, true);
    }
    if (!context || !device || (action !== OPEN && action !== TILE)) return;
    if (event === "willDisappear") {
      this.lastImages.delete(context);
      this.launchers.delete(context);
      if (this.tiles.delete(context) && this.session?.device === device) {
        // Profile changed independently. Never take the user back from another page.
        this.drop();
        this.renderIdle(device);
      }
      return;
    }
    if (action === OPEN) {
      if (event === "willAppear") {
        this.launchers.set(context, device);
        this.image(context, art.home());
      }
      if (event === "keyDown" && this.launchers.get(context) === device) this.launch(e);
      return;
    }
    if (event === "willAppear") {
      const slot = position(payload?.coordinates);
      if (slot < 0) return;
      this.tiles.set(context, {device, slot, bundled: payload?.settings?.bundled === true});
      if (this.pending?.device === device) {
        this.image(context, art.draw({mode: "busy", step: "opening"})[slot]);
        if (this.grid(device).size === 8) return this.start(device, true);
      } else {
        if (this.session?.device === device) this.image(context, art.draw(this.session.picker.model)[slot]);
        else this.renderIdle(device);
      }
      return;
    }
    const tile = this.tiles.get(context);
    if (event !== "keyDown" || !tile || tile.device !== device) return;
    if (this.session?.device === device) {
      this.resetTimeout();
      return this.session.picker.press(tile.slot);
    }
    if (this.session || this.pending) return;
    if (tile.slot === 0 && this.grid(device).size === 8) return this.start(device, tile.bundled);
    if (tile.slot === 4 && tile.bundled) this.switchTo(device);
    else this.send({event: "showAlert", context});
  }
}

function run(argv) {
  const arg = name => {
    const i = argv.indexOf("-" + name);
    return i === -1 ? undefined : argv[i+1];
  };
  const port = Number(arg("port")), uuid = arg("pluginUUID"), event = arg("registerEvent");
  if (!Number.isInteger(port) || port < 1 || port > 65535 || !uuid || !event)
    throw new Error("Launch this plugin from Stream Deck.");
  const info = JSON.parse(arg("info") || "{}");
  const socket = new WebSocket("ws://127.0.0.1:" + port);
  const send = obj => { if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(obj)); };
  const deck = new Deck({send, uuid, devices: info.devices});
  socket.onopen = () => send({event, uuid});
  socket.onmessage = async ({data}) => {
    try { await deck.handle(JSON.parse(data)); }
    catch { deck.dispose(); }
  };
  socket.onclose = () => { deck.dispose(); process.exit(0); };
  socket.onerror = () => { deck.dispose(); process.exit(1); };
}
if (require.main === module) run(process.argv);
module.exports = {Deck, position, OPEN, TILE};
