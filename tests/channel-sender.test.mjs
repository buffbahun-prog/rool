// Run npm run build first so these tests exercise the deployed JavaScript.
import { test } from "node:test";
import assert from "node:assert/strict";
import { getEventListeners } from "node:events";
import { ChannelSender } from "../public/dist/file-transfer/src/core/channel-sender.js";

const packet = new Uint8Array([1]);
const full = 9 * 1024 * 1024;

class Channel extends EventTarget {
    readyState = "open";
    bufferedAmount = 0;
    sends = 0;
    send() {
        this.sends++;
        this.bufferedAmount += 5 * 1024 * 1024;
    }
    drain() {
        this.bufferedAmount = this.bufferedAmountLowThreshold;
        this.dispatchEvent(new Event("bufferedamountlow"));
    }
}

test("workers share a drain listener and recheck capacity before sending", async () => {
    const channel = new Channel();
    const sender = new ChannelSender(channel);
    channel.bufferedAmount = full;
    const events = [];
    const send = () => sender.send(packet, () => events.push("pause"), () => events.push("resume"));
    const first = send();
    const second = send();
    assert.equal(getEventListeners(channel, "bufferedamountlow").length, 1);
    channel.drain();
    await first;
    assert.equal(channel.sends, 1);
    assert.deepEqual(events, ["pause", "pause", "resume"]);
    channel.drain();
    await second;
    assert.equal(channel.sends, 2);
    assert.equal(events.length, 4);
    assert.equal(getEventListeners(channel, "bufferedamountlow").length, 0);
});

for (const event of ["closing", "close", "error"]) {
    test(event + " cancels blocked sends without resuming workers", async () => {
        const channel = new Channel();
        const sender = new ChannelSender(channel);
        channel.bufferedAmount = full;
        const pending = sender.send(packet, undefined, assert.fail);
        channel.dispatchEvent(new Event(event));
        await assert.rejects(pending, /disconnected/);
        assert.equal(getEventListeners(channel, "bufferedamountlow").length, 0);
        channel.drain();
        assert.equal(channel.sends, 0);
    });
}

test("refuses a closed channel even with an empty buffer", async () => {
    const channel = new Channel();
    channel.readyState = "closed";
    await assert.rejects(new ChannelSender(channel).send(packet), /not open/);
    assert.equal(channel.sends, 0);
});

test("disconnect interrupts retry delay", async () => {
    const channel = new Channel();
    const pending = new ChannelSender(channel).sendUntilAck(packet, () => false);
    await Promise.resolve();
    channel.dispatchEvent(new Event("close"));
    await assert.rejects(pending, /disconnected/);
    assert.equal(channel.sends, 1);
});

for (const lastAck of [true, false]) {
    test(lastAck ? "accepts ACK during last delay" : "times out after 20 attempts", async t => {
        t.mock.timers.enable({ apis: ["setTimeout"] });
        const channel = new Channel();
        let received = false;
        const pending = new ChannelSender(channel).sendUntilAck(packet, () => received);
        for (let attempt = 1; attempt <= 20; attempt++) {
            await Promise.resolve();
            assert.equal(channel.sends, attempt);
            channel.bufferedAmount = 0;
            if (attempt === 20) received = lastAck;
            t.mock.timers.tick(500 * attempt);
            await Promise.resolve();
        }
        if (lastAck) await pending;
        else await assert.rejects(pending, /Ack timeout/);
    });
}
