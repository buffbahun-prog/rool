import test from "node:test";
import assert from "node:assert/strict";
import {exchangeSDP} from "../public/dist/file-transfer/src/sound/pair.js";
import {describe,reader} from "../public/dist/file-transfer/src/sound/description.js";

function browser(type) {
    const pc = new EventTarget();
    pc.iceGatheringState = "new";
    pc[type==="offer"?"createOffer":"createAnswer"] = async () => ({type,sdp:"provisional"});
    pc.setLocalDescription = async initial => {
        assert.equal(initial.type,type);
        if (type==="answer") assert.equal(pc.remoteDescription.type,"offer");
        pc.iceGatheringState="gathering";
        pc.localDescription=initial;
        setImmediate(()=>{
            pc.localDescription={type,sdp:["v=0","m=application 9 UDP/DTLS/SCTP webrtc-datachannel",
                "a=ice-ufrag:abcd","a=ice-pwd:123456789012345678901234",
                "a=fingerprint:sha-256 "+Array(32).fill("AA").join(":"),
                "a=candidate:1 1 udp 2122260223 192.168.1.2 54321 typ host","a=end-of-candidates",""].join("\r\n")};
            pc.iceGatheringState="complete";
            pc.dispatchEvent(new Event("icegatheringstatechange"));
        });
    };
    pc.setRemoteDescription = async description => {
        assert.equal(pc.remoteDescription,undefined);
        pc.remoteDescription=description;
    };
    return pc;
}

test("sound exchanges only a completed offer and a completed answer",async()=>{
    const a=browser("offer"), b=browser("answer");
    const delivered={offer:Promise.withResolvers(),answer:Promise.withResolvers()};
    const messages=[];
    const send=async (description,id,audible)=>{
        messages.push(description.type);
        const frames=describe(description,id,audible);
        delivered[description.type].resolve(frames);
    };
    const receive=async (type,id)=>(await delivered[type].promise).map(reader(type,id)).at(-1);
    const signal=new AbortController().signal;
    await Promise.all([exchangeSDP(a,true,true,send,receive,signal),exchangeSDP(b,false,false,send,receive,signal)]);
    assert.deepEqual(messages,["offer","answer"]);
    assert.deepEqual(b.remoteDescription,a.localDescription);
    assert.deepEqual(a.remoteDescription,b.localDescription);
});

test("cancelling during gathering sends nothing",async()=>{
    const controller=new AbortController();
    let sent=false;
    const pending=exchangeSDP(browser("offer"),true,false,()=>{sent=true},()=>{},controller.signal);
    queueMicrotask(()=>controller.abort());
    await assert.rejects(pending,/stopped|abort/i);
    assert.equal(sent,false);
});

test("temporary device names match on both sides and do not expose the SDP",async()=>{
    const {alias}=await import("../public/dist/file-transfer/src/sound/pair.js");
    const description={type:"offer",sdp:"v=0\r\no=- 1234567890123456 2 IN IP4 127.0.0.1\r\n"};
    assert.equal(alias(description),"Comet 56");
    assert.equal(alias({type:"offer"}),"Rool device");
});
