import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import vm from "node:vm";
import {describe,reader,routeCounts} from "../public/dist/file-transfer/src/sound/description.js";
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
        source.sdp+=routes.join("\r\n")+"\r\na=end-of-candidates\r\n";
        const frames=describe(source,0xfedcba98,audible);
        assert.ok(frames.length>1);
        const tx=modem.init(modem.getDefaultParameters()),rx=modem.init(modem.getDefaultParameters());
        const read=reader(type,0xfedcba98);
        const received=[];
        for (const frame of frames) {
            assert.ok(frame.length<=140);
            const samples=waveform(modem,tx,frame,audible,true);
            if (frame.length===140) assert.ok(samples.length/48000 < 5);
            const padded=new Float32Array(Math.ceil((samples.length+19200)/1024)*1024);
            padded.set(samples);
            for(let pos=0;pos<padded.byteLength;pos+=4096) {
                const raw=modem.decode(rx,new Uint8Array(padded.buffer,pos,4096));
                if(raw.length) received.push(read(new Uint8Array(raw)));
            }
        }
        assert.equal(received.length,frames.length);
        assert.ok(received.slice(0,-1).every(v=>!v));
        const {description,session,audible:mode}=received.at(-1);
        assert.equal(mode,audible);
        assert.equal(session,0xfedcba98);
        assert.deepEqual(description,source);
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

test("sound rejects oversized messages and unsupported media before playback",()=>{
    const many=Array.from({length:130},(_,i)=>"192.168.2."+(i+1));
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

test("preserve the entire description including duplicate endpoints and browser extensions",()=>{
    const offer=fixture("offer",["192.168.1.2","192.168.1.2","2001:db8::3",mdns]);
    offer.sdp+=host("192.168.1.2").replace("UDP","tcp")+" tcptype passive\r\na=x-extension:unchanged\r\na=end-of-candidates\r\n";
    const packet=readDescription(describe(offer,9,true),"offer",9);
    assert.deepEqual(packet.description,offer);
    assert.ok(!("candidates" in packet));
});

test("reject incomplete and non-host descriptions as a whole",()=>{
    assert.throws(()=>describe(fixture("offer",[]),1,false),/No local address/);
    for(const kind of ["srflx","relay"]) {
        const answer=fixture("answer");
        answer.sdp+=host("203.0.113.1").replace("typ host","typ "+kind)+"\r\n";
        assert.throws(()=>describe(answer,1,false),/Unsupported/);
    }
});

test("a v4 frame cannot start a v5 session",()=>{
    const read=reader("offer");
    for(const frame of describe(fixture(),1,false)) {
        assert.equal(frame[1],53);
        frame[1]=52;
        assert.equal(read(frame),undefined);
    }
});

test("sound pairing reports route types without disclosing network details",()=>{
    const source=fixture("answer",["192.168.1.7",mdns,"fd00::1"]);
    source.sdp+=host("10.0.0.2").replace("UDP","tcp")+" tcptype active\r\n";
    assert.equal(routeCounts(source.sdp),"1 IPv4, 1 IPv6, 1 mDNS, 1 TCP");
});

test("full numeric identifiers and repeated addresses round-trip exactly",()=>{
    for(const id of ["00004568","18446744073709551615","18446744073709551616","123456789012345678901234567890"]) {
        const source=fixture("answer",["10.100.2.3","192.168.101.234","10.100.2.3","192.168.101.234"]);
        source.sdp=source.sdp.replace("o=- 1 1","o=- "+id+" 2").replaceAll("candidate:1 ","candidate:4294967295 ");
        assert.deepEqual(readDescription(describe(source,42,false),"answer",42).description,source);
    }
});

test("two-interface offer and single-interface answer fit a 15 second audio budget",async()=>{
    const modem=await vm.runInThisContext("(function(process){"+readFileSync("public/assets/ggwave.js","utf8")+"\nreturn ggwave_factory;})()")({print(){}})
    modem.disableLog(); const id=modem.init(modem.getDefaultParameters());
    let seconds=.65
    for (const type of ['offer','answer']) {
    const hosts=type==='offer'?['192.168.43.1','10.151.194.32']:['192.168.43.120']
    const lines=['v=0','o=- 123456789123456789 2 IN IP4 127.0.0.1','s=-','t=0 0','a=group:BUNDLE 0','a=extmap-allow-mixed','a=msid-semantic: WMS','m=application 53452 UDP/DTLS/SCTP webrtc-datachannel','c=IN IP4 '+hosts[0]]
    for(const tcp of [false,true]) hosts.forEach((ip,i)=>lines.push(
        'a=candidate:'+(2418245692-i-(tcp?1234:0))+' 1 '+(tcp?'tcp 1518280447':'udp 2122260223')+' '+ip+' '+(tcp?'9 typ host tcptype active':(53452+i)+' typ host')+' generation 0 network-id '+(i+1)+' network-cost 10'))
    lines.push('a=ice-ufrag:o7+F','a=ice-pwd:12345678901234567890/a','a=ice-options:trickle','a=fingerprint:sha-256 '+Array(32).fill('AA').join(':'),'a=setup:'+(type==='offer'?'actpass':'active'),'a=mid:0','a=sctp-port:5000','a=max-message-size:262144','')
    const a={type,sdp:lines.join('\r\n')}
    const frames=describe(a,1,false);
    const duration=frames.reduce((n,f)=>n+waveform(modem,id,f,false,true).length/48000,0)+.4*(frames.length-1)
    seconds+=duration;
    assert.deepEqual(frames.map(reader(type,1)).at(-1).description,a);
    }
    modem.free(id);
    assert.ok(seconds < 15, "sample waveform duration including pauses: "+seconds);
});
