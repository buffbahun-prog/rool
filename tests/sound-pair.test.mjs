import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import vm from "node:vm";
import {describe,readDescription,connectRoutes,routesFor} from "../public/dist/file-transfer/src/sound/description.js";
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
        const {description,candidates,session,audible:mode}=received[0];
        assert.equal(mode,audible);
        assert.equal(session,0xfedcba98);
        assert.equal(description.type,type);
        for(const line of source.sdp.split("\r\n").filter(l=>l.startsWith("a=")&&!l.startsWith("a=candidate")))
            assert.ok(description.sdp.split("\r\n").includes(line));
        assert.doesNotMatch(description.sdp,/a=candidate:|a=end-of-candidates/);
        assert.match(description.sdp,/a=ice-options:trickle/);
        assert.ok(candidates[0].candidate.includes("192.168.1.23 54321 typ host"));
        assert.ok(candidates[1].candidate.includes(mdns+" 54321 typ host"));
        assert.ok(candidates.every(c=>c.usernameFragment==="o7+F" && c.sdpMid==="0" && c.sdpMLineIndex===0));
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
    const {candidates}=readDescription(raw,"offer");
    assert.match(candidates[0].candidate,/fd00::1/);
    assert.equal(candidates.length,1);
});

test("a private Wi-Fi candidate survives a crowded frame even with lower ICE priority",()=>{
    const candidates = Array.from({length:5},(_,i)=>host(i+mdns.slice(1)));
    candidates.push(host("192.168.10.123").replace("2122260223","100"));
    const frame=describe(fixture("offer",[]),42,false,candidates);
    assert.ok(frame.length<=140);
    const routes=readDescription(frame,"offer").candidates;
    assert.match(routes[0].candidate,/192\.168\.10\.123/);
    assert.ok(routes.length<6);
});

test("an optional private address reuses only signaled ports and keeps the originals",()=>{
    const {candidates}=readDescription(describe(fixture(),42,false),"offer");
    assert.equal(routesFor(candidates),candidates);
    const routes=routesFor(candidates,"192.168.0.2");
    assert.equal(routes.length,2);
    assert.match(routes[0].candidate,/\.local /);
    assert.match(routes[1].candidate,/192\.168\.0\.2 54321 typ host$/);
    assert.equal(routes[1].usernameFragment,routes[0].usernameFragment);
    assert.equal(routesFor(routes,"192.168.0.2").length,2);
    for (const address of ["8.8.8.8","127.0.0.1","192.168.1.2 80","10.0.1.256","192.168.1.1\r\n"]) {
        assert.throws(()=>routesFor(candidates,address));
    }
});

test("route checks require stable descriptions and tolerate one rejected candidate",async()=>{
    const {candidates}=readDescription(describe(fixture(),42,false),"offer");
    const routes=routesFor(candidates,"10.0.0.1");
    const seen=[];
    const pc={localDescription:{},remoteDescription:{},signalingState:"have-remote-offer",
        async addIceCandidate(route){
            seen.push(route);
            if(route.candidate.includes(".local")) throw new Error("unresolvable");
        }};
    await assert.rejects(connectRoutes(pc,routes),/incomplete/);
    assert.equal(seen.length,0);
    pc.signalingState="stable";
    assert.equal(await connectRoutes(pc,routes),1);
    assert.deepEqual(seen,routes);
    await assert.rejects(connectRoutes(pc,candidates),/rejected all/);
});
