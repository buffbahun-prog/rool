import test from "node:test";
import assert from "node:assert/strict";
import {pairBySound} from "../public/dist/file-transfer/src/sound/pair.js";

test("only create the local peer after microphone capture succeeds", async t => {
    const events=[];
    let request;
    const fake=(obj,name,value)=>{
        const prior=Object.getOwnPropertyDescriptor(obj,name);
        Object.defineProperty(obj,name,{value,configurable:true});
        t.after(()=>prior ? Object.defineProperty(obj,name,prior) : Reflect.deleteProperty(obj,name));
    };
    fake(globalThis,"window",{isSecureContext:true,setTimeout});
    fake(globalThis,"navigator",{mediaDevices:{getUserMedia:()=>request.promise}});
    fake(globalThis,"document",{createElement:()=>({}),head:{appendChild:s=>s.onload()}});
    fake(globalThis,"ggwave_factory",()=>Promise.resolve({
        disableLog(){},getDefaultParameters:()=>({}),init:()=>1,free(){}
    }));
    fake(globalThis,"AudioContext",class {
        audioWorklet={addModule(){}};
        resume(){} close(){}
        createMediaStreamSource(){return {connect:n=>n};}
    });
    fake(globalThis,"AudioWorkletNode",class {
        port={close(){}};
        connect(){} disconnect(){}
    });
    fake(globalThis,"RTCPeerConnection",class {
        constructor(config) {assert.deepEqual(config,{iceServers:[]});events.push("peer");}
        close(){events.push("closed");}
    });
    for (const action of ["deny","cancel","grant"]) {
        events.length=0;
        request=Promise.withResolvers();
        const controller=new AbortController();
        const track={stop:()=>events.push("released")};
        const stream={getTracks:()=>[track],getAudioTracks:()=>[track]};
        const promise=pairBySound(()=>({prepareLocalChannel(){throw Error("test stop");}}),
            false,false,()=>{},controller.signal);
        await Promise.resolve();
        assert.deepEqual(events,[]);
        if(action==="deny"){
            request.reject(Error("denied"));
            await assert.rejects(promise,/denied/);
            assert.deepEqual(events,[]);
        } else if(action==="cancel"){
            controller.abort();
            await assert.rejects(promise,/stopped/);
            request.resolve(stream);
            await Promise.resolve();
            assert.deepEqual(events,["released"]);
        } else {
            request.resolve(stream);
            await assert.rejects(promise,/test stop/);
            assert.deepEqual(events,["peer","closed","released"]);
        }
    }
});
