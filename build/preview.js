"use strict";

const sharp = require("sharp");
const path = require("node:path");
const art = require("../dev.deckshare.fluxer.sdPlugin/bin/art.js");
const illustrative = [
  {mode:"list", category:"screens", names:["Screen 1","Screen 2"], page:0, selected:-1},
  {mode:"list", category:"windows", names:["Project notes","Studio","My game","Photos"], page:0, selected:2}
];

async function preview() {
  const size = 136, gap = 14, inset = 24;
  const block = 4*size + gap*3 + inset*2;
  const width = block*2+30, height = 2*size+gap+inset*2+74;
  const layers = [];
  let shapes = '<rect width="100%" height="100%" rx="22" fill="#141826"/>';
  for (let side=0; side<2; side++) {
    const x = 10 + (block + 10)*side;
    const c = side ? "#61f1b3" : "#58e2fc";
    shapes += '<rect x="'+x+'" y="62" width="'+block+'" height="'+(height-72)+'" rx="22" fill="#060911" stroke="#363c4d"/>'+
      '<circle cx="'+(x+26)+'" cy="33" r="6" fill="'+c+'"/>'+
      '<text font-family="Arial, sans-serif" font-size="24" font-weight="bold" fill="#f3f6ff" x="'+(x+44)+'" y="41">'+(side?"Window selected":"Choose a monitor")+'</text>';
    const images = art.draw(illustrative[side]);
    for (let j=0; j<8; j++) {
      const left = x + inset + (j%4)*(size+gap), top = 62 + inset + Math.floor(j/4)*(size+gap);
      const input = await sharp(Buffer.from(images[j]), {density:200}).resize(size,size).png().toBuffer();
      layers.push({input, left, top});
    }
  }
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="'+width+'" height="'+height+'">'+shapes+'</svg>';
  await sharp(Buffer.from(svg)).composite(layers).png().toFile(path.resolve(__dirname, "../out/DeckShare-Preview.png"));
}
preview().catch(e=>{ console.error(e); process.exitCode = 1; });
