import test from "node:test";
import assert from "node:assert/strict";
import { plan, capacity, summary } from "../public/dist/file-transfer/src/benchmark/plan.js";
import { collect, pump, diagnostics } from "../public/dist/file-transfer/src/benchmark/lanes.js";
import { Transport } from "../public/dist/file-transfer/src/benchmark/transport.js";

test("bounded sweep changes one parameter, rotates, and respects message limits", () => {
    const trials = plan(131072);
    assert.equal(trials.length, 80);
    assert.equal(trials.reduce((total,t) => total + capacity(t),0),1816*1024*1024);
    assert.ok(plan(65536).every(t => t.KiB <= 64));
    assert.throws(() => plan(4096));
    for (const t of trials) {
        assert.ok(["KiB","bufferMiB","channels","connections"].filter(k => t[k] !== trials[0][k]).length <= 1);
    }
    assert.deepEqual(summary([7,1,4].map(MiBps => ({...trials[0],MiBps}))),
        [{name:"Baseline",hostToGuest:4,guestToHost:null}]);
});

test("diagnostics omit identifying fields", async () => {
    const stats = new Map([["t",{type:"transport",selectedCandidatePairId:"p"}],
        ["p",{localCandidateId:"a",remoteCandidateId:"b",currentRoundTripTime:0.02}],
        ["a",{address:"private",candidateType:"host",protocol:"udp"}],
        ["b",{port:1234,candidateType:"srflx"}]]);
    assert.deepEqual(await diagnostics({getStats:async()=>stats}),
        {localType:"host",remoteType:"srflx",protocol:"udp",rttMs:20});
});

test("short lanes fail, abort releases a blocked sender", async () => {
    const c = new EventTarget(), ctrl = new AbortController();
    const received = collect([c], plan(65536)[0], ()=>{}, ctrl.signal);
    c.onmessage({data:new ArrayBuffer(1)});
    await assert.rejects(received, /length/);
    c.bufferedAmount = 16*1024*1024;
    const waiting = pump([c],plan(65536)[0],ctrl.signal);
    ctrl.abort();
    await assert.rejects(waiting, /abort/i);
});

test("complete duplex sweep over simulated ordered channels agrees at both ends", {timeout:10000}, async t => {
    let serial = 0;
    const pcs = new Map();
    class PC {
        id = serial++;
        lanes = [];
        iceGatheringState = "complete";
        sctp = {maxMessageSize:131072};
        createDataChannel() {
            const lane = new EventTarget();
            lane.readyState = "open";
            lane.bufferedAmount = 0;
            this.lanes.push(lane);
            return lane;
        }
        createOffer(){ return {id:this.id}; }
        createAnswer(){ return this.createOffer(); }
        setLocalDescription(d){pcs.set(this.id,this);this.localDescription=d;}
        setRemoteDescription({id}){
            this.lanes.forEach((lane,i)=>{
                lane.send = data => {
                    lane.bufferedAmount += data.length;
                    queueMicrotask(()=>{
                        pcs.get(id).lanes[i].onmessage({data:data.buffer});
                        lane.bufferedAmount -= data.length;
                        if(lane.bufferedAmount === lane.bufferedAmountLowThreshold)
                            lane.dispatchEvent(new Event("bufferedamountlow"));
                    });
                };
            });
        }
        async getStats(){return new Map();}
        close(){}
    }
    globalThis.window=globalThis;
    globalThis.RTCPeerConnection=PC;
    t.after(()=>{delete globalThis.window;delete globalThis.RTCPeerConnection;});
    const results=[[],[]], peers=[];
    const done = [0,1].map(i=>new Promise((resolve,reject)=>{
        peers.push(new Transport(i===0,{status(){},tick(){},result:r=>results[i].push(r),complete:resolve,fail:reject}));
    }));
    t.after(()=>peers.forEach(p=>p.stop()));
    peers.forEach((p,i)=>p.attach({send:data=>queueMicrotask(()=>peers[1-i].receive(data))}));
    await Promise.all([...done,peers[0].sendRaw()]);
    assert.deepEqual(results[0],results[1]);
    assert.equal(results[0].length,80);
    for (const r of results[0]) {
        assert.equal(r.bytes,capacity(r));
        assert.ok(r.peakBytes <= r.bufferMiB*1024*1024);
    }
});
