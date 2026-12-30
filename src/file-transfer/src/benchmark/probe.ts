import type { ChannelSender } from "../core/channel-sender";
import type { FileMetadata } from "../types";
import { MiB, chunk, sizes } from "./sample";

const START = 240, BLOCK = 241, RECEIVED = 242, VERIFIED = 243, REPORT = 244;

export class Probe {
    readonly label = "rool-speed-v1";
    private channel!: RTCDataChannel;
    private sender!: ChannelSender;
    private phase: "idle" | "raw" | "file" | "verified" | "done" = "idle";
    private remaining = 0;
    private started = 0;
    private raw = 0;
    private peak = 0;
    private rawPeak = 0;
    private beginFile?: () => void;
    readonly temporaryName = crypto.randomUUID() + ".bin";

    constructor(private host: boolean, public size: number,
        private status: (message: string) => void,
        private complete: (rawMs: number, fileMs: number, rawPeak: number, filePeak: number) => void) {}

    attach(channel: RTCDataChannel, sender: ChannelSender) {
        this.channel = channel;
        this.sender = sender;
    }

    sampleQueue(bytes: number) {
        if (this.phase === "raw") this.rawPeak = Math.max(this.rawPeak, bytes);
        if (this.phase === "file") this.peak = Math.max(this.peak, bytes);
    }

    private start(size: number) {
        if (!sizes.includes(size)) throw new Error("Invalid sample size");
        this.size = size;
        this.phase = "raw";
        this.remaining = size * MiB;
        this.status("Testing raw WebRTC · " + size + " MiB");
    }

    async sendRaw(beginFile: () => void, maxMessageSize?: number) {
        if (!this.host || this.phase !== "idle") return; // Duplicate key ACK
        // Production packets include a 6-byte header, 12-byte IV and 16-byte tag.
        if (maxMessageSize && maxMessageSize < chunk + 34) {
            throw new Error("This WebRTC connection allows only " + maxMessageSize +
                " bytes per message. Rool needs " + (chunk + 34) + " bytes per encrypted chunk.");
        }
        this.start(this.size);
        this.beginFile = beginFile;
        const block = new Uint8Array(chunk);
        block[0] = BLOCK;
        this.started = performance.now();
        this.channel.send(Uint8Array.of(START, this.size));
        while (this.remaining > 0) {
            this.remaining -= block.length;
            await this.sender.send(block);
        }
    }

    validate(files: FileMetadata[]) {
        const file = files[0];
        if (this.host || this.phase !== "file" || files.length !== 1 || file.fileId !== 0 ||
            file.fileSize !== this.size * MiB || file.totalChunks !== file.fileSize / chunk) {
            throw new Error("Invalid speed test file");
        }
        // Never use a remote name to create or remove a storage entry.
        file.fileName = this.temporaryName;
    }

    verified() {
        if (this.host || this.phase !== "file") return;
        this.phase = "verified";
        this.channel.send(Uint8Array.of(VERIFIED));
    }

    receive(data: Uint8Array) {
        const op = data[0];
        if (!this.host && this.phase === "idle" && op === START && data.length === 2) {
            this.start(data[1]);
            return;
        }
        if (this.phase === "raw") {
            if (!this.host && op === BLOCK && data.length === chunk) {
                this.remaining -= data.length;
                if (this.remaining) return;
                this.phase = "file";
                this.status("Receiving encrypted sample…");
                this.channel.send(Uint8Array.of(RECEIVED));
                return;
            }
            if (this.host && op === RECEIVED && data.length === 1 && !this.remaining) {
                this.raw = performance.now() - this.started;
                this.phase = "file";
                this.status("Sending encrypted sample and waiting for verification…");
                this.started = performance.now();
                this.beginFile!();
                return;
            }
        }
        if (this.host && this.phase === "file" && op === VERIFIED && data.length === 1) {
            const duration = performance.now() - this.started;
            const report = new Uint8Array(25);
            const view = new DataView(report.buffer);
            report[0] = REPORT;
            view.setFloat64(1, this.raw);
            view.setFloat64(9, duration);
            view.setUint32(17, this.rawPeak);
            view.setUint32(21, this.peak);
            this.channel.send(report);
            this.phase = "done";
            this.complete(this.raw, duration, this.rawPeak, this.peak);
            return;
        }
        if (!this.host && this.phase === "verified" && op === REPORT && data.length === 25) {
            const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
            const raw = view.getFloat64(1), file = view.getFloat64(9);
            if (raw > 0 && raw <= 600000 && file > 0 && file <= 600000) {
                this.phase = "done";
                this.complete(raw, file, view.getUint32(17), view.getUint32(21));
                return;
            }
        }
        throw new Error("Unexpected speed test message");
    }
}
