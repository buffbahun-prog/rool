import { CHUNK_SIZE } from "./transfer.js";
import { DataType } from "../types.js";
import { createPeerConnection } from "./webrtc.js";
const MiB = 1024 * 1024;
const EXTRA = 3;
const END = 1;
const ACK = 2;
// Extra connections carry only existing encrypted chunks. Negotiate them
// inside the established channel, never through a second room.
export class ParallelTransfer {
    constructor(main, sending, receive, localOnly = false) {
        this.main = main;
        this.sending = sending;
        this.receive = receive;
        this.localOnly = localOnly;
        this.lanes = new Map();
        this.stopped = false;
        this.cursor = 0;
        this.wake = () => {
            this.release?.();
            this.waiting = undefined;
            this.release = undefined;
        };
        main.addEventListener("bufferedamountlow", this.wake);
        if (sending) {
            for (let id = 0; id < EXTRA; id++) {
                const lane = this.open(id);
                if (lane)
                    lane.pending = this.describe(id, lane).catch(() => this.drop(id));
            }
        }
    }
    signal(id, message) {
        const bytes = new TextEncoder().encode(JSON.stringify(message));
        const packet = new Uint8Array(bytes.length + 2);
        packet.set([DataType.Parallel, id]);
        packet.set(bytes, 2);
        this.main.send(packet);
    }
    open(id) {
        let pc;
        try {
            pc = this.localOnly ? new RTCPeerConnection({ iceServers: [] }) : createPeerConnection();
            const channel = pc.createDataChannel("rool-data", { negotiated: true, id: 0, ordered: true });
            const lane = { pc, channel, files: new Set(), barriers: new Map(),
                pending: Promise.resolve() };
            this.lanes.set(id, lane);
            lane.timer = setTimeout(() => this.drop(id), 15000);
            channel.binaryType = "arraybuffer";
            channel.bufferedAmountLowThreshold = MiB;
            channel.onbufferedamountlow = this.wake;
            channel.onopen = () => {
                clearTimeout(lane.timer);
                const max = lane.pc.sctp?.maxMessageSize;
                if (max && max < CHUNK_SIZE + 34)
                    return this.drop(id);
                this.main.bufferedAmountLowThreshold = MiB;
                this.wake();
            };
            channel.onerror = channel.onclose = () => this.drop(id);
            pc.onconnectionstatechange = () => {
                if (lane.pc.connectionState === "failed")
                    this.drop(id);
            };
            channel.onmessage = event => {
                if (this.lanes.get(id) !== lane || !(event.data instanceof ArrayBuffer))
                    return;
                const packet = new Uint8Array(event.data);
                if (!this.sending && packet[0] === DataType.FileChunk) {
                    this.receive(packet);
                }
                else if (packet.length === 2 && !this.sending && packet[0] === END) {
                    try {
                        channel.send(Uint8Array.of(ACK, packet[1]));
                    }
                    catch {
                        this.drop(id);
                    }
                }
                else if (packet.length === 2 && this.sending && packet[0] === ACK) {
                    lane.barriers.get(packet[1])?.();
                }
            };
            return lane;
        }
        catch {
            pc?.close();
            return undefined;
        }
    }
    async describe(id, lane) {
        const { pc } = lane;
        const early = [];
        let published = false;
        pc.onicecandidate = ({ candidate }) => {
            if (!candidate || this.lanes.get(id) !== lane)
                return;
            if (!published)
                early.push(candidate);
            else
                try {
                    this.signal(id, candidate);
                }
                catch {
                    this.drop(id);
                }
        };
        const description = this.sending ? await pc.createOffer() : await pc.createAnswer();
        await pc.setLocalDescription(description);
        if (this.lanes.get(id) !== lane)
            return;
        this.signal(id, description);
        published = true;
        for (const candidate of early)
            this.signal(id, candidate);
    }
    handle(data) {
        const id = data[0];
        if (this.stopped || !Number.isInteger(id) || id >= EXTRA || data.length > 65536)
            return;
        let message;
        try {
            message = JSON.parse(new TextDecoder().decode(data.subarray(1)));
        }
        catch {
            return;
        }
        const description = message?.type === (this.sending ? "answer" : "offer");
        const lane = this.lanes.get(id) ?? (!this.sending && description ? this.open(id) : undefined);
        if (!lane)
            return;
        lane.pending = lane.pending.then(async () => {
            if (this.lanes.get(id) !== lane)
                return;
            if (description && !lane.pc.remoteDescription) {
                await lane.pc.setRemoteDescription(message);
                if (!this.sending)
                    await this.describe(id, lane);
            }
            else if (typeof message?.candidate === "string") {
                await lane.pc.addIceCandidate(message);
            }
        }).catch(() => this.drop(id));
    }
    drop(id) {
        const lane = this.lanes.get(id);
        if (!lane)
            return;
        this.lanes.delete(id);
        clearTimeout(lane.timer);
        for (const done of lane.barriers.values())
            done();
        lane.pc.close();
        if (![...this.lanes.values()].some(l => l.channel.readyState === "open")) {
            this.main.bufferedAmountLowThreshold = 4 * MiB;
        }
        this.wake();
    }
    stop() {
        this.stopped = true;
        this.main.removeEventListener("bufferedamountlow", this.wake);
        for (const id of this.lanes.keys())
            this.drop(id);
        this.wake();
    }
    async send(packet, pause) {
        let paused = false;
        while (!this.stopped && this.main.readyState === "open") {
            const active = [...this.lanes].filter(([, lane]) => lane.channel.readyState === "open");
            const count = active.length + 1;
            const high = 8 * MiB / count;
            let best = -1, amount = high;
            // Rotate ties. A lane with an undrained queue gets less work.
            for (let i = 0; i < count; i++) {
                const index = (this.cursor + i) % count;
                const c = index ? active[index - 1][1].channel : this.main;
                if (c.bufferedAmount < amount) {
                    best = index;
                    amount = c.bufferedAmount;
                }
            }
            if (best >= 0) {
                this.cursor = best + 1;
                if (!best)
                    this.main.send(packet);
                else {
                    const [id, lane] = active[best - 1];
                    try {
                        lane.channel.send(packet);
                        lane.files.add(packet[5]);
                    }
                    catch {
                        this.drop(id);
                        continue;
                    }
                }
                return;
            }
            if (!paused) {
                pause();
                paused = true;
            }
            this.waiting ?? (this.waiting = new Promise(resolve => { this.release = resolve; }));
            await this.waiting;
        }
        throw new Error("Transfer interrupted");
    }
    // The primary completion packet could otherwise overtake secondary data.
    // After a lost lane the existing bitmap retry requests any missing chunks.
    async flush(fileId) {
        await Promise.all([...this.lanes].map(([id, lane]) => {
            if (!lane.files.delete(fileId))
                return;
            return new Promise(resolve => {
                const timer = setTimeout(() => this.drop(id), 15000);
                lane.barriers.set(fileId, () => {
                    clearTimeout(timer);
                    lane.barriers.delete(fileId);
                    resolve();
                });
                try {
                    lane.channel.send(Uint8Array.of(END, fileId));
                }
                catch {
                    this.drop(id);
                }
            });
        }));
    }
}
