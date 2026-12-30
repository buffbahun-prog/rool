import assert from "node:assert/strict";
import {test} from "node:test";
import {PeerTransfer} from "../public/dist/file-transfer/src/core/peer-transfer.js";
import {Recovery} from "../public/dist/file-transfer/src/core/recovery.js";
import {DataType, PeerType, WorkerAction} from "../public/dist/file-transfer/src/types.js";
import {generateSigningKeyPair} from "../public/dist/file-transfer/src/crypto/encrypt-decrypt.js";

class Channel extends EventTarget {
  readyState = "open";
  bufferedAmount = 0;
  sent = [];
  send(data) { this.sent.push(data.slice()); }
}
class Connection {
  createDataChannel() { return new Channel(); }
  close() { this.closed = true; }
}
globalThis.RTCPeerConnection = Connection;
Object.defineProperty(navigator, "onLine", {value:true, configurable:true});

function fixture(role = PeerType.Sender) {
  const peer = new PeerTransfer(role, []);
  peer.setRoom("ABCDE");
  peer.fileMetadataList = [{fileId: 0}, {fileId: 1}];
  peer.dataChannel ??= new Channel();
  peer.dataChannelEvents();
  const requests = [[], []];
  peer.workersFileMap = requests.map((messages, fileId) => ({
    fileId, worker: {postMessage: message => messages.push(message)}
  }));
  const actions = () => requests.map(messages => messages.at(-1)?.action);
  return {peer, requests, actions};
}

test("remote, local and file pauses compose and duplicate commands are acknowledged", () => {
  const {peer, actions} = fixture();
  const pause = Uint8Array.of(DataType.TransferPause, 255);
  const resume = Uint8Array.of(DataType.TransferPause, 0);
  peer.onFilePause(0);
  peer.onRemotePause(pause);
  peer.onRemotePause(pause);
  assert.equal(peer.dataChannel.sent.filter(p => p[0] === DataType.TransferPauseAck).length, 2);
  peer.onTransferPause();
  peer.onRemotePause(resume);
  assert.deepEqual(actions(), [WorkerAction.Pause, WorkerAction.Pause]);
  peer.onTransferPause();
  assert.deepEqual(actions(), [WorkerAction.Pause, WorkerAction.Resume]);
  peer.onFilePause(0);
  assert.deepEqual(actions(), [WorkerAction.Resume, WorkerAction.Resume]);
});

test("a paused receiver still accepts in-flight chunks", async () => {
  const {peer, requests} = fixture(PeerType.Reciever);
  peer.onTransferPause();
  await peer.onRecieveData(Uint8Array.of(DataType.FileChunk, 0, 0, 0, 0, 1));
  assert.equal(requests[1][0].action, WorkerAction.SetIncomingChunk);
});

test("background suspension preserves worker identity and waits for both pause snapshots", async () => {
  const {peer, actions} = fixture();
  const workers = peer.workersFileMap;
  const old = peer.dataChannel;
  old.bufferedAmount = 10 * 1024 * 1024;
  const pending = peer.sendWithBackPressure(Uint8Array.of(42));
  peer.onFilePause(0);
  peer.setBackground(true);
  peer.setBackground(true);
  assert.deepEqual(actions(), [WorkerAction.Pause, WorkerAction.Pause]);
  assert.equal(peer.pc.closed, true);
  assert.equal(peer.sendFailed, false);
  peer.localSigKeys = await generateSigningKeyPair();
  peer.remoteSigPublicKey = peer.localSigKeys.publicKey;
  let starts = 0;
  peer.recovery = {start() { starts++; }};
  peer.setBackground(false);
  peer.setBackground(false);
  assert.equal(starts, 1);
  peer.pc = new Connection();
  const channel = peer.dataChannel = new Channel();
  peer.dataChannelEvents(true);
  assert.deepEqual(channel.sent, [Uint8Array.of(DataType.ResumeState, 0, 1, 0)]);
  old.onclose();
  assert.equal(peer.dataChannel, channel);
  channel.onmessage({data: Uint8Array.of(DataType.ResumeState, 1, 0, 0).buffer});
  assert.equal(await pending, true);
  assert.equal(channel.sent.at(-1)[0], 42);
  assert.equal(peer.workersFileMap, workers);
  assert.deepEqual(actions(), [WorkerAction.Pause, WorkerAction.Pause]);
  peer.onRemotePause(Uint8Array.of(DataType.TransferPause, 0));
  assert.deepEqual(actions(), [WorkerAction.Pause, WorkerAction.Resume]);
});

test("manual resume cannot release a worker waiting for network capacity", async t => {
  const messages = [];
  globalThis.self = {postMessage: message => messages.push(message)};
  t.after(() => { delete globalThis.self; });
  await import("../public/dist/file-transfer/src/core/workers/index.worker.js");
  const post = (action, payload = {}) => self.onmessage({data: {action, payload: {fileId: 0, ...payload}}});
  const key = await crypto.subtle.generateKey({name:"AES-GCM", length:256}, false, ["encrypt"]);
  await post(WorkerAction.GetLocalTransferKey, {transferKey:key});
  await post(WorkerAction.GetMetadata, {totalChunks:1, chunkSize:16, file:new File(["hello"], "hello.txt")});
  await post(WorkerAction.BackpressurePause);
  await post(WorkerAction.Pause);
  await post(WorkerAction.Resume);
  await post(WorkerAction.InitEncryption, {start:true,chunkId:0});
  await post(WorkerAction.InitGetChunks);
  const sent = () => messages.some(m => m.action === WorkerAction.GetNextChunk && m.result?.packet);
  await new Promise(resolve => setTimeout(resolve, 50));
  assert.equal(sent(), false);
  await post(WorkerAction.BackpressureResume);
  await t.waitFor(() => assert.ok(sent()), {timeout: 2000});
});

test("replacement SDP must come from the original peer and match the attempt", async t => {
  const saved = globalThis.WebSocket;
  t.after(() => {globalThis.WebSocket = saved; delete globalThis.location; globalThis.RTCPeerConnection = Connection;});
  globalThis.location = new URL("https://rool.test/");
  const sockets = [];
  globalThis.WebSocket = class {
    static OPEN = 1;
    readyState = 1;
    constructor(url) { this.url = url; sockets.push(this); }
    send(data) { this.last = data; }
    close() { this.readyState = 3; }
  };
  globalThis.RTCPeerConnection = class extends Connection {
    iceGatheringState = "complete";
    createDataChannel() { return {readyState:"connecting"}; }
    createOffer() { return {type:"offer", sdp:"offer"}; }
    createAnswer() { return {type:"answer", sdp:"answer"}; }
    setLocalDescription(d) { this.localDescription = d; this.signalingState = "have-local-offer"; }
    setRemoteDescription(d) { this.remoteDescription = d; }
  };
  const [a,b] = await Promise.all([generateSigningKeyPair(),generateSigningKeyPair()]);
  const sender = new Recovery("ABCDE",true,a.privateKey,b.publicKey,assert.fail);
  const receiver = new Recovery("ABCDE",false,b.privateKey,a.publicKey,assert.fail);
  t.after(() => { sender.stop(); receiver.stop(); });
  sender.start(); receiver.start();
  const [left,right] = sockets;
  assert.equal(left.url.href, "wss://rool.test/room/ABCDE?resume=1");
  left.onopen(); right.onopen();
  await t.waitFor(() => assert.ok(!!left.last));
  right.onmessage({data:left.last});
  await t.waitFor(() => assert.ok(!!right.last));
  sender.start();
  const next = sockets.at(-1);
  next.onopen();
  await t.waitFor(() => assert.ok(!!next.last));
  next.onmessage({data:right.last});
  right.onmessage({data:next.last});
  await t.waitFor(() => assert.ok(receiver.attempt === sender.attempt && !!receiver.outgoing));
  const changed = JSON.parse(right.last);
  changed.body = changed.body.replace('"sdp":"answer"', '"sdp":"changed"');
  next.onmessage({data:JSON.stringify(changed)});
  await new Promise(resolve => setTimeout(resolve, 40));
  assert.equal(sender.pc.remoteDescription, undefined);
  next.onmessage({data:right.last});
  await t.waitFor(() => assert.ok(sender.pc.remoteDescription?.sdp === "answer"));
});
