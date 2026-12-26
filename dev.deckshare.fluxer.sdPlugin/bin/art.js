"use strict";

// Original 144-unit key art. No external fonts, bitmaps or network resources.
const ink = "#091323", pale = "#f4f8ff";
const cyan = "#58e2fc", lilac = "#c0aaff", green = "#61f1b3", rose = "#ff8290";
const shapes = {
  share: '<rect x="4" y="7" width="56" height="41" rx="7"/><path d="M22 57h20M32 48v9M32 38V18m-10 10 10-10 10 10"/>',
  screen: '<rect x="4" y="8" width="56" height="39" rx="7"/><path d="M21 56h22M32 47v9"/>',
  window: '<rect x="5" y="9" width="54" height="46" rx="7"/><path d="M6 22h52M15 16h1M23 16h1"/>',
  close: '<path d="m15 15 34 34m0-34L15 49"/>',
  back: '<path d="M53 32H10m18-18L10 32l18 18"/>',
  next: '<path d="m21 11 21 21-21 21"/>',
  again: '<path d="M55 27A23 23 0 1 0 52 45M55 9v18H37"/>',
  check: '<path d="m9 33 15 15L55 16"/>',
  stop: '<rect x="12" y="12" width="40" height="40" rx="7" fill="COLOR" stroke="none"/>',
  clock: '<circle cx="32" cy="32" r="24"/><path d="M32 18v15l10 6"/>',
  warn: '<path d="M28 10 5 51q-2 5 4 5h46q6 0 4-5L36 10q-4-7-8 0ZM32 25v12m0 9v1"/>',
  live: '<circle cx="32" cy="32" r="9" fill="COLOR" stroke="none"/><path d="M17 18a20 20 0 0 0 0 28M47 18a20 20 0 0 1 0 28M10 10a31 31 0 0 0 0 44M54 10a31 31 0 0 1 0 44"/>',
  grid: '<rect x="7" y="7" width="20" height="20" rx="4"/><rect x="37" y="7" width="20" height="20" rx="4"/><rect x="7" y="37" width="20" height="20" rx="4"/><rect x="37" y="37" width="20" height="20" rx="4"/>'
};
function icon(name, x, y, size, color) {
  return '<g transform="translate('+x+' '+y+') scale('+(size / 64)+')" stroke="'+color+'" stroke-width="5.5" stroke-linecap="round" stroke-linejoin="round" fill="none">' +
    shapes[name].replaceAll("COLOR", color) + '</g>';
}
function svg(contents) {
  return '<svg xmlns="http://www.w3.org/2000/svg" width="144" height="144" viewBox="0 0 144 144">'+contents+'</svg>';
}
function xml(s) {
  return String(s).replace(/[&<>"']/g, ch => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&apos;"})[ch]);
}
function label(s, y, size, color, x = 72, anchor = "middle") {
  return '<text x="'+x+'" y="'+y+'" text-anchor="'+anchor+'" font-family="Arial, sans-serif" font-size="'+size+'" font-weight="bold" fill="'+color+'">'+xml(s)+'</text>';
}
function face(bg, stroke, weight = 3) {
  return '<rect width="144" height="144" rx="13" fill="'+bg+'"/><rect x="3" y="3" width="138" height="138" rx="12" fill="none" stroke="'+stroke+'" stroke-width="'+weight+'"/>';
}

function home(market = false) {
  return svg('<defs><linearGradient id="a" x1="0%" y1="0%" x2="95%" y2="100%"><stop offset="0" stop-color="#3330a0"/><stop offset="1" stop-color="#131335"/></linearGradient></defs>' +
    face("url(#a)", "#736dff", 4) + (market ? icon("share", 21, 21, 102, cyan) :
      icon("share", 33, 13, 78, cyan) + label("SHARE", 122, 29, pale)));
}
function control(image, name, color, filled = false) {
  const bg = filled ? color : "#111c2f";
  const fg = filled ? ink : color;
  return svg(face(bg, filled ? color : "#293850") + icon(image, 41, 18, 62, fg) +
    label(name, 118, name.length > 8 ? 20 : name.length > 6 ? 25 : 28, filled ? ink : pale));
}
function message(image, lines, color = cyan) {
  return svg(face("#142036", "#30405c") + icon(image, 47, 10, 50, color) +
    lines.map((s, i) => label(s, (lines.length > 1 ? 90 : 104)+i*30, s.length > 8 ? 22 : 25, pale)).join(""));
}
const blank = svg(face("#080e1a", "#111b2b"));
const cancel = control("close", "Cancel", rose);
const back = control("back", "Back", pale);
const open = home();
const colors = {screens: cyan, windows: lilac};
const errorMessages = {
  setup: ["Gaming", "shortcut"],
  offline: ["Open", "Fluxer"], tray: ["Show", "Fluxer"], gone: ["Reopen", "Fluxer"],
  call: ["Join a", "call"], changed: ["Pick", "again"], helper: ["Helper", "error"],
  timeout: ["Timed", "out"], tabs: ["Check", "picker"], ambiguous: ["Check", "Fluxer"],
  minimized: ["Restore", "Fluxer"], unreadable: ["Check", "access"], unsupported: ["Use", "Fluxer"], automation: ["Check", "access"]
};

function glyphWidth(c) {
  if (/[iIjl'.,:!| ]/.test(c)) return 0.34;
  if (/[MW@%]/.test(c) || c.codePointAt(0) > 1023) return 1.05;
  return /[A-Z0-9]/.test(c) ? 0.75 : 0.63;
}
function clean(s) {
  return String(s).toWellFormed().replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069\ufffe\uffff]/gu, " ")
    .replace(/\s+/gu, " ").trim().slice(0, 360).toWellFormed() || "Untitled";
}
function wrap(s) {
  const words = clean(s).split(" ");
  const lines = [];
  let line = "", size = 0;
  for (const word of words) {
    const length = Array.from(word).reduce((n,c) => n + glyphWidth(c), 0);
    if (line && size + 0.34 + length > 5.55) { lines.push(line); line = ""; size = 0; }
    if (line) { line += " "; size += 0.34; }
    for (const c of word) {
      if (size + glyphWidth(c) > 5.55) { lines.push(line); line = ""; size = 0; }
      line += c;
      size += glyphWidth(c);
    }
  }
  if (line) lines.push(line);
  return lines;
}
function source(name, index, category, selected, pending, tick) {
  const tone = selected ? green : colors[category], fg = selected ? ink : pale;
  const lines = wrap(name);
  const pages = Math.ceil(lines.length / 3);
  const part = selected ? tick % pages : 0;
  const shown = lines.slice(part * 3, part * 3 + 3);
  if (!selected && pages > 1) shown[2] = Array.from(shown[2]).slice(0, 6).join("") + "…";
  const mark = pending ? "clock" : selected ? "check" : category === "screens" ? "screen" : "window";
  const shade = category === "screens" ? "#0e3347" : "#292143";
  return svg(face(selected ? green : shade, tone, 4) +
    icon(mark, 13, 11, 33, selected ? ink : tone) +
    label(selected && pages > 1 ? (part+1)+"/"+pages : String(index+1).padStart(2, "0"), 36, 22, selected ? ink : tone, 129, "end") +
    shown.map((line, n) => label(line, 72+(3-shown.length)*13+n*27, 21, fg)).join(""));
}
function draw(m, tick = 0) {
  const keys = Array(8).fill(blank);
  keys[4] = cancel;
  switch (m.mode) {
    case "idle":
      keys[0] = open;
      keys[4] = back;
      break;
    case "list": {
      const isScreen = m.category === "screens";
      const pages = Math.max(1, Math.ceil(m.names.length / 4));
      for (let k = 0; k < 4; k++) {
        const index = 4*m.page + k;
        if (index < m.names.length)
          keys[k] = source(m.names[index], index, m.category, m.selected === index, m.pending === index, tick);
      }
      if (!m.names.length) keys[0] = message("warn", ["No", isScreen ? "screens" : "windows"], rose);
      keys[5] = control("screen", "Monitors", cyan, isScreen);
      keys[6] = control("window", "Windows", lilac, !isScreen);
      if (m.selected >= 0) keys[7] = control("share", "Share", green, true);
      else if (pages > 1) keys[7] = control("next", (pages < 100 ? "Next " : "")+(m.page+1)+"/"+pages, pale);
      else keys[7] = control("again", "Refresh", pale);
      if (m.pending != null) keys[7] = blank;
      break;
    }
    case "live":
      keys[0] = message("live", ["Sharing"], green);
      keys[4] = back;
      keys[7] = control("stop", "Stop", rose, true);
      break;
    case "error":
      keys[0] = message("warn", errorMessages[m.code] || ["Check", "Fluxer"], rose);
      keys[7] = control("again", "Retry", cyan);
      break;
    case "success":
      keys[0] = message("check", [m.stopped ? "Stopped" : "Sharing"], green);
      keys[4] = blank;
      break;
    case "check":
      keys[0] = message("warn", ["Check", "Fluxer"], rose);
      keys[4] = back;
      break;
    case "busy":
      keys[0] = message("clock", [{opening:"Opening", windows:"Windows", screens:"Monitors", stopping:"Stopping", sharing:"Starting"}[m.step] || "Loading"]);
      if (["stopping","sharing"].includes(m.step)) keys[4] = blank;
      break;
  }
  return keys;
}
const dataUri = image => "data:image/svg+xml;base64," + Buffer.from(image).toString("base64");
module.exports = {draw, home, icon, svg, blank, message, dataUri, wrap, clean, errorMessages};
