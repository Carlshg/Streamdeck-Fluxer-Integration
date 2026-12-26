"use strict";

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const faults = new Set(["offline", "tray", "minimized", "setup", "gone", "ambiguous", "unsupported", "automation", "helper", "timeout"]);
const fault = code => Object.assign(new Error("Picker unavailable"), {code});

// A single bounded session owns the Windows helper, the source list and the confirmation.
class Picker {
  constructor({connect, paint, finish, delay = wait, clock = Date.now}) {
    Object.assign(this, {connect, paint, finish, delay, clock});
    this.model = {mode: "busy", step: "opening"};
    this.busy = false;
    this.closed = false;
    this.ownsPicker = false;
    this.category = "screens";
    this.readyAfter = 0;
  }
  show(model) {
    if (this.closed) return;
    this.model = model;
    this.paint(model);
  }
  async request(command, expected) {
    if (this.closed || !this.bridge) throw fault("gone");
    const result = await this.bridge.send(command);
    if (this.closed) throw fault("gone");
    if (faults.has(result.kind) || (expected && expected !== result.kind)) throw fault(result.kind);
    return result;
  }
  async poll(accept, count = 18) {
    let view;
    for (let i = 0; i < count; ++i) {
      if (i) await this.delay(135);
      view = await this.request("scan");
      if (accept(view)) break;
    }
    return view;
  }
  async load(category) {
    this.category = category;
    this.show({mode: "busy", step: category});
    await this.request(category, "done");
    // A covered Fluxer window can update slowly. Wait for the requested tab and its cards.
    await this.delay(140);
    const v = await this.poll(s => s.kind === "picker" && s.tab === category && s.names?.length, 26);
    if (v.kind !== "picker") throw fault("changed");
    if (v.tab !== category) throw fault("tabs");
    const names = Array.isArray(v.names) ? v.names.map(n => String(n)) : [];
    this.show({mode: "list", category, names, page: 0, selected: -1});
  }
  async open() {
    this.show({mode: "busy", step: "opening"});
    this.bridge?.close();
    this.ownsPicker = false;
    this.bridge = this.connect();
    let v = await this.poll(s => ["picker", "home", "live"].includes(s.kind), 16);
    if (v.kind === "live") {
      this.readyAfter = this.clock() + 450;
      this.show({mode: "live"});
      return;
    }
    if (v.kind === "home") {
      await this.request("open", "done");
      this.ownsPicker = true;
      v = await this.poll(s => s.kind === "picker", 26);
      if (v.kind !== "picker") throw fault("tabs");
    }
    if (v.kind !== "picker") throw fault(v.kind === "unreadable" ? "unreadable" : "call");
    // Reuse a picker opened in Fluxer. Closing the deck does not dismiss a pre-existing dialog.
    await this.load(this.category);
  }
  async select(m, slot) {
    const index = m.page * 4 + slot;
    if (index >= m.names.length) return;
    if (m.selected === index) {
      this.show({...m, selected: -1});
      return;
    }
    // A changed target disarms the previous choice before any asynchronous work.
    this.show({...m, selected: -1, pending: index});
    await this.request("arm " + index, "armed");
    this.readyAfter = this.clock() + 350;
    this.show({...m, selected: index});
  }
  async commit(stop) {
    if (this.clock() < this.readyAfter) return;
    this.show({mode: "busy", step: stop ? "stopping" : "sharing"});
    const target = stop ? "home" : "live";
    let confirmed = false;
    try {
      // The write is attempted exactly once. An unknown outcome is never retried.
      await this.request(stop ? "stop" : "share", "done");
      const v = await this.poll(s => s.kind === target, 36);
      confirmed = v.kind === target;
    } catch (e) {
      if (e.code === "changed" || e.code === "unsupported") throw e;
    }
    if (this.closed) return;
    this.ownsPicker = false;
    if (!confirmed) {
      this.show({mode: "check"});
      return;
    }
    this.show({mode: "success", stopped: stop});
    await this.delay(700);
    this.end(stop ? "stopped" : "shared");
  }
  async guarded(fn) {
    if (this.closed || this.busy) return;
    this.busy = true;
    try { await fn(); }
    catch (e) {
      if (!this.closed) this.show({mode: "error", code: e.code || "helper"});
    }
    finally { this.busy = false; }
  }
  start() { return this.guarded(() => this.open()); }
  press(key) {
    if (!Number.isInteger(key) || key < 0 || key > 7 || this.closed) return;
    const m = this.model;
    if (key === 4 && (m.mode !== "busy" || !["sharing", "stopping"].includes(m.step)) && m.mode !== "success")
      return this.cancel();
    return this.guarded(async () => {
      if (m.mode === "error" && key === 7) return this.open();
      if (m.mode === "live" && key === 7) return this.commit(true);
      if (m.mode !== "list") return;
      if (key < 4) return this.select(m, key);
      if (key === 5 || key === 6) return this.load(key === 5 ? "screens" : "windows");
      if (key !== 7) return;
      if (m.selected >= 0) return this.commit(false);
      if (m.names.length <= 4) return this.load(m.category);
      const pages = Math.ceil(m.names.length / 4);
      this.show({...m, page: (m.page + 1) % pages});
    });
  }
  cancel() {
    if (this.closed) return;
    const bridge = this.bridge;
    this.bridge = null;
    let cleanup;
    if (this.ownsPicker && !this.busy && bridge) {
      cleanup = bridge.send("cancel").catch(() => {}).finally(() => bridge.close());
    } else bridge?.close();
    this.end("cancelled");
    return cleanup;
  }
  end(reason) {
    if (this.closed) return;
    this.dispose();
    this.finish(reason);
  }
  dispose() {
    this.closed = true;
    this.bridge?.close();
    this.bridge = null;
    this.model = {mode: "idle"};
  }
}

module.exports = {Picker};
