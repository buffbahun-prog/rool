import { ParallelTransfer } from "./parallel.js";
import { ChannelSender } from "./channel-sender.js";
import { createPeerConnection } from "./webrtc.js";
import { DataType, PeerType, TransferState, WorkerAction } from "../types.js";
import { isBitmapComplete } from "../utils/convert.js";
import { TypedEmitter } from "./emmiter.js";
import { CHUNK_SIZE, getBigUint64BE, getUint32BE, setBigUint64BE, setUint32BE } from "./transfer.js";
import { SpeedCalculator } from "./speedCalculator.js";
import { createSignature, decryptData, encryptData, exportPublicKeyToBinary, generateEncryptionKeyPair, generateSafetyNumber, generateSigningKeyPair, generateTemporaryTransferKey, importEncryptionPublicKey, importSigningPublicKey, lockTransferKeyWithRemotePublicKey, unlockTransferKeyWithPrivateKey, verifySignature } from "../crypto/encrypt-decrypt.js";
import { Recovery } from "./recovery.js";
export class PeerTransfer extends TypedEmitter {
    enableParallel() {
        if (this.localPeer || this.probe || this.parallel || !this.dataChannel || !this.fileMetadataList ||
            this.fileMetadataList.reduce((size, file) => size + file.fileSize, 0) < 16 * 1024 * 1024)
            return;
        this.parallelEnabled = true;
        this.parallel = new ParallelTransfer(this.dataChannel, this.peerType === PeerType.Sender, packet => void this.onRecieveData(packet));
    }
    stopParallel() {
        this.parallel?.stop();
        this.parallel = undefined;
    }
    constructor(peerType, fileList, probe, clipboard, localPeer) {
        super();
        this.probe = probe;
        this.clipboard = clipboard;
        this.localPeer = localPeer;
        this.workersFileMap = [];
        this.fileTransferState = new Map();
        this.parallelEnabled = false;
        this.sendFailed = false;
        this.localEncKeys = null;
        this.remoteEncPublicKey = null;
        this.localSigKeys = null;
        this.remoteSigPublicKey = null;
        this.localPrivacyConfirmed = false;
        this.remotePrivacyConfirmed = false;
        this.unwrappedLocalTransferKey = null;
        this.unwrappedRemoteTransferKey = null;
        this.fileMetadataList = null;
        // fileId, boolean
        this.retryChunksAck = new Map();
        this.filesHashAck = new Map();
        this.localFilePause = new Map();
        this.remoteFilePause = new Map();
        //   private chunkIdWrittenTo: Map<number, number> = new Map();
        this.remoteFileHash = new Map();
        this.localFileHash = new Map();
        this.publicKeysRecievedAck = false;
        this.privacyConfirmedAck = false;
        this.transferKeyRecievedAck = false;
        this.fileMetadataRecievedAck = false;
        this.room = "";
        this.interrupted = false;
        this.background = false;
        this.writableReady = false;
        this.loadingMetadata = false;
        this.pendingAcks = new Map();
        this.fileHandlesForDownload = new Map();
        this.rejectedRoutes = 0;
        this.transferState = TransferState.Start;
        this.peerType = peerType;
        this.pc = localPeer ?? createPeerConnection();
        this.pendingCandidates = [];
        if (this.peerType === PeerType.Sender) {
            // Ordered, reliable delivery keeps a rapid resume behind its pause.
            this.dataChannel = this.pc.createDataChannel(clipboard?.label ?? probe?.label ?? "fileTransfer-v2");
            this.dataChannel.binaryType = "arraybuffer";
        }
        else {
            this.dataChannel = null;
        }
        this.fileHandleList = fileList;
        this.localTransferPause = false;
        this.remoteTransferPause = false;
        this.speedCalc = new SpeedCalculator();
    }
    // Sound owns negotiation. Only install the encrypted transfer protocol here.
    async prepareLocalChannel() {
        if (!this.localPeer)
            throw new Error("Missing local connection.");
        this.localEncKeys = await generateEncryptionKeyPair();
        this.localSigKeys = await generateSigningKeyPair();
        if (this.sendFailed)
            throw new Error("Pairing stopped.");
        if (this.peerType === PeerType.Sender) {
            this.dataChannelEvents();
        }
        else {
            this.pc.ondatachannel = ({ channel }) => {
                this.dataChannel = channel;
                this.dataChannelEvents();
            };
        }
    }
    async initWRTC() {
        try {
            if (!this.pc)
                throw new Error("WebRTC nor initialized properly.");
            this.localEncKeys = await generateEncryptionKeyPair();
            this.localSigKeys = await generateSigningKeyPair();
            this.pc.onicecandidate = (event) => {
                const candidates = event.candidate;
                if (candidates) {
                    const candidateEvt = this.peerType === PeerType.Sender ? "senderCandidates" : "recieverCandidates";
                    this.emit(candidateEvt, { value: JSON.stringify(candidates) });
                }
                else {
                }
            };
            this.pc.addEventListener("connectionstatechange", () => {
                console.log("connectionState:", this.pc.connectionState);
            });
            this.pc.addEventListener("iceconnectionstatechange", () => {
                console.log("iceConnectionState:", this.pc.iceConnectionState);
            });
            this.pc.addEventListener("icegatheringstatechange", () => {
                console.log("iceGatheringState:", this.pc.iceGatheringState);
            });
            this.pc.addEventListener("icecandidateerror", (e) => {
                console.log("ICE candidate error:", e);
            });
            if (this.peerType === PeerType.Sender) {
                const offer = await this.pc.createOffer();
                await this.pc.setLocalDescription(offer);
                this.emit("offer", { value: JSON.stringify(this.pc.localDescription) });
                this.dataChannelEvents();
            }
            else {
                this.pc.ondatachannel = (event) => {
                    this.dataChannel = event.channel;
                    this.dataChannel.binaryType = "arraybuffer";
                    this.dataChannelEvents();
                };
            }
        }
        catch (err) {
            this.emit("error", err);
        }
    }
    getConnectionState() {
        return this.pc.connectionState;
    }
    setRoom(code) {
        this.room = code;
    }
    get active() {
        return (!!this.fileMetadataList || !!this.clipboard?.paired) && !this.sendFailed;
    }
    get finished() {
        return this.fileMetadataList?.every(({ fileId }) => this.peerType === PeerType.Sender
            ? this.filesHashAck.get(fileId) : this.fileHandlesForDownload.has(fileId));
    }
    setBackground(hidden) {
        if (this.background === hidden)
            return;
        this.background = hidden;
        if (this.clipboard) {
            // Users need to switch apps to copy and paste. Keep a healthy channel.
            if (!hidden && this.interrupted)
                this.reconnect();
            return;
        }
        if (!this.active || this.finished)
            return;
        if (hidden) {
            if (this.dataChannel?.readyState === "open") {
                try {
                    this.dataChannel.send(Uint8Array.of(DataType.Suspend));
                }
                catch { /* already lost */ }
            }
            this.interrupt();
        }
        else {
            this.reconnect();
        }
    }
    reconnect() {
        if (!this.active || this.background || !this.interrupted || this.dataChannel)
            return;
        this.emit("recovery", { status: navigator.onLine
                ? "Reconnecting… Keep Rool open on both devices."
                : "Transfer paused. Waiting for internet access." });
        if (!navigator.onLine || !this.localSigKeys || !this.remoteSigPublicKey)
            return;
        this.recovery ?? (this.recovery = new Recovery(this.room, this.peerType === PeerType.Sender, this.localSigKeys.privateKey, this.remoteSigPublicKey, (pc, channel) => {
            this.pc = pc;
            this.dataChannel = channel;
            this.dataChannelEvents(true);
        }));
        this.recovery.start();
    }
    interrupt() {
        if (!this.active || this.finished)
            return;
        if (this.localPeer)
            return this.failSend(new Error("Local connection lost. Pair both devices again."));
        if (!this.room)
            return this.failSend(new Error("Room unavailable. Pair the devices again."));
        if (!this.interrupted) {
            this.interrupted = true;
            this.clipboard?.suspend();
            this.ready = new Promise(resolve => { this.release = resolve; });
            this.onPauseEvent();
        }
        clearTimeout(this.syncTimeout);
        this.recovery?.stop();
        this.stopParallel();
        this.sender?.stop();
        this.sender = undefined;
        this.dataChannel = null;
        this.pc.close();
        if (!this.background)
            this.reconnect();
    }
    dataChannelEvents(replacement = false) {
        const channel = this.dataChannel;
        const pc = this.pc;
        if (!channel)
            throw new Error("Data channel not initialized");
        channel.binaryType = "arraybuffer";
        const expected = this.clipboard?.label ?? this.probe?.label;
        if (!replacement && (expected ? channel.label !== expected : channel.label?.startsWith("rool-"))) {
            channel.close();
            return this.failSend(new Error("Open the same mode on both devices."));
        }
        this.sender = new ChannelSender(channel, this.probe?.sampleQueue.bind(this.probe));
        this.probe?.attach(channel, this.sender);
        const lost = () => {
            if (channel !== this.dataChannel)
                return;
            if (this.probe)
                return this.failSend(new Error("Speed test disconnected. Start a new test on both devices."));
            if (this.finished)
                return;
            if (this.active)
                this.interrupt();
            else
                this.failSend(new Error("Pairing interrupted. Go back and reconnect."));
        };
        channel.onclose = channel.onerror = lost;
        pc.onconnectionstatechange = () => {
            if (pc.connectionState === "failed" ||
                (this.active && pc.connectionState === "disconnected"))
                lost();
        };
        channel.onmessage = event => {
            if (channel !== this.dataChannel || !(event.data instanceof ArrayBuffer))
                return;
            const payload = new Uint8Array(event.data);
            if (this.probe && payload[0] >= 240) {
                if (!this.localPrivacyConfirmed || !this.remotePrivacyConfirmed)
                    return this.failSend(new Error("Unconfirmed benchmark"));
                try {
                    this.probe.receive(payload);
                }
                catch (error) {
                    this.failSend(error);
                }
                return;
            }
            if (payload[0] === DataType.Suspend)
                return lost();
            if (payload[0] === DataType.ResumeState) {
                if (replacement && this.interrupted)
                    this.restore(payload);
                return;
            }
            if (this.interrupted || this.sendFailed)
                return;
            if (this.clipboard) {
                if (payload[0] === DataType.ClipboardEnd) {
                    return this.failSend(new Error("The other device ended this clipboard session."));
                }
                if (payload[0] === DataType.Clipboard) {
                    this.clipboard.receive(payload.subarray(1)).catch(error => {
                        if (this.dataChannel === channel)
                            this.failSend(error);
                    });
                    return;
                }
                if (payload[0] > DataType.TransferKeyAck)
                    return;
            }
            void this.onRecieveData(payload);
        };
        if (replacement) {
            this.syncTimeout = setTimeout(lost, 10000);
            try {
                this.sendSnapshot();
            }
            catch {
                lost();
            }
        }
        else {
            channel.onopen = () => this.onUpdateTransferState(TransferState.PublicKeySend);
            // A remote data channel may already be open when the event arrives.
            if (this.localPeer && this.peerType === PeerType.Reciever && channel.readyState === "open")
                this.onUpdateTransferState(TransferState.PublicKeySend);
        }
    }
    sendSnapshot() {
        const flags = (this.fileMetadataList ?? []).map(({ fileId }) => Number(!!this.localFilePause.get(fileId)));
        this.dataChannel.send(Uint8Array.of(DataType.ResumeState, Number(this.localTransferPause), ...flags));
    }
    restore(packet) {
        if (packet.length !== (this.fileMetadataList?.length ?? 0) + 2)
            return;
        clearTimeout(this.syncTimeout);
        this.remoteTransferPause = !!packet[1];
        this.emit("transferPause", { by: "remote", paused: this.remoteTransferPause });
        this.fileMetadataList?.forEach(({ fileId }, index) => {
            const paused = !!packet[index + 2];
            if (paused !== !!this.remoteFilePause.get(fileId)) {
                this.remoteFilePause.set(fileId, paused);
                if (this.workersFileMap.length)
                    this.emit("filePause", { by: "remote", fileId, paused });
            }
        });
        this.interrupted = false;
        if (this.clipboard)
            this.activateClipboard();
        if (this.parallelEnabled)
            this.enableParallel();
        this.release?.();
        this.ready = undefined;
        this.release = undefined;
        this.onPauseEvent();
        this.emit("recovery", { status: "" });
    }
    get pairingConnection() { return this.pc; }
    get rejectedCandidates() { return this.rejectedRoutes; }
    async applyCandidate(candidate) {
        try {
            await this.pc.addIceCandidate(candidate);
        }
        catch {
            // An invalid or stale candidate must not suppress the answer or other routes.
            this.rejectedRoutes++;
        }
    }
    async addRemoteCandidate(candidates) {
        const list = Array.isArray(candidates) ? candidates : [candidates];
        for (const item of list) {
            let route;
            try {
                route = JSON.parse(item);
            }
            catch {
                this.rejectedRoutes++;
                continue;
            }
            if (!route || typeof route.candidate !== "string") {
                this.rejectedRoutes++;
                continue;
            }
            if (this.pc.remoteDescription)
                await this.applyCandidate(route);
            else if (!this.pendingCandidates.some(c => c.candidate === route.candidate))
                this.pendingCandidates.push(route);
        }
    }
    async flushCandidates() {
        for (const route of this.pendingCandidates)
            await this.applyCandidate(route);
        this.pendingCandidates = [];
    }
    async setOffer(offerJson) {
        await this.pc.setRemoteDescription(JSON.parse(offerJson));
        // Room signaling follows the original order. Apply queued ICE before answering.
        await this.flushCandidates();
        const answer = await this.pc.createAnswer();
        await this.pc.setLocalDescription(answer);
        this.emit("answer", { value: JSON.stringify(this.pc.localDescription) });
    }
    async setAnswer(answerJson) {
        await this.pc.setRemoteDescription(JSON.parse(answerJson));
        await this.flushCandidates();
    }
    onTransferPause() {
        this.localTransferPause = !this.localTransferPause;
        this.onLocalPause(DataType.TransferPause);
        this.emit("transferPause", {
            by: "local",
            paused: this.localTransferPause,
        });
    }
    onFilePause(fileId) {
        this.localFilePause.set(fileId, !this.localFilePause.get(fileId));
        this.onLocalPause(DataType.FilePause, fileId);
        this.emit("filePause", {
            by: "local",
            fileId: fileId,
            paused: this.localFilePause.get(fileId) ?? false,
        });
    }
    isPaused(fileId) {
        return (this.localTransferPause === true
            || this.remoteTransferPause === true
            || this.localFilePause.get(fileId) === true
            || this.remoteFilePause.get(fileId) === true);
    }
    onLocalPause(type, fileId) {
        this.onPauseEvent();
        // Changes while disconnected are carried by the replacement snapshot.
        if (!this.sender)
            return;
        const packet = fileId === undefined
            ? Uint8Array.of(type, this.localTransferPause ? 255 : 0)
            : Uint8Array.of(type, this.localFilePause.get(fileId) ? 255 : 0, fileId);
        // These small control messages must not wait behind a pending drain.
        try {
            this.dataChannel.send(packet);
        }
        catch {
            this.interrupt();
        }
    }
    onRemotePause(packet) {
        const paused = packet[1] === 255;
        if (packet[0] === DataType.TransferPause) {
            if (paused !== this.remoteTransferPause) {
                this.remoteTransferPause = paused;
                this.emit("transferPause", { by: "remote", paused });
            }
            void this.sendWithBackPressure(Uint8Array.of(DataType.TransferPauseAck));
        }
        else {
            const fileId = packet[2];
            if (paused !== !!this.remoteFilePause.get(fileId)) {
                this.remoteFilePause.set(fileId, paused);
                if (this.workersFileMap.length)
                    this.emit("filePause", { by: "remote", fileId, paused });
            }
            void this.sendWithBackPressure(Uint8Array.of(DataType.FilePauseAck, fileId));
        }
        this.onPauseEvent();
    }
    getFileIdWorker(fileId) {
        return this.workersFileMap.find((wfm) => wfm.fileId === fileId)?.worker;
    }
    onPauseEvent() {
        if (this.peerType !== PeerType.Sender)
            return;
        for (const { worker, fileId } of this.workersFileMap) {
            worker.postMessage({
                action: this.interrupted || this.isPaused(fileId) ? WorkerAction.Pause : WorkerAction.Resume,
                payload: { fileId }
            });
        }
    }
    onFileDownload(fileId) {
        return this.fileHandlesForDownload.get(fileId);
    }
    async initWorkers() {
        if (!this.fileMetadataList || this.fileMetadataList.length <= 0)
            throw new Error("File Metadata list not initialized properly.");
        this.workersFileMap = this.fileMetadataList.map((fl) => ({
            worker: new Worker(new URL("./workers/index.worker.js", import.meta.url), { type: "module" }),
            fileId: fl.fileId
        }));
        const initWrittenFileIds = new Array(this.workersFileMap.length).fill(false);
        this.workersFileMap.forEach(async (wfm) => {
            if (!this.unwrappedLocalTransferKey || !this.unwrappedRemoteTransferKey)
                throw new Error("local, remote transfer keys not properly initialized for workers");
            const { worker, fileId } = wfm;
            let retrying = false;
            const inFlight = new Set();
            const fileMetadataForId = this.fileMetadataList?.find((fml) => fml.fileId === fileId);
            if (!fileMetadataForId)
                throw new Error(`Cant find metadata for file with id: ${fileId}`);
            worker.addEventListener("message", async (ev) => {
                const { action, status, result, error } = ev.data;
                switch (action) {
                    case WorkerAction.InitEncryption: {
                        if (status === "SUCCESS" && result) {
                            if (!result.start)
                                return;
                            if (!retrying)
                                this.emit("progress", { fileId, progressRatio: 0, speed: 0, timeLeft: 0, of: "Uploading", reset: true });
                            const nextChunkReq = {
                                action: WorkerAction.InitGetChunks,
                                payload: { fileId: fileId },
                            };
                            worker.postMessage(nextChunkReq);
                        }
                        break;
                    }
                    case WorkerAction.GetNextChunk: {
                        if (status === "SUCCESS" && result) {
                            const { packet, chunkId, fileId, isLastChunk } = result;
                            this.speedCalc.addSample(packet?.byteLength ?? 0);
                            if (!retrying && (isLastChunk || chunkId % Math.max(1, Math.floor(fileMetadataForId.totalChunks / 100)) === 0)) {
                                this.emit("progress", {
                                    fileId,
                                    speed: this.speedCalc.getCurrentSpeed(),
                                    progressRatio: (isLastChunk ? fileMetadataForId.totalChunks : chunkId + 1) / fileMetadataForId.totalChunks,
                                    timeLeft: (isLastChunk ?
                                        0 :
                                        fileMetadataForId.totalChunks * PeerTransfer.CHUNK_SIZE - (chunkId + 1) * PeerTransfer.CHUNK_SIZE)
                                        / this.speedCalc.recentSpeed,
                                    of: "Uploading",
                                });
                            }
                            if (packet) {
                                const sending = this.sendWithBackPressure(new Uint8Array(packet), () => {
                                    const bufferPauseReq = {
                                        action: WorkerAction.BackpressurePause,
                                        payload: {
                                            fileId: fileId,
                                        }
                                    };
                                    worker.postMessage(bufferPauseReq);
                                }, () => {
                                    const bufferResumeReq = {
                                        action: WorkerAction.BackpressureResume,
                                        payload: {
                                            fileId: fileId,
                                        }
                                    };
                                    worker.postMessage(bufferResumeReq);
                                }, !retrying);
                                inFlight.add(sending);
                                const sent = await sending;
                                inFlight.delete(sending);
                                if (!sent)
                                    return;
                            }
                            if (isLastChunk) {
                                if (inFlight.size)
                                    await Promise.all(inFlight);
                                if (this.parallel)
                                    await this.parallel.flush(fileId);
                                const packet = new Uint8Array(2);
                                packet[0] = DataType.ChunkSendComplete;
                                packet[1] = fileId;
                                this.onSendData(DataType.ChunkSendComplete, packet);
                                return;
                            }
                        }
                        break;
                    }
                    case WorkerAction.SetIncomingChunk: {
                        if (status === "SUCCESS" && result) {
                            const { fileId, chunkId, bytesWritten } = result;
                            this.emit("progress", {
                                fileId,
                                speed: this.speedCalc.getCurrentSpeed(),
                                progressRatio: bytesWritten / fileMetadataForId.fileSize,
                                timeLeft: (fileMetadataForId.fileSize - bytesWritten) / this.speedCalc.recentSpeed,
                                of: "Downloading",
                            });
                        }
                        break;
                    }
                    case WorkerAction.GetBitmap: {
                        if (status === "SUCCESS" && result) {
                            const { packet, fileId } = result;
                            this.onSendData(DataType.RetryChunks, new Uint8Array(packet));
                        }
                        break;
                    }
                    case WorkerAction.RetryMissingChunks: {
                        if (status === "SUCCESS" && result) {
                            retrying = true;
                            const { fileId } = result;
                            const nextChunkReq = {
                                action: WorkerAction.InitEncryption,
                                payload: { fileId: fileId, chunkId: 0, start: true },
                            };
                            worker.postMessage(nextChunkReq);
                        }
                        break;
                    }
                    case WorkerAction.GetFileHash: {
                        if (status === "SUCCESS" && result) {
                            const { fileId, hash } = result;
                            if (this.peerType === PeerType.Sender) {
                                if (!this.localSigKeys || !this.unwrappedLocalTransferKey)
                                    throw new Error("local signature keys and/or local transfer key not initialized properly");
                                const packet = await encodeAndEncryptFileHashWithSignature(fileId, hash, this.localSigKeys.privateKey, this.unwrappedLocalTransferKey);
                                this.onSendData(DataType.FileHash, packet, fileId);
                            }
                            else {
                                this.localFileHash.set(fileId, hash);
                                const isValid = this.remoteFileHash.get(fileId) === hash;
                                if (this.remoteFileHash.get(fileId)) {
                                    this.emit("isFileValid", {
                                        fileId: fileId,
                                        isValid: isValid
                                    });
                                }
                                if (isValid && !this.probe) {
                                    const getFileDwnldReq = {
                                        action: WorkerAction.GetFileDownload,
                                        payload: {
                                            fileId: fileId,
                                        }
                                    };
                                    worker.postMessage(getFileDwnldReq);
                                }
                            }
                        }
                        break;
                    }
                    case WorkerAction.InitWritable: {
                        if (status === "SUCCESS" && result) {
                            const fileId = result.fileId;
                            initWrittenFileIds[fileId] = true;
                            if (initWrittenFileIds.every(Boolean)) {
                                this.enableParallel();
                                this.writableReady = true;
                                this.onSendData(DataType.FileListMetadataAck);
                            }
                        }
                        break;
                    }
                    case WorkerAction.GetFileDownload: {
                        if (status === "SUCCESS" && result) {
                            const { fileId, fileName } = result;
                            this.fileHandlesForDownload.set(fileId, fileName);
                            this.emit("fileReady", { fileId });
                            if (this.finished)
                                this.stopParallel();
                        }
                        break;
                    }
                    case WorkerAction.FileHashProgress: {
                        if (status === "SUCCESS" && result) {
                            const { fileId, bytesWritten, chunkSize, start } = result;
                            this.speedCalc.addSample(chunkSize);
                            this.emit("progress", {
                                fileId,
                                progressRatio: bytesWritten / fileMetadataForId.fileSize,
                                speed: this.speedCalc.getCurrentSpeed(),
                                timeLeft: (fileMetadataForId.fileSize - bytesWritten) / this.speedCalc.recentSpeed,
                                of: "Hashing",
                                reset: start,
                            });
                        }
                        break;
                    }
                    default:
                        break;
                }
                if (error) {
                    if (this.probe)
                        this.failSend(error);
                    console.log("worker errors", error);
                }
            });
            worker.addEventListener("error", (evt) => {
                if (this.probe)
                    this.failSend(new Error("Transfer worker failed"));
                console.error("worker error", evt.error);
            });
            worker.addEventListener("messageerror", (evt) => {
                if (this.probe)
                    this.failSend(new Error("Worker message failed"));
                console.error("worker message error", evt);
            });
            const localTransferKeyReq = {
                action: WorkerAction.GetLocalTransferKey,
                payload: {
                    transferKey: this.unwrappedLocalTransferKey
                }
            };
            const remoteTransferKeyReq = {
                action: WorkerAction.GetRemoteTransferKey,
                payload: {
                    transferKey: this.unwrappedRemoteTransferKey
                }
            };
            worker.postMessage(localTransferKeyReq);
            worker.postMessage(remoteTransferKeyReq);
            if (this.peerType === PeerType.Sender) {
                const fileHandle = this.fileHandleList[fileId];
                if (!fileHandle)
                    throw new Error(`Cant find fileHandle for file id: ${fileId}`);
                const file = ("getFile" in fileHandle) ? await fileHandle.getFile() : fileHandle;
                const metadataReq = {
                    action: WorkerAction.GetMetadata,
                    payload: {
                        file: file,
                        fileId: fileId,
                        totalChunks: fileMetadataForId.totalChunks,
                        chunkSize: PeerTransfer.CHUNK_SIZE,
                    }
                };
                worker.postMessage(metadataReq);
                const nextChunkReq = {
                    action: WorkerAction.InitEncryption,
                    payload: { fileId: fileId, chunkId: 0, start: true },
                };
                worker.postMessage(nextChunkReq);
            }
            else if (this.peerType === PeerType.Reciever) {
                const initWritableReq = {
                    action: WorkerAction.InitWritable,
                    payload: {
                        metadata: fileMetadataForId,
                        chunkSize: PeerTransfer.CHUNK_SIZE,
                    }
                };
                worker.postMessage(initWritableReq);
            }
        });
    }
    onUpdateTransferState(to) {
        if (this.sendFailed || this.transferState >= to)
            return;
        this.transferState = to;
        switch (to) {
            case TransferState.Start:
                break;
            case TransferState.PublicKeySend:
                this.onSendData(DataType.PublicEncryptionAndSigningKey);
                break;
            case TransferState.PrivacyConfirm:
                this.onSendData(DataType.PrivacyConfirm);
                break;
            case TransferState.TransferKeySend:
                this.onSendData(DataType.TransferKey);
                break;
            case TransferState.FileMetadataSend:
                if (this.probe) {
                    void this.probe.sendRaw(() => this.onSendData(DataType.FileListMetadata), this.pc.sctp?.maxMessageSize).catch(error => this.failSend(error));
                }
                else
                    this.onSendData(DataType.FileListMetadata);
                break;
            case TransferState.FileTrasnferStart:
                if (!this.fileMetadataList || this.fileMetadataList.length <= 0)
                    return;
                this.pc.onicecandidate = null;
                this.emit("fileInfo", { files: this.fileMetadataList });
                this.initWorkers();
                this.onPauseEvent();
                if (this.background)
                    this.interrupt();
                break;
        }
    }
    async onSendData(dataType, packet, fileId) {
        switch (dataType) {
            case DataType.PublicEncryptionAndSigningKey:
                this.sendLocalPublicKeys();
                break;
            case DataType.PublicEncrytionAndSigningKeyRecievedAck:
                this.sendAckMessage(dataType);
                break;
            case DataType.PrivacyConfirm:
                this.sendPrivacyConfirm();
                break;
            case DataType.PrivacyConfirmAck:
                this.sendAckMessage(dataType);
                break;
            case DataType.TransferKey:
                this.sendWrappedLocalTransferKey();
                break;
            case DataType.TransferKeyAck:
                this.sendAckMessage(dataType);
                break;
            case DataType.FileListMetadata:
                this.sendFileListMetadata();
                break;
            case DataType.FileListMetadataAck:
                this.sendAckMessage(dataType);
                break;
            case DataType.ChunkSendComplete:
                if (packet) {
                    const fileId = packet[1];
                    this.retryChunksAck.set(fileId, false);
                    this.sendUntilAckTrue(packet, () => {
                        const currFileId = fileId;
                        const hasRecieved = this.retryChunksAck.get(currFileId) ?? false;
                        return hasRecieved;
                    });
                }
                break;
            case DataType.RetryChunks:
                if (packet) {
                    await this.sendWithBackPressure(packet);
                }
                break;
            case DataType.FileHash:
                if (packet && fileId !== undefined) {
                    this.filesHashAck.set(fileId, false);
                    this.sendUntilAckTrue(packet, () => {
                        const currFileId = fileId;
                        const hasRecieved = this.filesHashAck.get(currFileId) ?? false;
                        return hasRecieved;
                    });
                }
                break;
        }
    }
    async onRecieveData(payload) {
        const dataType = payload[0];
        const data = payload.subarray(1);
        // console.log(dataType, "recv");
        switch (dataType) {
            case DataType.PublicEncryptionAndSigningKey:
                this.onPublicKeysRecieved(data);
                break;
            case DataType.PublicEncrytionAndSigningKeyRecievedAck:
                this.publicKeysRecievedAck = true;
                break;
            case DataType.PrivacyConfirm:
                this.onPrivacyConfirmRecieve();
                break;
            case DataType.PrivacyConfirmAck:
                this.privacyConfirmedAck = true;
                if (this.localPrivacyConfirmed && this.remotePrivacyConfirmed && this.privacyConfirmedAck) {
                    this.onUpdateTransferState(TransferState.TransferKeySend);
                }
                break;
            case DataType.TransferKey:
                this.onWrappedTransferKeyRecieved(data);
                break;
            case DataType.TransferKeyAck:
                this.transferKeyRecievedAck = true;
                if (this.clipboard) {
                    this.activateClipboard();
                    break;
                }
                if (this.peerType === PeerType.Sender) {
                    this.onUpdateTransferState(TransferState.FileMetadataSend);
                }
                break;
            case DataType.FileListMetadata:
                this.onFileListMetadataRecieve(data).catch(error => this.failSend(error));
                break;
            case DataType.FileListMetadataAck:
                if (!this.fileMetadataRecievedAck && data[0] === 1 && this.peerType === PeerType.Sender)
                    this.enableParallel();
                this.fileMetadataRecievedAck = true;
                this.onUpdateTransferState(TransferState.FileTrasnferStart);
                break;
            case DataType.Parallel:
                this.parallel?.handle(data);
                break;
            case DataType.FileChunk: {
                const fileId = data[4];
                // Accept chunks already in flight. Only the producer pauses.
                this.speedCalc.addSample(payload.length);
                const worker = this.getFileIdWorker(fileId);
                if (worker) {
                    // Transfer the original RTC buffer. The view skips the packet type.
                    const setChunkReq = {
                        action: WorkerAction.SetIncomingChunk,
                        payload: {
                            packet: data
                        }
                    };
                    worker.postMessage(setChunkReq, [data.buffer]);
                }
                break;
            }
            case DataType.ChunkSendComplete: {
                console.log("chunk sent complete");
                const fileId = data[0];
                const worker = this.getFileIdWorker(fileId);
                if (worker) {
                    const getBitmapReq = {
                        action: WorkerAction.GetBitmap,
                        payload: {
                            fileId: fileId,
                        }
                    };
                    worker.postMessage(getBitmapReq);
                }
                break;
            }
            case DataType.RetryChunks: {
                const { fileId, bitmap } = decodeChunksBitmap(data);
                if (this.retryChunksAck.get(fileId))
                    return;
                this.retryChunksAck.set(fileId, true);
                const worker = this.getFileIdWorker(fileId);
                if (!worker)
                    throw new Error("no worker with fileId: " + fileId + " found.");
                if (isBitmapComplete(bitmap)) {
                    const hashReq = {
                        action: WorkerAction.GetFileHash,
                        payload: {
                            fileId: fileId,
                        }
                    };
                    worker.postMessage(hashReq);
                    return;
                }
                const bitmapBuffer = bitmap.buffer;
                const nextChunkReq = {
                    action: WorkerAction.RetryMissingChunks,
                    payload: { fileId: fileId, bitmap: bitmapBuffer },
                };
                worker.postMessage(nextChunkReq, [bitmapBuffer]);
                break;
            }
            case DataType.FileHash: {
                this.onFileHashRecieve(data);
                break;
            }
            case DataType.FileHashAck: {
                const fileId = data[0];
                if (this.filesHashAck.get(fileId) !== false)
                    break;
                // The peer still needs the hash after the last chunk arrives.
                this.filesHashAck.set(fileId, true);
                if (!this.probe)
                    this.emit("fileUploadComplete", { fileId });
                if (this.finished)
                    this.stopParallel();
                break;
            }
            case DataType.TransferPause:
            case DataType.FilePause:
                this.onRemotePause(payload);
                break;
            case DataType.TransferPauseAck:
            case DataType.FilePauseAck:
                // Legacy clients expect these. Ordered channels need no retry timer.
                break;
        }
    }
    async sendLocalPublicKeys() {
        if (!this.localEncKeys)
            this.localEncKeys = await generateEncryptionKeyPair();
        if (!this.localSigKeys)
            this.localSigKeys = await generateSigningKeyPair();
        const publicEncKeyBuff = await exportPublicKeyToBinary(this.localEncKeys.publicKey);
        const publicSigKeyBuff = await exportPublicKeyToBinary(this.localSigKeys.publicKey);
        const packetBuffer = encodePublicKeys(publicEncKeyBuff, publicSigKeyBuff);
        this.sendUntilAckTrue(packetBuffer, () => this.publicKeysRecievedAck);
    }
    async onPublicKeysRecieved(payload) {
        let offset = 0;
        const encKeyLen = 294;
        const sigKeyLen = 91;
        if (payload.length !== encKeyLen + sigKeyLen)
            throw new Error("public keys payload arrived missmatched");
        const encKeyBuff = payload.subarray(offset, encKeyLen + offset);
        offset += encKeyLen;
        const sigKeyBuff = payload.subarray(offset, sigKeyLen + offset);
        this.remoteEncPublicKey = await importEncryptionPublicKey(encKeyBuff);
        this.remoteSigPublicKey = await importSigningPublicKey(sigKeyBuff);
        this.onSendData(DataType.PublicEncrytionAndSigningKeyRecievedAck);
        await this.displaySafetyNum(payload);
    }
    async displaySafetyNum(remotePubKeys) {
        if (!this.localEncKeys || !this.localSigKeys)
            throw new Error("Public keys not initialized properly");
        const localEncKeyBuff = await exportPublicKeyToBinary(this.localEncKeys.publicKey);
        const localSigKeyBuff = await exportPublicKeyToBinary(this.localSigKeys.publicKey);
        const localPubKeys = new Uint8Array(localEncKeyBuff.length + localSigKeyBuff.length);
        let offset = 0;
        localPubKeys.set(localEncKeyBuff, offset);
        offset += localEncKeyBuff.length;
        localPubKeys.set(localSigKeyBuff, offset);
        const safetyCode = this.peerType === PeerType.Sender ?
            await generateSafetyNumber(localPubKeys, remotePubKeys) :
            await generateSafetyNumber(remotePubKeys, localPubKeys);
        this.emit("safetyCode", { value: safetyCode });
    }
    onPrivaryPopoverConfirm(isSecure) {
        this.onUpdateTransferState(TransferState.PrivacyConfirm);
    }
    sendPrivacyConfirm() {
        this.localPrivacyConfirmed = true;
        const packet = new Uint8Array(1);
        packet[0] = DataType.PrivacyConfirm;
        this.sendUntilAckTrue(packet, () => this.privacyConfirmedAck);
    }
    onPrivacyConfirmRecieve() {
        this.remotePrivacyConfirmed = true;
        this.onSendData(DataType.PrivacyConfirmAck);
        if (this.localPrivacyConfirmed && this.remotePrivacyConfirmed && this.privacyConfirmedAck) {
            this.onUpdateTransferState(TransferState.TransferKeySend);
        }
    }
    async sendWrappedLocalTransferKey() {
        if (!this.remoteEncPublicKey)
            throw new Error("remote encryption public keys not found");
        if (!this.unwrappedLocalTransferKey) {
            this.unwrappedLocalTransferKey = await generateTemporaryTransferKey();
        }
        const wrappedLocalTransferKey = await lockTransferKeyWithRemotePublicKey(this.unwrappedLocalTransferKey, this.remoteEncPublicKey);
        const packetBuffer = encodeWrappedTransferKey(wrappedLocalTransferKey);
        this.sendUntilAckTrue(packetBuffer, () => this.transferKeyRecievedAck);
    }
    async onWrappedTransferKeyRecieved(payload) {
        if (!this.localEncKeys)
            throw new Error("Local encryption keys not initialized.");
        this.unwrappedRemoteTransferKey = await unlockTransferKeyWithPrivateKey(payload, this.localEncKeys.privateKey);
        this.onSendData(DataType.TransferKeyAck);
        if (this.clipboard)
            this.activateClipboard();
    }
    activateClipboard() {
        if (!this.clipboard || this.sendFailed || !this.dataChannel || !this.localPrivacyConfirmed ||
            !this.remotePrivacyConfirmed || !this.transferKeyRecievedAck ||
            !this.unwrappedLocalTransferKey || !this.unwrappedRemoteTransferKey)
            return;
        const first = !this.clipboard.paired;
        this.clipboard.connect(this.dataChannel, this.unwrappedLocalTransferKey, this.unwrappedRemoteTransferKey);
        if (first)
            this.emit("clipboardReady", null);
    }
    endClipboard() {
        if (!this.clipboard)
            return;
        if (!this.sendFailed && this.dataChannel?.readyState === "open") {
            try {
                this.dataChannel.send(Uint8Array.of(DataType.ClipboardEnd));
            }
            catch { /* disconnected */ }
        }
        this.sendFailed = true;
        this.clipboard.end();
        this.recovery?.stop();
        clearTimeout(this.syncTimeout);
        this.sender?.stop();
        this.dataChannel = null;
        this.pc.close();
    }
    async sendFileListMetadata() {
        const metadataList = [];
        for (const [index, fileHandle] of this.fileHandleList.entries()) {
            let fileObj = ("getFile" in fileHandle) ?
                await fileHandle.getFile() : fileHandle;
            const fileId = index;
            const fileName = fileObj.name;
            const fileSize = fileObj.size;
            const fileType = fileObj.type;
            const totalChunks = Math.ceil(fileSize / PeerTransfer.CHUNK_SIZE);
            metadataList.push({ fileId, fileName, fileSize, fileType, totalChunks });
        }
        this.fileMetadataList = metadataList;
        if (!this.localSigKeys || !this.unwrappedLocalTransferKey)
            throw new Error("local signing keys and local transfer key not initialized properly");
        const packet = await encodeAndEncryptFileMatadataWithSignature(this.fileMetadataList, this.localSigKeys.privateKey, this.unwrappedLocalTransferKey);
        this.sendUntilAckTrue(packet, () => this.fileMetadataRecievedAck);
    }
    async onFileListMetadataRecieve(payload) {
        if (!this.remoteSigPublicKey || !this.unwrappedRemoteTransferKey)
            throw new Error("Remote Signature public key or/and remote transfer key not initialized properly");
        if (this.writableReady)
            return this.onSendData(DataType.FileListMetadataAck);
        if (this.loadingMetadata)
            return;
        this.loadingMetadata = true;
        const metadataList = await verifyDecryptAndDecodeFileMetadata(payload, this.remoteSigPublicKey, this.unwrappedRemoteTransferKey);
        if (this.sendFailed)
            return;
        this.probe?.validate(metadataList);
        this.fileMetadataList = metadataList;
        this.onUpdateTransferState(TransferState.FileTrasnferStart);
    }
    async sendAckMessage(ackDataType) {
        // Legacy senders ignore the optional capability byte.
        const packetBuffer = ackDataType === DataType.FileListMetadataAck && this.parallel
            ? Uint8Array.of(ackDataType, 1) : Uint8Array.of(ackDataType);
        await this.sendWithBackPressure(packetBuffer);
    }
    async onFileHashRecieve(payload) {
        const outFileId = payload[0];
        if (this.remoteFileHash.has(outFileId)) {
            await this.sendWithBackPressure(Uint8Array.of(DataType.FileHashAck, outFileId));
            return;
        }
        try {
            if (!this.remoteSigPublicKey || !this.unwrappedRemoteTransferKey)
                throw new Error("remote public signature key and/or remote transfer key not initialized properly.");
            const { fileId, hash } = await verifyDecryptAndDecodeFileHash(payload, this.remoteSigPublicKey, this.unwrappedRemoteTransferKey);
            this.remoteFileHash.set(fileId, hash);
            // emit is verifying hash and check hash in worker
            this.emit("isHashing", {
                fileId: fileId,
            });
            if (this.localFileHash.get(fileId)) {
                const isValid = this.localFileHash.get(fileId) === hash;
                this.emit("isFileValid", {
                    fileId: fileId,
                    isValid: isValid
                });
                if (isValid && !this.probe) {
                    const getFileDwnldReq = {
                        action: WorkerAction.GetFileDownload,
                        payload: {
                            fileId: fileId,
                        }
                    };
                    this.getFileIdWorker(fileId)?.postMessage(getFileDwnldReq);
                }
            }
        }
        catch (err) {
            console.error(err);
        }
        finally {
            const ackPacket = new Uint8Array(2);
            ackPacket[0] = DataType.FileHashAck;
            ackPacket[1] = outFileId;
            await this.sendWithBackPressure(ackPacket);
        }
    }
    cancelLocalPairing() {
        if (!this.localPeer)
            return;
        this.sendFailed = true;
        this.sender?.stop();
        this.dataChannel = null;
        this.pc.close();
    }
    stopBenchmark() {
        if (!this.probe)
            return;
        this.sendFailed = true;
        this.stopParallel();
        this.sender?.stop();
        for (const { worker } of this.workersFileMap)
            worker.terminate();
        this.dataChannel = null;
        this.pc.close();
    }
    failSend(error) {
        if (this.sendFailed)
            return;
        this.sendFailed = true;
        clearTimeout(this.syncTimeout);
        this.recovery?.stop();
        this.release?.();
        this.stopParallel();
        this.sender?.stop();
        // Leave receiver workers available for downloads of already verified files.
        if (this.peerType === PeerType.Sender) {
            for (const { worker } of this.workersFileMap)
                worker.terminate();
        }
        this.emit("error", error instanceof Error ? error : new Error("Transfer failed"));
    }
    handleSendError(error) {
        if (this.active && !this.finished && this.dataChannel?.readyState !== "open") {
            this.interrupt();
        }
        else {
            this.failSend(error);
        }
    }
    async sendUntilAckTrue(payload, checkAck) {
        // A later bitmap round supersedes the previous completion request.
        const key = payload[0] + ":" + payload[1];
        this.pendingAcks.set(key, payload);
        const done = () => this.pendingAcks.get(key) !== payload || checkAck();
        while (!this.sendFailed && !done()) {
            while (this.ready && !this.sendFailed)
                await this.ready;
            if (this.sendFailed)
                break;
            const sender = this.sender;
            if (!sender || done())
                break;
            try {
                await sender.sendUntilAck(payload, done);
            }
            catch (error) {
                if (sender !== this.sender || done())
                    continue;
                this.handleSendError(error);
            }
        }
        if (this.pendingAcks.get(key) === payload)
            this.pendingAcks.delete(key);
    }
    async sendWithBackPressure(data, pause, resume, allowParallel = false) {
        while (!this.sendFailed) {
            while (this.ready && !this.sendFailed)
                await this.ready;
            if (this.sendFailed)
                break;
            const sender = this.sender;
            if (!sender)
                return false;
            try {
                let blocked = false;
                try {
                    const block = () => { blocked = true; pause?.(); };
                    if (allowParallel && this.parallel && data[0] === DataType.FileChunk)
                        await this.parallel.send(data, block);
                    else
                        await sender.send(data, block);
                }
                finally {
                    if (blocked)
                        resume?.();
                }
                return true;
            }
            catch (error) {
                if (sender !== this.sender)
                    continue;
                this.handleSendError(error);
            }
        }
        return false;
    }
}
PeerTransfer.CHUNK_SIZE = CHUNK_SIZE;
function encodePublicKeys(publicEncKeyBuff, publicSigKeyBuff) {
    const totalBufferLength = 1 + publicEncKeyBuff.length + publicSigKeyBuff.length;
    const packetBuffer = new Uint8Array(totalBufferLength);
    let byteOffset = 0;
    const dataTypeValue = DataType.PublicEncryptionAndSigningKey;
    packetBuffer[byteOffset] = dataTypeValue;
    byteOffset++;
    packetBuffer.set(publicEncKeyBuff, byteOffset);
    byteOffset += publicEncKeyBuff.length;
    packetBuffer.set(publicSigKeyBuff, byteOffset);
    return packetBuffer;
}
function encodeWrappedTransferKey(wrappedTransferKey) {
    const totalBufferLenght = 1 + wrappedTransferKey.length;
    const packetBuffer = new Uint8Array(totalBufferLenght);
    let byteOffset = 0;
    const dataTypeValue = DataType.TransferKey;
    packetBuffer[byteOffset] = dataTypeValue;
    byteOffset++;
    packetBuffer.set(wrappedTransferKey, byteOffset);
    return packetBuffer;
}
export function encodeFileMetadataList(fileMetadataList) {
    const stringEncoder = new TextEncoder();
    const encodedFiles = [];
    let totalSize = 0;
    for (const metadata of fileMetadataList) {
        const { fileId, fileSize, fileType, fileName, totalChunks } = metadata;
        const encodedFileType = stringEncoder.encode(fileType);
        const encodedFileName = stringEncoder.encode(fileName);
        // ID(1) + TotalChunks(4) + FileSize(8) + TypeLen(1) + NameLen(1) + Strings
        const entrySize = 1 + 4 + 8 + 1 + 1 + encodedFileType.length + encodedFileName.length;
        const filePacket = new Uint8Array(entrySize);
        let offset = 0;
        // 1. File ID
        filePacket[offset] = fileId;
        offset += 1;
        // 4. Total Chunks (4 bytes)
        setUint32BE(filePacket, offset, totalChunks);
        offset += 4;
        // 5. File Size (8 bytes)
        setBigUint64BE(filePacket, offset, BigInt(fileSize));
        offset += 8;
        // 6. File Type Length + Data
        filePacket[offset] = encodedFileType.length;
        offset += 1;
        filePacket.set(encodedFileType, offset);
        offset += encodedFileType.length;
        // 7. File Name Length + Data
        filePacket[offset] = encodedFileName.length;
        offset += 1;
        filePacket.set(encodedFileName, offset);
        offset += encodedFileName.length;
        encodedFiles.push(filePacket);
        totalSize += entrySize;
    }
    const finalBuffer = new Uint8Array(totalSize);
    let mainOffset = 0;
    for (const fileBuffer of encodedFiles) {
        finalBuffer.set(fileBuffer, mainOffset);
        mainOffset += fileBuffer.length;
    }
    return finalBuffer;
}
export async function encodeAndEncryptFileMatadataWithSignature(fileMetadataList, localSigPrivateKey, localTransferKey) {
    const encodedFileMetadata = encodeFileMetadataList(fileMetadataList);
    const { iv, ciphertext: encryptedData } = await encryptData(encodedFileMetadata, localTransferKey);
    const signatureBuffer = await createSignature(encryptedData, localSigPrivateKey);
    const packetBuffer = new Uint8Array(1 + signatureBuffer.length + iv.length + encryptedData.length);
    let offset = 0;
    packetBuffer[offset] = DataType.FileListMetadata;
    offset++;
    packetBuffer.set(signatureBuffer, offset);
    offset += signatureBuffer.length;
    packetBuffer.set(iv, offset);
    offset += iv.length;
    packetBuffer.set(encryptedData, offset);
    return packetBuffer;
}
export async function verifyDecryptAndDecodeFileMetadata(payload, remoteSigPubKey, unwrappedRemoteTransferKey) {
    // signature 64 bytes and iv 12 bytes
    let offset = 0;
    const signatureLen = 64;
    const ivLen = 12;
    const signature = payload.subarray(offset, offset + signatureLen);
    offset += signature.length;
    const iv = payload.subarray(offset, offset + ivLen);
    offset += iv.length;
    const data = payload.subarray(offset);
    const isVaild = await verifySignature(data, signature, remoteSigPubKey);
    if (!isVaild)
        throw new Error("The file metadata not valid");
    const decryptedData = await decryptData(data, iv, unwrappedRemoteTransferKey);
    const stringDecoder = new TextDecoder();
    const metadataList = [];
    offset = 0;
    while (offset < decryptedData.length) {
        // 1. File ID
        const fileId = decryptedData[offset];
        offset += 1;
        const totalChunks = getUint32BE(decryptedData, offset);
        offset += 4;
        const fileSize = Number(getBigUint64BE(decryptedData, offset));
        offset += 8;
        // 6. File Type Length + Data
        const typeLen = decryptedData[offset];
        offset += 1;
        const fileType = stringDecoder.decode(decryptedData.subarray(offset, offset + typeLen));
        offset += typeLen;
        // 7. File Name Length + Data
        const fileNameLen = decryptedData[offset];
        offset += 1;
        const fileName = stringDecoder.decode(decryptedData.subarray(offset, offset + fileNameLen));
        ;
        offset += fileNameLen;
        metadataList.push({ fileId, totalChunks, fileSize, fileType, fileName });
    }
    return metadataList;
}
export function encodeChunksBitmap(fileId, totalChunks, bitmap) {
    const totalBufferLen = 1 + 1 + 4 + bitmap.length;
    const packet = new Uint8Array(totalBufferLen);
    let offset = 0;
    packet[offset] = DataType.RetryChunks;
    offset++;
    packet[offset] = fileId;
    offset++;
    setUint32BE(packet, offset, totalChunks);
    offset += 4;
    packet.set(bitmap, offset);
    offset += bitmap.length;
    return packet;
}
export function decodeChunksBitmap(packet) {
    let offset = 0;
    const fileId = packet[offset];
    offset++;
    const totaChunks = getUint32BE(packet, offset);
    offset += 4;
    const bitmap = packet.slice(offset);
    offset += bitmap.length;
    // const missingChunks = getMissingChunks(bitmap, totaChunks);
    return {
        fileId,
        bitmap,
    };
}
export async function encodeAndEncryptFileHashWithSignature(fileId, hash, localSigPrivateKey, localTransferKey) {
    const stringEncoder = new TextEncoder();
    const encodedHashStr = stringEncoder.encode(hash);
    const encodedData = new Uint8Array(1 + encodedHashStr.length);
    let offset = 0;
    encodedData[offset] = fileId;
    offset++;
    encodedData.set(encodedHashStr, offset);
    const { iv, ciphertext: encryptedData } = await encryptData(encodedData, localTransferKey);
    const signatureBuffer = await createSignature(encryptedData, localSigPrivateKey);
    const packet = new Uint8Array(1 + 1 + signatureBuffer.length + iv.length + encryptedData.length);
    offset = 0;
    packet[offset] = DataType.FileHash;
    offset++;
    packet[offset] = fileId;
    offset++;
    packet.set(signatureBuffer, offset);
    offset += signatureBuffer.length;
    packet.set(iv, offset);
    offset += iv.length;
    packet.set(encryptedData, offset);
    offset += encryptedData.length;
    return packet;
}
export async function verifyDecryptAndDecodeFileHash(payload, remoteSigPubKey, unwrappedRemoteTransferKey) {
    // signature 64 bytes and iv 12 bytes
    let offset = 0;
    const signatureLen = 64;
    const ivLen = 12;
    const outFileId = payload[offset];
    offset++;
    const signature = payload.subarray(offset, offset + signatureLen);
    offset += signature.length;
    const iv = payload.subarray(offset, offset + ivLen);
    offset += iv.length;
    const data = payload.subarray(offset);
    const isVaild = await verifySignature(data, signature, remoteSigPubKey);
    if (!isVaild)
        throw new Error("The file hash not valid");
    const decryptedData = await decryptData(data, iv, unwrappedRemoteTransferKey);
    const stringDecoder = new TextDecoder();
    offset = 0;
    const fileId = decryptedData[offset];
    offset++;
    const hash = stringDecoder.decode(decryptedData.subarray(offset));
    if (outFileId !== fileId)
        throw new Error("file Ids not matches on packet");
    return {
        fileId,
        hash,
    };
}
