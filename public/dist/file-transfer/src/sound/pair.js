import { beacon, readBeacon } from "./readiness.js";
import { loadModem, waveform } from "./codec.js";
import { describe, reader } from "./description.js";
// A temporary, human-readable alias for this peer connection. It is not
// a device identifier or proof of identity. Both users still compare codes.
export function alias(description) {
    const id = description.sdp?.match(/^o=\S+ (\d+) /m)?.[1];
    if (!id)
        return "Rool device";
    const n = Number(id.slice(-6));
    const names = ["Nova", "Orbit", "Comet", "Solar", "Luna", "Vega", "Mars", "Pluto"];
    return names[Math.floor(n / 100) % names.length] + " " + String(n % 100).padStart(2, "0");
}
// The speaker and microphone take turns. The sender only accepts a reply
// carrying this attempt's ID. The normal safety code authenticates the peer.
export async function pairBySound(createPeer, sender, audible, status, signal, identify) {
    signal.throwIfAborted();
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
    let timer = 0, retry = 0, turnaround = 0;
    let rejectStep;
    const failure = new Promise((_, reject) => { rejectStep = reject; });
    const abort = () => rejectStep(new Error("Pairing stopped."));
    signal.addEventListener("abort", abort);
    function timeout(ms, reason) {
        clearTimeout(timer);
        timer = window.setTimeout(() => rejectStep(new Error(reason)), ms);
    }
    try {
        status(0, "Allow microphone access on both devices.");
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
        status(0, "Preparing a local connection…");
        await Promise.race([failure, peer.prepareLocalChannel()]);
        function transmit(frame, mode, announce) {
            const samples = waveform(modem, id, frame, mode);
            const buffer = ctx.createBuffer(1, samples.length, 48000);
            buffer.getChannelData(0).set(samples);
            const source = ctx.createBufferSource();
            source.buffer = buffer;
            source.connect(ctx.destination);
            announce?.(buffer.duration);
            const done = new Promise(resolve => { source.onended = () => resolve(); });
            source.start();
            return Promise.race([failure, done]);
        }
        const invitation = crypto.getRandomValues(new Uint32Array(1))[0];
        const searchTimeout = "No device found. Start pairing on both devices, move closer or try audible tones.";
        async function findReceiver() {
            status(0, "On the other device, open Receive files → Pair by sound → Start pairing.");
            timeout(90000, searchTimeout);
            let found = false;
            const ready = new Promise(resolve => {
                processor.port.onmessage = ({ data }) => {
                    if (stopped || found)
                        return;
                    try {
                        const raw = modem.decode(id, new Uint8Array(data.buffer));
                        if (raw.length !== 11)
                            return;
                        const reply = readBeacon(new Uint8Array(raw));
                        if (!reply?.ready || reply.session !== invitation || reply.audible !== audible)
                            return;
                        found = true;
                        clearTimeout(retry);
                        processor.port.onmessage = null;
                        resolve();
                    }
                    catch {
                        rejectStep(new Error("Couldn’t hear the reply. Try pairing again."));
                    }
                };
            });
            const call = async () => {
                if (found || stopped || signal.aborted)
                    return;
                try {
                    await transmit(beacon(invitation, audible, false), audible);
                    // Leave enough silence for the other speaker to finish its reply.
                    if (!found && !stopped)
                        retry = window.setTimeout(call, 3000);
                }
                catch {
                    rejectStep(new Error("Couldn’t play the signal. Check your speaker."));
                }
            };
            void call();
            await Promise.race([failure, ready]);
            timeout(60000, "Connection setup took too long. Try again on both devices.");
            status(1, "Receiver ready. Preparing the connection…");
            await Promise.race([failure, new Promise(resolve => { turnaround = window.setTimeout(resolve, 500); })]);
        }
        function listen(expected, session) {
            const offer = expected === "offer";
            status(offer ? 0 : 2, offer ? "On the other device, select files → Pair by sound → Start pairing." : "Waiting for the other device to reply…");
            timeout(offer ? 90000 : 35000, offer ? searchTimeout : "No reply received. Move closer and restart both devices.");
            let responding = false, receiving = false;
            let band;
            const read = reader(expected, session, (done, total) => {
                receiving = true;
                if (done === total)
                    return;
                status(offer ? 1 : 2, "Received " + done + " of " + total + " parts…");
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
                        const frame = new Uint8Array(raw);
                        if (offer) {
                            const hello = readBeacon(frame);
                            if (hello) {
                                if (hello.ready || responding || receiving ||
                                    (session !== undefined && (hello.session !== session || hello.audible !== band)))
                                    return;
                                if (session === undefined)
                                    timeout(35000, "No invitation received. Restart pairing on both devices.");
                                session = hello.session;
                                band = hello.audible;
                                responding = true;
                                status(1, "Sender found. Answering automatically…");
                                // Re-acknowledge a repeated invitation if the first reply was lost.
                                turnaround = window.setTimeout(async () => {
                                    if (stopped || signal.aborted)
                                        return;
                                    try {
                                        await transmit(beacon(hello.session, hello.audible, true), hello.audible);
                                        if (!stopped && !receiving)
                                            status(1, "Waiting for connection details…");
                                    }
                                    catch {
                                        rejectStep(new Error("Couldn’t play the reply. Check your speaker."));
                                    }
                                    finally {
                                        responding = false;
                                    }
                                }, 450);
                                return;
                            }
                            if (session === undefined || frame.length < 14 ||
                                new DataView(frame.buffer).getUint32(5) !== session || Boolean(frame[2] & 2) !== band)
                                return;
                        }
                        const decoded = read(frame);
                        if (!decoded)
                            return;
                        timeout(60000, "Connection setup took too long. Try again on both devices.");
                        if (offer)
                            status(2, "Preparing the reply…");
                        identify?.(false, alias(decoded.description));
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
        async function play(description, session, mode) {
            identify?.(true, alias(description));
            // Give the sender time to switch from its speaker to listening.
            if (!sender)
                await Promise.race([failure, new Promise(resolve => setTimeout(resolve, 650))]);
            const frames = describe(description, session, mode);
            for (const [index, frame] of frames.entries()) {
                if (index)
                    await Promise.race([failure, new Promise(resolve => setTimeout(resolve, 400))]);
                const part = frames.length > 1 ? " " + (index + 1) + " of " + frames.length : "";
                timeout(15000, "Playback interrupted. Check your speaker and retry.");
                await transmit(frame, mode, duration => {
                    status(sender ? 1 : 2, (sender ? "Sending connection details" : "Replying") + part + "…", duration);
                });
            }
        }
        timeout(60000, "Connection setup took too long. Try again on both devices.");
        if (sender)
            await findReceiver();
        signal.throwIfAborted();
        await Promise.race([failure, exchangeSDP(pc, sender, audible, play, listen, signal, invitation)]);
    }
    catch (error) {
        connection?.close();
        throw error;
    }
    finally {
        stopped = true;
        clearTimeout(retry);
        clearTimeout(turnaround);
        clearTimeout(timer);
        signal.removeEventListener("abort", abort);
        node?.port.close();
        node?.disconnect();
        stream?.getTracks().forEach(t => t.stop());
        release?.();
        void ctx.close();
    }
}
// One complete local description per device. The browser embeds its own
// addresses. No signaling socket or separate candidate messages.
export async function exchangeSDP(pc, sender, audible, play, listen, signal, session = crypto.getRandomValues(new Uint32Array(1))[0]) {
    async function local(description) {
        await pc.setLocalDescription(description);
        if (pc.iceGatheringState !== "complete") {
            await new Promise((resolve, reject) => {
                const cleanup = () => {
                    pc.removeEventListener("icegatheringstatechange", check);
                    signal.removeEventListener("abort", abort);
                };
                const abort = () => { cleanup(); reject(new Error("Pairing stopped.")); };
                const check = () => {
                    if (pc.iceGatheringState === "complete") {
                        cleanup();
                        resolve();
                    }
                };
                pc.addEventListener("icegatheringstatechange", check);
                signal.addEventListener("abort", abort);
                if (signal.aborted)
                    abort();
                else
                    check();
            });
        }
        signal.throwIfAborted();
        return pc.localDescription;
    }
    if (sender) {
        const offer = await local(await pc.createOffer());
        await play(offer, session, audible);
        const answer = await listen("answer", session);
        await pc.setRemoteDescription(answer.description);
    }
    else {
        const offer = await listen("offer");
        await pc.setRemoteDescription(offer.description);
        const answer = await local(await pc.createAnswer());
        await play(answer, offer.session, offer.audible);
    }
}
