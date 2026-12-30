import { MiB } from "./sample.js";
export function plan(limit) {
    const KiB = [128, 64, 32, 16].find(k => k * 1024 <= limit);
    if (!KiB)
        throw new Error("WebRTC messages must support at least 16 KiB.");
    const base = { name: "Baseline", KiB, bufferMiB: 8, channels: 1, connections: 1 };
    const profiles = [
        base,
        ...[16, 32, 64, 128].filter(k => k < KiB).map(k => ({ ...base, name: k + " KiB chunks", KiB: k })),
        ...[1, 2, 4, 16].map(n => ({ ...base, name: n + " MiB buffer", bufferMiB: n })),
        ...[2, 4, 8].map(n => ({ ...base, name: n + " channels", channels: n })),
        ...[2, 4].map(n => ({ ...base, name: n + " connections", connections: n })),
    ];
    const trials = [];
    for (let round = 1; round <= 3; round++) {
        // Rotate the order to spread out warm-up and changes in Wi-Fi quality.
        for (let i = 0; i < profiles.length; i++) {
            const p = profiles[(i + (round - 1) * 5) % profiles.length];
            for (const from of ["host", "guest"])
                trials.push({ ...p, round, from, sustained: false });
        }
    }
    for (const from of ["host", "guest"]) {
        trials.push({ ...base, name: "Sustained", round: 1, from, sustained: true });
    }
    return trials;
}
export function summary(results) {
    const names = [...new Set(results.map(r => r.name))];
    return names.map(name => {
        const median = (from) => {
            const rates = results.filter(r => r.name === name && r.from === from)
                .map(r => r.MiBps).sort((a, b) => a - b);
            const i = Math.floor(rates.length / 2);
            return rates.length ? (rates[i] + rates[rates.length - 1 - i]) / 2 : null;
        };
        return { name, hostToGuest: median("host"), guestToHost: median("guest") };
    });
}
export function capacity(t) {
    return (t.sustained ? 128 : 20) * MiB;
}
