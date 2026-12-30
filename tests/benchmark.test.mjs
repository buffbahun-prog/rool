import test from "node:test";
import assert from "node:assert/strict";
import { Probe } from "../public/dist/file-transfer/src/benchmark/probe.js";
import { MiB, sample, chunk } from "../public/dist/file-transfer/src/benchmark/sample.js";

test("raw pass requires all data and verified pass waits for the receiver", async () => {
    let started = 0;
    const reports = [], outbound = [], inbound = [];
    const done = (...metrics) => reports.push(metrics);
    const host = new Probe(true, 8, () => {}, done);
    const guest = new Probe(false, 32, () => {}, done);
    const send = packet => outbound.push(packet);
    host.attach({send}, {send});
    guest.attach({send: packet => inbound.push(packet)}, {});
    await assert.rejects(host.sendRaw(() => started++, 65536), /65536/);
    await host.sendRaw(() => started++);
    host.sampleQueue(200);
    await host.sendRaw(() => started++);
    assert.equal(outbound.length, 1 + 8 * MiB / chunk);
    while (outbound.length) {
        assert.equal(inbound.length, 0);
        guest.receive(outbound.shift());
    }
    assert.equal(guest.size, 8);
    assert.equal(started, 0);
    host.receive(inbound.shift());
    assert.equal(started, 1);
    const file = {fileId: 0, fileSize: 8 * MiB, totalChunks: 64, fileName: "existing"};
    assert.throws(() => guest.validate([file, file]));
    assert.throws(() => guest.validate([{...file, fileSize: 1}]));
    guest.validate([file]);
    assert.equal(file.fileName, guest.temporaryName);
    host.sampleQueue(100);
    host.sampleQueue(50);
    assert.equal(reports.length, 0);
    guest.verified();
    host.receive(inbound.shift());
    assert.equal(reports.length, 1);
    guest.receive(outbound.shift());
    assert.deepEqual(reports[0], reports[1]);
    assert.equal(reports[0][2], 200);
    assert.equal(reports[0][3], 100);
});

test("reject invalid sizes, malformed messages and premature verification", () => {
    const guest = new Probe(false, 8, () => {}, () => assert.fail());
    assert.throws(() => sample(1024));
    assert.throws(() => guest.receive(Uint8Array.of(240, 255)));
    assert.throws(() => guest.receive(Uint8Array.of(243)));
    guest.receive(Uint8Array.of(240, 8));
    assert.throws(() => guest.receive(Uint8Array.of(241, 1)));
    assert.throws(() => guest.receive(Uint8Array.of(240, 8)));
    assert.throws(() => guest.validate([]));
});
