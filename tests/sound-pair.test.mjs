import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import vm from "node:vm";
import {describe,readDescription} from "../public/dist/file-transfer/src/sound/description.js";
import {waveform} from "../public/dist/file-transfer/src/sound/codec.js";

const fingerprint = Array.from({length:32},(_,i)=>i.toString(16).padStart(2,"0")).join(":").toUpperCase();
const mdns = "a2345678-9012-3456-7890-abcdef123456.local";
const host = address => "a=candidate:1 1 UDP 2122260223 "+address+" 54321 typ host generation 0";
function fixture(type="offer",addresses=[mdns]) {
    return {type,sdp:[
        "v=0","o=- 1 1 IN IP4 127.0.0.1","s=-","t=0 0","a=group:BUNDLE 0",
        "m=application 9 UDP/DTLS/SCTP webrtc-datachannel","c=IN IP4 0.0.0.0",
        "a=ice-ufrag:o7+F","a=ice-pwd:12345678901234567890/a",
        "a=fingerprint:sha-256 "+fingerprint,"a=setup:"+(type==="offer"?"actpass":"active"),
        "a=mid:0","a=sctp-port:5000","a=max-message-size:262144",
        ...addresses.map(host),""
    ].join("\r\n")};
}

test("a data-only offer and answer each fit one acoustic burst with mDNS and IPv4 candidates",async()=>{
    const factory = vm.runInThisContext("(function(process){"+readFileSync("public/assets/ggwave.js","utf8")+"\nreturn ggwave_factory;})()");
    const modem = await factory({print() {}});
    modem.disableLog();
    for(const type of ["offer","answer"]) for(const audible of [false,true]) {
        const source=fixture(type,[mdns,"192.168.1.23"]);
        const frame=describe(source,0xfedcba98,audible);
        assert.ok(frame.length<=140);
        const tx=modem.init(modem.getDefaultParameters()),rx=modem.init(modem.getDefaultParameters());
        const samples=waveform(modem,tx,frame,audible);
        const received=[];
        for(let pos=0;pos<samples.byteLength;pos+=4096) {
            const raw=modem.decode(rx,new Uint8Array(samples.buffer,pos,4096));
            if(raw.length) received.push(readDescription(new Uint8Array(raw),type,0xfedcba98));
        }
        assert.equal(received.length,1);
        const {description,session,audible:mode}=received[0];
        assert.equal(mode,audible);
        assert.equal(session,0xfedcba98);
        assert.equal(description.type,type);
        for(const line of source.sdp.split("\r\n").filter(l=>l.startsWith("a=")&&!l.startsWith("a=candidate")))
            assert.ok(description.sdp.split("\r\n").includes(line));
        assert.ok(description.sdp.includes(mdns+" 54321 typ host"));
        assert.ok(description.sdp.includes("192.168.1.23 54321 typ host"));
        modem.free(tx);
        modem.free(rx);
    }
});

test("ignore self echoes, replies from another attempt, truncation and damaged bytes",()=>{
    const raw=describe(fixture("answer"),42,false);
    assert.equal(readDescription(raw,"offer"),undefined);
    assert.equal(readDescription(raw,"answer",43),undefined);
    for (const i of raw.keys()) {
        const copy=raw.slice();
        copy[i]^=1;
        assert.equal(readDescription(copy,"answer",42),undefined);
        assert.equal(readDescription(raw.slice(0,i),"answer",42),undefined);
    }
});

test("include only supported local UDP candidates, deduplicate trickle and fail clearly without a host",()=>{
    for(const host of ["8.8.8.8","127.0.0.1","server.example","192.168.1.999","::1"])
        assert.throws(()=>describe(fixture("offer",[host]),1,false),/local address/);
    const raw=describe(fixture("offer",[]),2,false,[host("fd00::1"),host("fd00::1"),
        host("10.0.0.2").replace("UDP","TCP"),host("10.0.0.3").replace("host","relay")]);
    const {description}=readDescription(raw,"offer");
    assert.match(description.sdp,/fd00::1/);
    assert.equal(description.sdp.match(/a=candidate/g).length,1);
});
