import { loadModem, waveform } from "./codec.js";
import { describe, reader, routeCounts } from "./description.js";
// The speaker and microphone take turns. The sender only accepts a reply
// carrying this attempt's ID. The normal safety code authenticates the peer.
export async function pairBySound(createPeer, sender, audible, status, signal, record) {
    let connection;
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia)
        throw new Error("Open Rool over HTTPS and allow microphone access.");
    let ctx;
    try {
        ctx = new AudioContext({ sampleRate: 48000 });
    }
    catch {
        ctx = new AudioContext();
    }
    let stream;
    let release;
    let node;
    let stopped = false;
    let timer = 0;
    let rejectStep;
    const failure = new Promise((_, reject) => { rejectStep = reject; });
    const abort = () => rejectStep(new Error("Pairing stopped."));
    signal.addEventListener("abort", abort);
    function timeout(ms, reason) {
        clearTimeout(timer);
        timer = window.setTimeout(() => rejectStep(new Error(reason)), ms);
    }
    async function gather(pc) {
        if (pc.iceGatheringState === "complete")
            return;
        const ready = new Promise(resolve => {
            pc.onicegatheringstatechange = () => {
                if (pc.iceGatheringState === "complete")
                    resolve();
            };
        });
        timeout(15000, "Wi-Fi setup took too long. Check your network and try again.");
        await Promise.race([failure, ready]);
        clearTimeout(timer);
        pc.onicegatheringstatechange = null;
    }
    try {
        status(1, "Allow microphone access on both devices.");
        timeout(45000, "Microphone setup timed out. Allow access and try again.");
        const mic = navigator.mediaDevices.getUserMedia({ audio: {
                echoCancellation: false, noiseSuppression: false, autoGainControl: false,
                channelCount: 1, sampleRate: { ideal: 48000 }
            } }).then(input => {
            if (stopped)
                input.getTracks().forEach(t => t.stop());
            else
                stream = input;
            return input;
        });
        const [input, modem] = await Promise.race([failure, Promise.all([
                mic, loadModem(), ctx.resume(), ctx.audioWorklet.addModule("/assets/sound-input.js")
            ])]);
        input.getAudioTracks()[0].onended = () => rejectStep(new Error("Microphone disconnected. Check the input and retry."));
        modem.disableLog();
        const params = modem.getDefaultParameters();
        params.sampleRateInp = ctx.sampleRate;
        const id = modem.init(params);
        if (id < 0)
            throw new Error("Sound unavailable. Close other audio apps and retry.");
        release = () => modem.free(id);
        const processor = node = new AudioWorkletNode(ctx, "sound-input");
        processor.onprocessorerror = () => rejectStep(new Error("Audio interrupted. Try pairing again."));
        ctx.createMediaStreamSource(input).connect(processor).connect(ctx.destination);
        // Let the browser evaluate network visibility with the microphone
        // permission already resolved. Never request an additional device.
        if (signal.aborted)
            throw new Error("Pairing stopped.");
        const pc = connection = new RTCPeerConnection({ iceServers: [] });
        const peer = createPeer(pc);
        status(1, "Preparing a local connection…");
        await Promise.race([failure, peer.initWRTC()]);
        function listen(expected, session) {
            const offer = expected === "offer";
            const seconds = offer ? 60 : 35;
            status(offer ? 1 : 2, offer ? "Listening. Tap Start pairing on the sender." : "Listening for the reply…", seconds);
            timeout(seconds * 1000, "No signal received. Move closer and retry on both devices. Try audible tones if needed.");
            const read = reader(expected, session, (done, total) => {
                if (done === total)
                    return;
                status(offer ? 1 : 2, "Receiving part " + (done + 1) + " of " + total + "…");
                timeout(18000, "Part of the signal was missed. Move closer and restart both devices.");
            });
            const packet = new Promise(resolve => {
                processor.port.onmessage = ({ data }) => {
                    if (stopped)
                        return;
                    try {
                        const raw = modem.decode(id, new Uint8Array(data.buffer));
                        if (!raw.length)
                            return;
                        const decoded = read(new Uint8Array(raw));
                        if (!decoded)
                            return;
                        record("Received " + routeCounts(decoded.description.sdp));
                        processor.port.onmessage = null;
                        resolve(decoded);
                    }
                    catch (err) {
                        rejectStep(err instanceof Error ? err : new Error("Couldn’t read the signal. Try again."));
                    }
                };
            });
            return Promise.race([failure, packet]);
        }
        async function play(session, mode) {
            status(sender ? 1 : 2, "Gathering local connection details…");
            await gather(pc);
            // Read the final SDP, never the provisional createOffer/createAnswer output.
            const description = pc.localDescription;
            const frames = describe(description, session, mode);
            record("Sending " + routeCounts(description.sdp));
            for (const [index, frame] of frames.entries()) {
                if (index)
                    await Promise.race([failure, new Promise(resolve => setTimeout(resolve, 400))]);
                const samples = waveform(modem, id, frame, mode, !sender);
                const buffer = ctx.createBuffer(1, samples.length, 48000);
                buffer.getChannelData(0).set(samples);
                const source = ctx.createBufferSource();
                source.buffer = buffer;
                source.connect(ctx.destination);
                const part = frames.length > 1 ? " " + (index + 1) + " of " + frames.length : "";
                status(sender ? 1 : 2, (sender ? "Sending pairing signal" : "Signal received. Replying") + part + "…", buffer.duration);
                timeout(15000, "Playback interrupted. Check your speaker and retry.");
                const done = new Promise(resolve => { source.onended = () => resolve(); });
                source.start();
                await Promise.race([failure, done]);
            }
        }
        if (sender) {
            const session = crypto.getRandomValues(new Uint32Array(1))[0];
            await play(session, audible);
            const answer = await listen("answer", session);
            await Promise.race([failure, pc.setRemoteDescription(answer.description)]);
        }
        else {
            const offer = await listen("offer");
            status(2, "Preparing the reply…");
            timeout(10000, "Couldn’t prepare a reply. Try again on both devices.");
            await Promise.race([failure, pc.setRemoteDescription(offer.description)]);
            const answer = await Promise.race([failure, pc.createAnswer()]);
            await Promise.race([failure, pc.setLocalDescription(answer)]);
            // Leave time for the sender's speaker to drain before replying.
            await Promise.race([failure, new Promise(resolve => setTimeout(resolve, 650))]);
            await play(offer.session, offer.audible);
        }
    }
    catch (error) {
        connection?.close();
        throw error;
    }
    finally {
        stopped = true;
        clearTimeout(timer);
        signal.removeEventListener("abort", abort);
        if (connection)
            connection.onicegatheringstatechange = null;
        node?.port.close();
        node?.disconnect();
        stream?.getTracks().forEach(t => t.stop());
        release?.();
        void ctx.close();
    }
}
