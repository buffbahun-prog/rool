import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import vm from "node:vm";
import {waveform} from "../public/dist/file-transfer/src/sound/codec.js";
import {beacon, readBeacon} from "../public/dist/file-transfer/src/sound/readiness.js";
import {frames, reader, limit} from "../public/dist/file-transfer/src/sound/packet.js";

const file = size => ({name:"नमस्ते.bin",data:Uint8Array.from({length:size},(_,i)=>i*43)});
function receive(packets) {
    const read = reader(()=>{});
    for (const packet of packets) {
        const result = read(packet);
        if (result) return result;
    }
}

test("reject blank, oversized, unknown, damaged and truncated messages", () => {
    for (const text of [" ","🚀".repeat(limit/4+1)]) assert.throws(()=>frames({text}));
    assert.throws(()=>frames(file(limit+1)));
    assert.throws(()=>frames({...file(0),name:"a".repeat(256)}));
    const [frame] = frames({text:"Hi"});
    for (const i of frame.keys()) {
        const damaged = frame.slice();
        damaged[i] ^= 1;
        assert.equal(receive([damaged]),undefined);
    }
    assert.equal(receive([frame.subarray(0,7)]),undefined);
});

test("binary and multiline UTF-8 preserve exact content, including empty files", () => {
    for (const item of [file(0),file(1),file(310),file(limit),{text:"🚀".repeat(limit/4)},{text:"\uFEFFhello\nनमस्ते\n"}]) {
        const packets = frames(item);
        assert.ok(packets.every(p=>p.length<=140));
        assert.deepEqual(receive(packets.reverse()),item);
    }
    const safe = receive(frames({...file(1),name:"../malicious\\name\u202e.txt"}));
    assert.equal(safe.name,"_malicious_name_.txt");
});

test("repair one lost part per protected group, ignore duplicates and unrelated broadcasts", () => {
    const item = file(980);
    const packets = frames(item);
    const lost = packets.filter(p=>p[3]!==1 && p[3]!==5);
    assert.deepEqual(receive([lost[0],...frames({text:"noise"}),...lost]),item);
    assert.equal(receive(lost.filter(p=>p[3]!==2)),undefined);
    const damaged = packets[1].slice();
    damaged[20] ^= 2;
    assert.deepEqual(receive([damaged,...lost.reverse()]),item);
});

test("both bands deliver UTF-8 and multipart binary through the WASM modem with synthetic noise", async () => {
    const factory = vm.runInThisContext("(function(process){"+readFileSync("public/assets/ggwave.js","utf8")+"\nreturn ggwave_factory;})()");
    const modem = await factory({print() {}});
    modem.disableLog();
    const tx = modem.init(modem.getDefaultParameters());
    const rx = modem.init(modem.getDefaultParameters());
    let seed = 17;
    for (const audible of [true,false]) for (const item of [{text:"Hello Rool"},{text:"नमस्ते"},{text:"🚀".repeat(16)},file(260)]) {
        const received = [];
        for (const packet of frames(item)) {
            const signal = waveform(modem,tx,packet,audible);
            const samples = new Float32Array(signal.length+19456);
            samples.set(signal,2315);
            for (let i=0;i<samples.length;i++) {
                seed = (Math.imul(seed,1664525)+1013904223)>>>0;
                samples[i] += .01*(seed/4294967296-.5);
            }
            for (let pos=0;pos<samples.byteLength;pos+=4096) {
                const raw = modem.decode(rx,new Uint8Array(samples.buffer,pos,4096));
                if (raw.length) received.push(new Uint8Array(raw));
            }
        }
        assert.deepEqual(receive(received),item);
    }
    modem.free(tx);
    modem.free(rx);
});

test("discovery rejects damaged or truncated invitations and replies", () => {
    for (const ready of [false,true]) {
        const frame = beacon(0xf0123456,true,ready);
        assert.equal(readBeacon(frame.subarray(0,10)),undefined);
        for (const i of frame.keys()) {
            const damaged = frame.slice();
            damaged[i] ^= 1;
            assert.equal(readBeacon(damaged),undefined);
        }
    }
});

test("two modems exchange invitations and repeated replies on either band", async () => {
    const factory = vm.runInThisContext("(function(process){"+readFileSync("public/assets/ggwave.js","utf8")+"\nreturn ggwave_factory;})()");
    const modem = await factory({print() {}});
    modem.disableLog();
    const sender = modem.init(modem.getDefaultParameters());
    const other = await factory({print() {}});
    other.disableLog();
    const receiver = other.init(other.getDefaultParameters());
    const session = 0xfe123456;
    for (const audible of [false,true]) for (const ready of [false,true,false,true]) {
        const signal = waveform(ready ? other : modem,ready ? receiver : sender,beacon(session,audible,ready),audible);
        const listener = ready ? modem : other;
        let seed = 17;
        const samples = new Float32Array(signal.length+19456);
        samples.set(signal,2315);
        for (let i=0;i<samples.length;i++) {
            seed = (Math.imul(seed,1664525)+1013904223)>>>0;
            samples[i] += .01*(seed/4294967296-.5);
        }
        const received = [];
        for (let pos=0;pos<samples.byteLength;pos+=4096) {
            const raw = listener.decode(ready ? sender : receiver,new Uint8Array(samples.buffer,pos,4096));
            if (raw.length) received.push(readBeacon(new Uint8Array(raw)));
        }
        assert.deepEqual(received,[{session,audible,ready}]);
    }
    modem.free(sender);
    other.free(receiver);
});
