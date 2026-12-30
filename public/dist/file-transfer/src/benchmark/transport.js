import { createPeerConnection } from "../core/webrtc.js";
import { MiB } from "./sample.js";
import { capacity, plan } from "./plan.js";
import { collect, diagnostics, pump } from "./lanes.js";
// The existing safety-code-confirmed connection carries only coordination.
// Each peer executes the same bounded plan. Remote input cannot set test sizes.
export class Transport {
    constructor(host, view) {
        this.host = host;
        this.view = view;
        this.label = "rool-transport-v2";
        this.pcs = [];
        this.lanes = [];
        this.inbox = [];
        this.started = false;
        this.timer = 0;
        this.cancel = new AbortController();
        this.paths = [];
        this.limit = 0;
        this.controlRttMs = 0;
    }
    attach(channel) { this.control = channel; }
    sampleQueue() { }
    validate() { throw new Error("Unexpected file in network test."); }
    stop() {
        clearTimeout(this.timer);
        this.cancel.abort();
        for (const pc of this.pcs)
            pc.close();
    }
    deadline(text, seconds) {
        clearTimeout(this.timer);
        this.view.status(text);
        this.timer = window.setTimeout(() => this.view.fail(text + " Timed out. Check both devices and retry."), seconds * 1000);
    }
    send(type, value = null) {
        this.cancel.signal.throwIfAborted();
        const body = new TextEncoder().encode(JSON.stringify({ type, value }));
        const packet = new Uint8Array(body.length + 1);
        packet[0] = 245;
        packet.set(body, 1);
        this.control.send(packet);
    }
    receive(packet) {
        if (packet[0] !== 245 || packet.length > 65536 || this.inbox.length > 8)
            throw new Error("Invalid test packet.");
        const msg = JSON.parse(new TextDecoder().decode(packet.subarray(1)));
        if (msg.type === "tick" && typeof msg.value === "number" && Number.isFinite(msg.value)) {
            this.view.tick(msg.value);
            return;
        }
        if (this.waiter)
            this.waiter(msg);
        else
            this.inbox.push(msg);
        if (!this.host && !this.started)
            void this.run().catch(this.view.fail);
    }
    async next(type) {
        const signal = this.cancel.signal;
        signal.throwIfAborted();
        const msg = this.inbox.shift() ?? await new Promise((resolve, reject) => {
            const abort = () => reject(signal.reason);
            signal.addEventListener("abort", abort, { once: true });
            this.waiter = m => {
                this.waiter = undefined;
                signal.removeEventListener("abort", abort);
                resolve(m);
            };
        });
        if (msg.type !== type)
            throw new Error("Test devices went out of sync. Restart on both devices.");
        return msg.value;
    }
    async sendRaw() {
        if (this.host && !this.started)
            await this.run();
    }
    async describe(pc) {
        await pc.setLocalDescription(this.host ? await pc.createOffer() : await pc.createAnswer());
        if (pc.iceGatheringState !== "complete") {
            await new Promise(resolve => {
                const finish = () => { clearTimeout(timer); pc.onicegatheringstatechange = null; resolve(); };
                const timer = window.setTimeout(finish, 6000);
                pc.onicegatheringstatechange = () => { if (pc.iceGatheringState === "complete")
                    finish(); };
            });
        }
        return pc.localDescription;
    }
    async connect() {
        this.deadline("Connecting four WebRTC paths…", 45);
        for (let i = 0; i < 4; i++) {
            const pc = createPeerConnection();
            this.pcs.push(pc);
            this.lanes.push(Array.from({ length: i === 0 ? 8 : 1 }, (_, id) => {
                const c = pc.createDataChannel("sample", { negotiated: true, id, ordered: true });
                c.binaryType = "arraybuffer";
                c.onerror = c.onclose = () => {
                    if (!this.cancel.signal.aborted)
                        this.view.fail("A test channel disconnected.");
                };
                return c;
            }));
        }
        const publish = async () => this.send("sdp", await Promise.all(this.pcs.map(pc => this.describe(pc))));
        if (this.host)
            await publish();
        const descriptions = await this.next("sdp");
        if (!Array.isArray(descriptions) || descriptions.length !== 4)
            throw new Error("Missing test connections.");
        await Promise.all(this.pcs.map((pc, i) => pc.setRemoteDescription(descriptions[i])));
        if (!this.host)
            await publish();
        await Promise.all(this.lanes.flat().map(c => c.readyState === "open" ? undefined :
            new Promise(resolve => { c.onopen = () => resolve(); })));
        const local = Math.min(131072, ...this.pcs.map(pc => pc.sctp?.maxMessageSize || 65536));
        this.send("limit", local);
        const remote = Number(await this.next("limit"));
        if (!Number.isFinite(remote))
            throw new Error("Invalid message limit.");
        this.limit = Math.min(local, remote);
        this.paths.push(...await Promise.all(this.pcs.map(pc => diagnostics(pc).catch(() => null))));
    }
    async measure(trial, index) {
        const lanes = trial.connections > 1 ? this.lanes.slice(0, trial.connections).map(group => group[0])
            : this.lanes[0].slice(0, trial.channels);
        const signal = this.cancel.signal;
        let bytes, peakBytes, ms;
        let samples = [];
        if ((trial.from === "host") === this.host) {
            if (await this.next("ready") !== index)
                throw new Error("Wrong test number.");
            const sent = await pump(lanes, trial, signal);
            const ack = await this.next("received");
            ms = performance.now() - sent.start;
            bytes = sent.bytes;
            peakBytes = sent.peakBytes;
            if (!Array.isArray(ack) || ack[0] !== bytes || !Array.isArray(ack[1]) ||
                !ack[1].every(Number.isFinite))
                throw new Error("Received byte count or samples invalid.");
            samples = ack[1];
            this.send("timing", [ms, peakBytes]);
        }
        else {
            const done = collect(lanes, trial, rate => {
                samples.push(rate);
                this.view.tick(rate);
                this.send("tick", rate);
            }, signal);
            this.send("ready", index);
            bytes = await done;
            this.send("received", [bytes, samples]);
            const timing = await this.next("timing");
            if (!Array.isArray(timing) || !timing.every(Number.isFinite) || timing.length !== 2 ||
                timing[0] <= 0 || timing[1] < 0)
                throw new Error("Invalid test timings.");
            [ms, peakBytes] = timing;
        }
        if (!trial.sustained && bytes !== capacity(trial))
            throw new Error("Incomplete network pass.");
        this.view.result({ ...trial, bytes, ms, peakBytes, samples, MiBps: bytes * 1000 / MiB / ms });
    }
    async run() {
        this.started = true;
        await this.connect();
        // Measure the coordination channel independently of optional ICE stats.
        // Take turns so timer origins on the two devices need not agree.
        for (const initiator of [true, false]) {
            const times = [];
            for (let i = 0; i < 5; i++) {
                if (initiator === this.host) {
                    const start = performance.now();
                    this.send("ping");
                    await this.next("pong");
                    times.push(performance.now() - start);
                }
                else {
                    await this.next("ping");
                    this.send("pong");
                }
            }
            if (times.length)
                this.controlRttMs = times.sort((a, b) => a - b)[2];
        }
        const trials = plan(this.limit);
        for (const [index, trial] of trials.entries()) {
            this.cancel.signal.throwIfAborted();
            const way = trial.from === "host" ? "Host → Guest" : "Guest → Host";
            this.deadline([(index + 1) + "/" + trials.length, way, trial.name].join(" · "), 90);
            await this.measure(trial, index);
        }
        this.send("done");
        await this.next("done");
        clearTimeout(this.timer);
        this.view.complete();
    }
}
