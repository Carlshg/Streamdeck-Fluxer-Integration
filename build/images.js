"use strict";

const sharp = require("sharp");
const path = require("node:path");
const out = path.resolve(__dirname, "../dev.deckshare.fluxer.sdPlugin/images");
const art = require("../dev.deckshare.fluxer.sdPlugin/bin/art.js");
const glyph = name => art.svg(art.icon(name, 6, 6, 132, "#ffffff"));
const images = {
  plugin: [art.home(true), 256],
  share: [art.home(), 72],
  idle: [art.blank, 72],
  category: [glyph("share"), 28],
  action: [glyph("share"), 20],
  grid: [glyph("grid"), 20]
};
(async () => {
  for (const [name, [svg, size]] of Object.entries(images)) for (const scale of [1,2]) {
    const file = path.join(out, name + (scale === 2 ? "@2x" : "") + ".png");
    await sharp(Buffer.from(svg), {density: 288}).resize(size*scale, size*scale).png().toFile(file);
  }
})().catch(err => {console.error(err); process.exitCode = 1;});
