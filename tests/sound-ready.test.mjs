import test from "node:test";
import assert from "node:assert/strict";
import {pairBySound} from "../public/dist/file-transfer/src/sound/pair.js";
import {beacon,readBeacon} from "../public/dist/file-transfer/src/sound/readiness.js";

test("sender retries discovery and waits for its own matching acknowledgment before creating SDP",async t=>{
    let port, offers=0;
    const frames=[], timers=new Map();
    function mock(name,value) {
        const old=Object.getOwnPropertyDescriptor(globalThis,name);
        Object.defineProperty(globalThis,name,{value,configurable:true});
        t.after(()=>old ? Object.defineProperty(globalThis,name,old) : Reflect.deleteProperty(globalThis,name));
    }
    const track={stop(){}};
    mock("window",{isSecureContext:true,setTimeout(fn,ms){timers.set(ms,fn);return ms;}});
    mock("clearTimeout",id=>timers.delete(id));
    mock("navigator",{mediaDevices:{getUserMedia:async()=>({getTracks:()=>[track],getAudioTracks:()=>[track]})}});
    mock("document",{createElement:()=>({}),head:{appendChild:s=>s.onload()}});
    mock("ggwave_factory",async()=>({
        disableLog(){},getDefaultParameters:()=>({}),init:()=>1,free(){},ProtocolId:{},
        encode(id,frame){frames.push(readBeacon(frame));return new Int8Array(4);},
        decode:(id,bytes)=>bytes
    }));
    mock("AudioContext",class {
        audioWorklet={addModule(){}};
        resume(){} close(){}
        createMediaStreamSource(){return {connect:n=>n};}
        createBuffer(){return {getChannelData:()=>new Float32Array(1)};}
        createBufferSource(){return {connect(){},start(){this.onended();}};}
    });
    mock("AudioWorkletNode",class {
        constructor(){port=this.port={close(){}};}
        connect(){} disconnect(){}
    });
    mock("RTCPeerConnection",class {
        createOffer(){offers++;throw Error("end of discovery");}
        close(){}
    });
    const tick=()=>new Promise(resolve=>setImmediate(resolve));
    const result=pairBySound(()=>({prepareLocalChannel(){}}),true,false,()=>{},new AbortController().signal);
    await tick();
    const {session}=frames[0];
    assert.deepEqual(frames,[{session,ready:false,audible:false}]);
    for(const data of [beacon(session,false,false),beacon(session^1,false,true),beacon(session,true,true)])
        port.onmessage({data});
    await tick();
    assert.equal(offers,0);
    assert.ok(!timers.has(500));
    timers.get(3000)();
    await tick();
    assert.deepEqual(frames,[frames[0],frames[0]]);
    port.onmessage({data:beacon(session,false,true)});
    await tick();
    assert.ok(!timers.has(3000));
    timers.get(500)();
    await assert.rejects(result,/end of discovery/);
    assert.equal(offers,1);
    assert.equal(timers.size,0);
});
