let loaded;
export function loadModem() {
    return loaded ?? (loaded = new Promise((resolve, reject) => {
        const script = document.createElement("script");
        script.src = "/assets/ggwave.js";
        script.onerror = reject;
        script.onload = () => {
            try {
                resolve(ggwave_factory({ print: () => { } }));
            }
            catch (error) {
                reject(error);
            }
        };
        document.head.appendChild(script);
    }).catch(error => {
        loaded = undefined;
        throw error;
    }));
}
export const bytes = (text) => new TextEncoder().encode(text);
export function checksum(data) {
    let crc = -1;
    for (const b of data) {
        crc ^= b;
        for (let i = 0; i < 8; i++)
            crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
    }
    return (crc ^ -1) >>> 0;
}
export function waveform(modem, id, frame, audible) {
    const band = audible ? "AUDIBLE" : "ULTRASOUND";
    const data = modem.encode(id, frame, modem.ProtocolId["GGWAVE_PROTOCOL_" + band + "_FASTEST"], 32);
    if (!data.length)
        throw new Error("No signal");
    return new Float32Array(data.slice().buffer);
}
