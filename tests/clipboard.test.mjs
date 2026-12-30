import test from "node:test";
import assert from "node:assert/strict";
import { ClipboardLink, clipLimit } from "../public/dist/file-transfer/src/core/clipboard-link.js";
import { generateTemporaryTransferKey } from "../public/dist/file-transfer/src/crypto/encrypt-decrypt.js";
import { DataType } from "../public/dist/file-transfer/src/types.js";

async function fixture() {
    const messages = [[], []], frames = [[], []];
    const links = messages.map(log => new ClipboardLink(text => log.push(text)));
    const keys = await Promise.all(links.map(() => generateTemporaryTransferKey()));
    const connect = () => links.forEach((link, i) => link.connect({
        readyState: "open",
        send(packet) {
            assert.equal(packet[0], DataType.Clipboard);
            frames[i].push(packet);
            queueMicrotask(() => links[1-i].receive(packet.subarray(1)));
        },
    }, keys[i], keys[1-i]));
    connect();
    return {links, messages, frames, connect};
}

test("both devices send simultaneously, exchange encrypted receipts and ignore duplicates", async () => {
    const {links:[a,b],messages,frames} = await fixture();
    const text = "नमस्ते 🌞\n<b>plain text</b>";
    await Promise.all([a.send(text), b.send("link to copy")]);
    assert.deepEqual(messages,[["link to copy"],[text]]);
    assert.equal(frames[0].length,2);
    assert.equal(new TextDecoder().decode(frames[0][0]).includes(text),false);
    await b.receive(frames[0][0].subarray(1));
    assert.equal(messages[1].length,1);
});

test("limit counts UTF-8 bytes and the same session survives rejected input", async () => {
    const {links:[a,b],messages} = await fixture();
    await assert.rejects(a.send(""),/Enter text/);
    await assert.rejects(a.send("🍌".repeat(clipLimit / 4 + 1)),/48 KiB/);
    await assert.rejects(b.receive(new Uint8Array(1)),/Invalid/);
    await a.send("x".repeat(clipLimit));
    assert.equal(messages[1][0].length,clipLimit);
});

test("no delivery without receipt and no stale send after disconnect", async () => {
    const {links:[a],connect,messages} = await fixture();
    const sending = a.send("interrupted");
    a.suspend();
    await assert.rejects(sending,/unconfirmed/);
    await assert.rejects(a.send("offline"),/disconnected/);
    connect();
    await a.send("resumed");
    assert.deepEqual(messages[1],["resumed"]);
    a.end();
    assert.equal(a.paired,false);
    await assert.rejects(a.send("ended"),/disconnected/);
});

test("concurrent messages tie and a reply advances past the last received message", async () => {
    const {links:[a,b]} = await fixture();
    const orders = [];
    const track = id => orders.push(id);
    await Promise.all([a.send("one", track), b.send("two", track)]);
    await a.send("three", track);
    await a.send("four", track);
    await b.send("five", track);
    assert.deepEqual(orders,[1,1,2,3,4]);
});

test("typing is separate from messages and stale presence cannot restart the animation", async () => {
    const key = await generateTemporaryTransferKey();
    const frames = [], states = [];
    const a = new ClipboardLink(assert.fail);
    const b = new ClipboardLink(assert.fail, active => states.push(active));
    const channel = {readyState:"open",send:packet=>frames.push(packet.subarray(1))};
    a.connect(channel,key,key);
    b.connect(channel,key,key);
    await a.write(3,1);
    await a.write(4,2);
    for (const packet of [frames[0], frames[1], frames[0]]) {
        assert.equal(packet.length,33);
        await b.receive(packet);
    }
    assert.deepEqual(states,[true,false]);
});
