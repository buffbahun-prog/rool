import assert from "node:assert/strict";
import test from "node:test";
import {ParallelTransfer} from "../public/dist/file-transfer/src/core/parallel.js";
import {PeerTransfer} from "../public/dist/file-transfer/src/core/peer-transfer.js";
import {DataType, PeerType} from "../public/dist/file-transfer/src/types.js";

class Channel extends EventTarget {
    readyState = "open";
    bufferedAmount = 0;
    sent = [];
    send(data) { this.sent.push(data.slice()); }
    receive(...bytes) { this.onmessage({data:Uint8Array.from(bytes).buffer}); }
}

class PC {
    createDataChannel() { return this.channel = new Channel(); }
    async createOffer() { return {type:"offer", sdp:"sample"}; }
    async setLocalDescription() {}
    close() { this.channel.readyState = "closed"; }
}
globalThis.RTCPeerConnection = PC;
const chunk = file => Uint8Array.of(DataType.FileChunk,0,0,0,1,file,99);
function fixture(t) {
    const main = new Channel();
    const pool = new ParallelTransfer(main,true,()=>{});
    t.after(()=>pool.stop());
    const extra = [...pool.lanes.values()].map(l=>l.channel);
    extra.forEach(c=>c.onopen());
    return {main,pool,extra};
}

test("balance across four channels, wait for every file barrier, tolerate a lost lane", async t=>{
    const {main,pool,extra} = fixture(t);
    for(let i=0;i<4;i++) await pool.send(chunk(7),assert.fail);
    for(const c of [main,...extra]) assert.equal(c.sent.filter(p=>p[0]===DataType.FileChunk).length,1);
    let done=false;
    const drained=pool.flush(7).then(()=>{done=true;});
    for(const c of extra) assert.deepEqual([...c.sent.at(-1)],[1,7]);
    extra[0].receive(2,7);
    extra[1].onclose();
    extra[2].receive(2,8);
    await new Promise(r=>setImmediate(r));
    assert.equal(done,false);
    extra[2].receive(2,7);
    await drained;
    assert.equal(done,true);
    assert.equal(pool.lanes.size,2);
});

test("backpressure wakes on the first available queue and interruption releases waiters",async t=>{
    const {main,pool,extra}=fixture(t);
    for(const c of [main,...extra]) c.bufferedAmount=3*1024*1024;
    let pauses=0;
    const send=pool.send(chunk(2),()=>pauses++);
    assert.equal(pauses,1);
    extra[1].bufferedAmount=0;
    extra[1].onbufferedamountlow();
    await send;
    assert.deepEqual(extra[1].sent.at(-1),chunk(2));
    extra[1].bufferedAmount=3*1024*1024;
    const next=pool.send(chunk(2),()=>pauses++);
    pool.stop();
    await assert.rejects(next,/interrupted/);
    assert.equal(pool.lanes.size,0);
});

test("incompatible channels and send errors fall back to the primary", async t=>{
    const {main,pool,extra}=fixture(t);
    for(const lane of pool.lanes.values()) lane.pc.sctp={maxMessageSize:65536};
    extra[0].onopen();
    main.bufferedAmount=500;
    for(const c of extra.slice(1)) c.send=()=>{throw new Error("closed")};
    await pool.send(chunk(4),assert.fail);
    assert.equal(pool.lanes.size,0);
    assert.deepEqual(main.sent.at(-1),chunk(4));
});

test("small transfers and old receivers stay on the original channel", async ()=>{
    for(const [size,capability] of [[1024,1],[64*1024*1024,undefined],[64*1024*1024,1]]) {
        const peer=new PeerTransfer(PeerType.Sender,[]);
        peer.fileMetadataList=[{fileId:0,fileSize:size}];
        peer.onUpdateTransferState=()=>{};
        const ack=capability ? [7,capability] : [7];
        await peer.onRecieveData(Uint8Array.from(ack));
        assert.equal(!!peer.parallel,Boolean(capability && size>1024));
        peer.stopParallel();
    }
});

test("background recovery replaces the pool only after the pause snapshot", async ()=>{
    const peer=new PeerTransfer(PeerType.Sender,[]);
    peer.setRoom("ABCDE");
    peer.fileMetadataList=[{fileId:0,fileSize:32*1024*1024}];
    peer.dataChannelEvents();
    peer.enableParallel();
    const old=peer.parallel;
    peer.dataChannel.bufferedAmount=10*1024*1024;
    for(const lane of old.lanes.values()) lane.channel.bufferedAmount=3*1024*1024;
    const blocked=peer.sendWithBackPressure(chunk(0),undefined,undefined,true);
    peer.setBackground(true);
    assert.equal(old.lanes.size,0);
    assert.equal(peer.parallel,undefined);
    peer.pc=new PC();
    peer.dataChannel=new Channel();
    peer.dataChannelEvents(true);
    assert.equal(peer.parallel,undefined);
    peer.dataChannel.onmessage({data:Uint8Array.of(DataType.ResumeState,0,0).buffer});
    assert.equal(await blocked,true);
    assert.notEqual(peer.parallel,old);
    assert.equal(peer.parallel.lanes.size,3);
    peer.stopParallel();
});

test("sound-paired transfers keep all parallel lanes free of external ICE servers",t=>{
    const configs=[];
    globalThis.RTCPeerConnection=class extends PC {
        constructor(config){ super(); configs.push(config); }
    };
    t.after(()=>{globalThis.RTCPeerConnection=PC;});
    const pool=new ParallelTransfer(new Channel(),true,()=>{},true);
    t.after(()=>pool.stop());
    assert.deepEqual(configs,Array.from({length:3},()=>({iceServers:[]})));
});
