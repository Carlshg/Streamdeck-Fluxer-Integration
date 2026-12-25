import {test} from "node:test";
import assert from "node:assert/strict";
import {DeviceType} from "@elgato/schemas/streamdeck/plugins";
import manifest from "../dev.deckshare.fluxer.sdPlugin/manifest.json" with {type:"json"};
import {Deck, OPEN} from "../dev.deckshare.fluxer.sdPlugin/bin/plugin.js";

for (const [type, name] of [[DeviceType.StreamDeckNeo,"Neo"], [DeviceType.StreamDeckPlus,"Plus"]]) {
  test("Elgato's Stream Deck " + name + " opens the matching profile", t => {
    assert.ok(Number.isInteger(type));
    const profile = manifest.Profiles.find(p=>p.DeviceType===type);
    assert.equal(profile?.Name, "profiles/Fluxer-"+name);
    assert.notEqual(type, DeviceType.SCUFController);
    const sent=[];
    const deck=new Deck({uuid:"plugin",devices:[],send:message=>sent.push(message)});
    t.after(()=>deck.dispose());
    deck.handle({event:"deviceDidConnect",device:"physical",deviceInfo:{type,size:{columns:4,rows:2}}});
    for (const event of ["willAppear","keyDown"])
      deck.handle({event,device:"physical",action:OPEN,context:"key",payload:{}});
    assert.equal(sent.at(-1).event,"switchToProfile");
    assert.equal(sent.at(-1).payload.profile,profile.Name);
  });
}
