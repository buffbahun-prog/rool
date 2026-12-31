// ggwave 0.4.0 (MIT), bundled with its WASM for offline use. Its returned
// views point into reusable memory. Always copy before the next library call.
export interface Modem {
    ProtocolId: Record<string, unknown>;
    getDefaultParameters(): {sampleRateInp: number};
    init(params: ReturnType<Modem["getDefaultParameters"]>): number;
    free(id: number): void;
    disableLog(): void;
    encode(id: number, data: Uint8Array, protocol: unknown, volume: number): Int8Array;
    decode(id: number, samples: Uint8Array): Int8Array;
}

declare const ggwave_factory: (options: {print: () => void}) => Promise<Modem>;
let loaded: Promise<Modem> | undefined;
export function loadModem() {
    return loaded ??= new Promise<Modem>((resolve,reject) => {
        const script = document.createElement("script");
        script.src = "/assets/ggwave.js";
        script.onerror = reject;
        script.onload = () => {
            try { resolve(ggwave_factory({print: () => {}})); }
            catch (error) { reject(error); }
        };
        document.head.appendChild(script);
    }).catch(error => {
        loaded = undefined;
        throw error;
    });
}

export const bytes = (text: string) => new TextEncoder().encode(text);
export function checksum(data: Uint8Array) {
    let crc = -1;
    for (const b of data) {
        crc ^= b;
        for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
    }
    return (crc ^ -1) >>> 0;
}

export function waveform(modem: Modem, id: number, frame: Uint8Array, audible: boolean) {
    const band = audible ? "AUDIBLE" : "ULTRASOUND";
    const data = modem.encode(id, frame, modem.ProtocolId["GGWAVE_PROTOCOL_"+band+"_FASTEST"], 32);
    if (!data.length) throw new Error("No signal");
    return new Float32Array(data.slice().buffer);
}
