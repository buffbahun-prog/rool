import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import vm from "node:vm";
import {describe,reader,connectRoutes,routesFor,routeSummary} from "../public/dist/file-transfer/src/sound/description.js";
import {PeerTransfer} from "../public/dist/file-transfer/src/core/peer-transfer.js";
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

function readDescription(frames,type,session) {
    const read = reader(type,session);
    return frames.map(read).at(-1);
}

test("browser SDP and full ICE lines survive multi-part ggwave playback in both bands",async()=>{
    const factory = vm.runInThisContext("(function(process){"+readFileSync("public/assets/ggwave.js","utf8")+"\nreturn ggwave_factory;})()");
    const modem = await factory({print() {}});
    modem.disableLog();
    for(const type of ["offer","answer"]) for(const audible of [false,true]) {
        const source=fixture(type,[]);
        source.sdp=source.sdp.replace("a=group:", "a=extmap-allow-mixed\r\na=msid-semantic: WMS\r\na=ice-options:trickle\r\na=group:");
        const routes=[host(mdns),host("192.168.1.23").replace("candidate:1","candidate:37282386")+" ufrag o7+F network-id 3 network-cost 10"];
        const frames=describe(source,0xfedcba98,audible,routes);
        assert.ok(frames.length>1);
        const tx=modem.init(modem.getDefaultParameters()),rx=modem.init(modem.getDefaultParameters());
        const read=reader(type,0xfedcba98);
        const received=[];
        for (const frame of frames) {
            assert.ok(frame.length<=140);
            const samples=waveform(modem,tx,frame,audible);
            const padded=new Float32Array(Math.ceil((samples.length+19200)/1024)*1024);
            padded.set(samples);
            for(let pos=0;pos<padded.byteLength;pos+=4096) {
                const raw=modem.decode(rx,new Uint8Array(padded.buffer,pos,4096));
                if(raw.length) received.push(read(new Uint8Array(raw)));
            }
        }
        assert.equal(received.length,frames.length);
        assert.ok(received.slice(0,-1).every(v=>!v));
        const {description,candidates,session,audible:mode}=received.at(-1);
        assert.equal(mode,audible);
        assert.equal(session,0xfedcba98);
        assert.deepEqual(description,source);
        assert.deepEqual(candidates.map(c=>c.candidate),routes.map(r=>r.slice(2)));
        assert.ok(candidates.every(c=>c.usernameFragment==="o7+F" && c.sdpMid==="0" && c.sdpMLineIndex===0));
        modem.free(tx);
        modem.free(rx);
    }
});

test("ignore echoes, mixed sessions, duplicate parts, truncation and damaged bytes",()=>{
    const raw=describe(fixture("answer",[mdns,"192.168.1.23"]),42,false);
    assert.equal(readDescription(raw,"offer"),undefined);
    assert.equal(readDescription(raw,"answer",43),undefined);
    const read=reader("answer",42);
    for (const frame of raw) for (const i of frame.keys()) {
        const copy=frame.slice();
        copy[i]^=1;
        assert.equal(read(copy),undefined);
        assert.equal(read(frame.slice(0,i)),undefined);
    }
    assert.equal(read(raw.at(-1)),undefined);
    assert.equal(read(raw.at(-1)),undefined);
    assert.ok(raw.slice(0,-1).map(read).at(-1));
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

test("all supported local candidates survive a crowded message",()=>{
    const candidates = Array.from({length:5},(_,i)=>host(i+mdns.slice(1)));
    candidates.push(host("192.168.10.123").replace("2122260223","100"));
    const frame=describe(fixture("offer",[]),42,false,candidates);
    assert.ok(frame.length>1);
    const routes=readDescription(frame,"offer").candidates;
    assert.deepEqual(routes.map(r=>r.candidate),candidates.map(r=>r.slice(2)));
});

test("an optional private address reuses only signaled ports and keeps the originals",()=>{
    const {candidates}=readDescription(describe(fixture(),42,false),"offer");
    assert.equal(routesFor(candidates),candidates);
    const routes=routesFor(candidates,"192.168.0.2");
    assert.equal(routes.length,2);
    assert.match(routes[0].candidate,/\.local /);
    assert.match(routes[1].candidate,/192\.168\.0\.2 54321 typ host generation 0$/);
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
    const peer=Object.assign(Object.create(PeerTransfer.prototype),{pc,rejectedRoutes:0,pendingCandidates:[]});
    await assert.rejects(connectRoutes(peer,routes),/incomplete/);
    assert.equal(seen.length,0);
    pc.signalingState="stable";
    assert.equal(await connectRoutes(peer,routes),1);
    assert.deepEqual(seen,routes);
    await assert.rejects(connectRoutes(peer,candidates),/rejected all/);
});

test("sound rejects oversized messages and unsupported media before playback",()=>{
    const many=Array.from({length:70},(_,i)=>"192.168.2."+(i+1));
    assert.throws(()=>describe(fixture("offer",many),1,false),/Too many/);
    const source=fixture();
    source.sdp+="m=audio 9 UDP/TLS/RTP/SAVPF 111\r\n";
    assert.throws(()=>describe(source,1,false),/Unsupported/);
});

test("a lost part cannot be filled by another pairing attempt",()=>{
    const offer=fixture("offer",[mdns,"192.168.0.13"]);
    const first=describe(offer,42,false), second=describe(offer,43,false);
    const read=reader("offer");
    assert.ok(first.length>1);
    assert.equal(read(first[0]),undefined);
    for(const frame of second) assert.equal(read(frame),undefined);
    assert.equal(first.slice(1).map(read).at(-1).session,42);
});

test("standard sound carries STUN, IPv6 and TCP alongside local routes",()=>{
    const routes = [
        host("192.168.1.17"),
        host("203.0.113.9").replace("typ host","typ srflx raddr 192.168.1.17 rport 54321"),
        host("2001:db8::4"),
        host(mdns).replace("UDP","tcp")+" tcptype active"
    ];
    const frames = describe(fixture("offer",[]),33,false,routes,true);
    const standard = frames.map(reader("offer",33,undefined,true)).at(-1);
    assert.deepEqual(standard.candidates.map(r=>r.candidate),routes.map(r=>r.slice(2)));
    assert.equal(routesFor([standard.candidates[1]],"192.168.1.4").length,1);
    const local = frames.map(reader("offer",33)).at(-1);
    assert.deepEqual(local.candidates,[standard.candidates[0],standard.candidates[3]]);
    const offline = describe(fixture("offer",[]),33,false,routes,false);
    assert.deepEqual(offline.map(reader("offer",33,undefined,true)).at(-1).candidates,local.candidates);
});

test("local-only receiver rejects a public-only answer and standard rejects invalid addresses",()=>{
    const frames = describe(fixture("answer",["203.0.113.9"]),34,false,[],true);
    assert.throws(()=>frames.map(reader("answer",34)),/shared local route/);
    for(const addr of ["127.0.0.1","::1","0.0.0.0","224.0.0.1","invalid.example"])
        assert.throws(()=>describe(fixture("offer",[addr]),34,false,[],true),/No usable/);
});

test("local sound combines event and SDP duplicates without merging protocols or ports",()=>{
    const udp=host("192.168.1.17").slice(2);
    const detailed=udp.replace("UDP","udp")+" ufrag o7+F network-id 3";
    const tcp=udp.replace("UDP","tcp")+" tcptype passive";
    const other=udp.replace("54321","54322");
    const lines=[udp,detailed,tcp,other];
    const frames=describe(fixture("offer",[]),17,false,lines);
    assert.deepEqual(readDescription(frames,"offer").candidates.map(r=>r.candidate),[detailed,tcp,other]);
    assert.equal(routeSummary(lines),"2 IPv4 UDP, 1 TCP");
    const standard=describe(fixture("offer",[]),17,false,lines,true);
    assert.equal(standard.map(reader("offer",17,undefined,true)).at(-1).candidates.length,4);
    assert.equal(readDescription(standard,"offer").candidates.length,3);
});

test("local sound route counts omit addresses and prefer higher priorities",()=>{
    const ip=host("fd00::1").slice(2);
    const low=ip.replace("2122260223","99")+" network-id 3";
    const lines=[low,ip,host(mdns).slice(2)];
    assert.equal(routeSummary(lines),"1 IPv6 UDP, 1 mDNS UDP");
    const frames=describe(fixture("answer",[]),17,false,lines);
    assert.equal(readDescription(frames,"answer").candidates[0].candidate,ip);
});
