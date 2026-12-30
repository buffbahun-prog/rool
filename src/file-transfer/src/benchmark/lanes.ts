import { capacity, type Trial } from "./plan";
import { MiB } from "./sample";

// The total buffering budget is shared across lanes. Each has independent
// flow control so a slow connection cannot block the others.
export async function pump(lanes: RTCDataChannel[], trial: Trial, signal: AbortSignal) {
    const block = new Uint8Array(trial.KiB * 1024);
    const high = trial.bufferMiB * MiB / lanes.length;
    const maximum = capacity(trial) / lanes.length;
    let bytes = 0, peakBytes = 0;
    const start = performance.now();
    await Promise.all(lanes.map(async channel => {
        channel.bufferedAmountLowThreshold = high / 2;
        let sent = 0;
        while (sent < maximum) {
            signal.throwIfAborted();
            if (channel.bufferedAmount + block.length > high) {
                await new Promise<void>((resolve, reject) => {
                    const cleanup = () => {
                        signal.removeEventListener("abort", abort);
                        channel.removeEventListener("bufferedamountlow", ready);
                    };
                    function ready() { cleanup(); resolve(); }
                    function abort() { cleanup(); reject(signal.reason); }
                    signal.addEventListener("abort", abort);
                    channel.addEventListener("bufferedamountlow", ready);
                });
            }
            signal.throwIfAborted();
            if (trial.sustained && sent && performance.now() - start >= 15000) break;
            channel.send(block);
            sent += block.length;
            bytes += block.length;
            peakBytes = Math.max(peakBytes, lanes.reduce((n, c) => n + c.bufferedAmount, 0));
        }
        // Ordered marker on every lane. The control connection may overtake data.
        channel.send(Uint8Array.of(1));
    }));
    return {bytes, peakBytes, start};
}

export function collect(lanes: RTCDataChannel[], trial: Trial, tick: (rate: number) => void, signal: AbortSignal) {
    let last = performance.now(), bytes = 0, previous = 0;
    return new Promise<number>((resolve, reject) => {
        let pending = lanes.length;
        function cleanup() {
            signal.removeEventListener("abort", abort);
            for (const channel of lanes) channel.onmessage = null;
        }
        function abort() { cleanup(); reject(signal.reason); }
        signal.addEventListener("abort", abort);
        for (const channel of lanes) {
            let total = 0;
            channel.onmessage = event => {
                const n = event.data.byteLength;
                if (n === 1 && total && (trial.sustained || total === capacity(trial) / lanes.length)) {
                    channel.onmessage = null;
                    if (--pending === 0) { cleanup(); resolve(bytes); }
                    return;
                }
                if (n !== trial.KiB * 1024 || total + n > capacity(trial) / lanes.length) {
                    cleanup();
                    reject(new Error("Unexpected WebRTC sample length."));
                    return;
                }
                total += n;
                bytes += n;
                const now = performance.now();
                if (now - last >= 500) {
                    tick((bytes - previous) * 1000 / MiB / (now - last));
                    previous = bytes;
                    last = now;
                }
            };
        }
    });
}

// Whitelist diagnostics. Never export SDP, addresses, candidate IDs or ports.
export async function diagnostics(pc: RTCPeerConnection) {
    const stats = await pc.getStats();
    let id: string | undefined;
    stats.forEach(s => { if (s.type === "transport") id = s.selectedCandidatePairId; });
    const pair = id && stats.get(id);
    if (!pair) return null;
    const local = stats.get(pair.localCandidateId);
    const remote = stats.get(pair.remoteCandidateId);
    return {
        localType: local?.candidateType ?? null, remoteType: remote?.candidateType ?? null,
        protocol: local?.protocol ?? null,
        rttMs: typeof pair.currentRoundTripTime === "number" ? pair.currentRoundTripTime * 1000 : null
    };
}
