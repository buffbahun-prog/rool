import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import vm from "node:vm";
import {pack, unpack, encode} from "../public/dist/file-transfer/src/sound/codec.js";

test("reject empty, oversized, unknown and corrupted messages", () => {
    for (const text of [" ", "🚀".repeat(17)]) assert.throws(() => pack(text,false));
    const frame = pack("Hello",true);
    for (const i of frame.keys()) {
        const damaged = frame.slice();
        damaged[i] ^= 1;
        assert.equal(unpack(damaged),undefined);
    }
    assert.equal(unpack(frame.subarray(0,7)),undefined);
});

test("both tone modes deliver UTF-8 through the bundled WASM modem with synthetic noise", async () => {
    const factory = vm.runInThisContext("(function(process){"+readFileSync("public/assets/ggwave.js","utf8")+"\nreturn ggwave_factory;})()");
    const modem = await factory({print() {}});
    modem.disableLog();
    const tx = modem.init(modem.getDefaultParameters());
    const rx = modem.init(modem.getDefaultParameters());
    let seed = 17;
    for (const audible of [true,false]) for (const text of ["Hello Rool","नमस्ते","🚀".repeat(16)]) {
        const signal = encode(modem,tx,text,audible);
        const samples = new Float32Array(signal.length+8192);
        samples.set(signal,2315);
        for (let i=0; i<samples.length; i++) {
            seed = (Math.imul(seed,1664525)+1013904223)>>>0;
            samples[i] += .01*(seed/4294967296-.5);
        }
        const results = [];
        for (let pos=0; pos<samples.byteLength; pos+=4096) {
            const raw = modem.decode(rx,new Uint8Array(samples.buffer,pos,4096));
            if (raw.length) results.push(unpack(new Uint8Array(raw)));
        }
        assert.deepEqual(results,[{text,audible}]);
    }
    modem.free(tx);
    modem.free(rx);
});
