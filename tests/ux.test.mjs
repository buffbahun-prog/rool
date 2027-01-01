import test from "node:test";
import assert from "node:assert/strict";
import { SenderWS } from "../public/dist/file-transfer/ws/sender-ws.js";
import { RecieverWS } from "../public/dist/file-transfer/ws/reciever-ws.js";
import { microphoneHint } from "../public/dist/file-transfer/src/sound/microphone.js";
import { soundtrack } from "../public/dist/file-transfer/src/game/feedback.js";

function mock(t,name,value) {
    const prior = Object.getOwnPropertyDescriptor(globalThis,name);
    Object.defineProperty(globalThis,name,{value,configurable:true});
    t.after(() => prior ? Object.defineProperty(globalThis,name,prior) : Reflect.deleteProperty(globalThis,name));
}

test("cancel before pairing notifies the other device once, ordinary room shutdown stays silent", async t => {
    const active = new Set();
    mock(t,"location",{protocol:"https:",host:"rool.test"});
    mock(t,"fetch", async () => ({json:async () => ({code:"ABCDE"})}));
    mock(t,"WebSocket",class extends EventTarget {
        static OPEN = 1;
        readyState = 1;
        constructor() {
            super();
            active.add(this);
            queueMicrotask(() => this.dispatchEvent(new Event("open")));
        }
        send(data) {
            for (const ws of active) if (ws!==this) ws.onmessage({data});
        }
        close() { this.readyState = 3; active.delete(this); }
    });
    for (const senderCancels of [true,false]) {
        const sender = new SenderWS(), receiver = new RecieverWS();
        const events = [];
        sender.on("cancelled", () => events.push("sender"));
        receiver.on("cancelled", () => events.push("receiver"));
        await sender.init();
        await receiver.init("ABCDE");
        const cancelling = senderCancels ? sender : receiver;
        cancelling.cancelInvite();
        cancelling.cancelInvite();
        sender.close();
        receiver.close();
        assert.deepEqual(events,[senderCancels ? "receiver" : "sender"]);
        assert.equal(active.size,0);
    }
    const host = new SenderWS(), guest = new RecieverWS();
    guest.on("cancelled", () => assert.fail("ordinary close must not cancel a transfer"));
    await host.init();
    await guest.init("ABCDE");
    host.close();
    guest.close();
});

test("sound distinguishes blocked, absent and busy microphones", () => {
    assert.match(microphoneHint(new DOMException("", "NotAllowedError")), /site settings/);
    assert.match(microphoneHint(new DOMException("", "NotFoundError")), /No microphone/);
    assert.match(microphoneHint(new DOMException("", "NotReadableError")), /other apps/);
    assert.equal(microphoneHint(new Error("Pairing stopped")),undefined);
});

test("music preference follows the player between games", t => {
    const prefs = new Map();
    mock(t,"localStorage",{getItem:key=>prefs.get(key),setItem:(key,v)=>prefs.set(key,v)});
    mock(t,"Audio",class { pause(){} play(){assert.fail("muted game must stay quiet");} });
    const button = {setAttribute(){}};
    soundtrack(button,false);
    button.onclick();
    const second = {setAttribute(){}};
    soundtrack(second,true)(true);
    assert.equal(second.textContent,"Music off");
});
