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

export const limit = 64;
export const bytes = (text: string) => new TextEncoder().encode(text);
export function checksum(data: Uint8Array) {
    let crc = -1;
    for (const b of data) {
        crc ^= b;
        for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
    }
    return (crc ^ -1) >>> 0;
}

// Two magic bytes, version, tone mode, UTF-8 payload, CRC32. The CRC
// detects damaged frames after Reed-Solomon decoding, not sender identity.
export function pack(text: string, audible: boolean) {
    const body = bytes(text);
    if (!text.trim() || body.length > limit) throw new RangeError("Invalid message length");
    const frame = new Uint8Array(body.length + 8);
    frame.set([82,76,1,Number(audible)]);
    frame.set(body,4);
    new DataView(frame.buffer).setUint32(frame.length-4, checksum(frame.subarray(0,-4)));
    return frame;
}

export function unpack(frame: Uint8Array) {
    if (frame.length < 9 || frame.length > limit+8 || frame[0] !== 82 || frame[1] !== 76 ||
        frame[2] !== 1 || frame[3] > 1) return;
    if (checksum(frame.subarray(0,-4)) !== new DataView(frame.buffer,frame.byteOffset).getUint32(frame.length-4)) return;
    try {
        const text = new TextDecoder("utf-8",{fatal:true}).decode(frame.subarray(4,-4));
        if (text.trim()) return {text, audible: Boolean(frame[3])};
    } catch { /* Ignore malformed text. */ }
}

export function encode(modem: Modem, id: number, text: string, audible: boolean) {
    return waveform(modem,id,pack(text,audible),audible);
}

export function waveform(modem: Modem, id: number, frame: Uint8Array, audible: boolean, reply = false) {
    // Only the answer is on the critical path for the receiver's ICE timer.
    const band = audible ? "AUDIBLE" : "ULTRASOUND";
    const protocol = "GGWAVE_PROTOCOL_" + band + (reply ? "_FASTEST" : "_FAST");
    const data = modem.encode(id, frame, modem.ProtocolId[protocol], 32);
    if (!data.length) throw new Error("No signal");
    return new Float32Array(data.slice().buffer);
}
