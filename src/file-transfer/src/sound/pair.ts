import type { PeerTransfer } from "../core/peer-transfer";
import { loadModem, waveform } from "./codec";
import { describe, reader } from "./description";

type Status = (step: number, message: string, seconds?: number) => void;

// The speaker and microphone take turns. The sender only accepts a reply
// carrying this attempt's ID. The normal safety code authenticates the peer.
export async function pairBySound(createPeer: (pc: RTCPeerConnection) => PeerTransfer, sender: boolean, audible: boolean,
    status: Status, signal: AbortSignal) {
    let connection: RTCPeerConnection | undefined;
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia)
        throw new Error("Open Rool over HTTPS and allow microphone access.");
    let ctx: AudioContext;
    try { ctx = new AudioContext({sampleRate:48000}); }
    catch { ctx = new AudioContext(); }
    let stream: MediaStream | undefined;
    let release: (() => void) | undefined;
    let node: AudioWorkletNode | undefined;
    let stopped = false;
    let timer = 0;
    let rejectStep: (reason: Error) => void;
    const failure = new Promise<never>((_,reject) => { rejectStep = reject; });
    const abort = () => rejectStep(new Error("Pairing stopped."));
    signal.addEventListener("abort",abort);
    function timeout(ms: number, reason: string) {
        clearTimeout(timer);
        timer = window.setTimeout(() => rejectStep(new Error(reason)),ms);
    }
    try {
        status(1,"Allow microphone access on both devices.");
        timeout(45000,"Microphone setup timed out. Allow access and try again.");
        const mic = navigator.mediaDevices.getUserMedia({audio:{
            echoCancellation:false, noiseSuppression:false, autoGainControl:false,
            channelCount:1, sampleRate:{ideal:48000}
        }}).then(input => {
            if (stopped) input.getTracks().forEach(t=>t.stop());
            else stream = input;
            return input;
        });
        const [input, modem] = await Promise.race([failure,Promise.all([
            mic,loadModem(),ctx.resume(),ctx.audioWorklet.addModule("/assets/sound-input.js")
        ])]);
        input.getAudioTracks()[0].onended = () => rejectStep(new Error("Microphone disconnected. Check the input and retry."));
        modem.disableLog();
        const params = modem.getDefaultParameters();
        params.sampleRateInp = ctx.sampleRate;
        const id = modem.init(params);
        if (id < 0) throw new Error("Sound unavailable. Close other audio apps and retry.");
        release = () => modem.free(id);
        const processor = node = new AudioWorkletNode(ctx,"sound-input");
        processor.onprocessorerror = () => rejectStep(new Error("Audio interrupted. Try pairing again."));
        ctx.createMediaStreamSource(input).connect(processor).connect(ctx.destination);
        // Let the browser evaluate network visibility with the microphone
        // permission already resolved. Never request an additional device.
        if (signal.aborted) throw new Error("Pairing stopped.");
        const pc = connection = new RTCPeerConnection({iceServers:[]});
        const peer = createPeer(pc);
        status(1,"Preparing a local connection…");
        await Promise.race([failure,peer.prepareLocalChannel()]);

        function listen(expected: "offer" | "answer", session?: number) {
            const offer = expected === "offer";
            const seconds = offer ? 60 : 35;
            status(offer ? 1 : 2,offer ? "Listening. Tap Start pairing on the sender." : "Listening for the reply…",seconds);
            timeout(seconds*1000,"No signal received. Move closer and retry on both devices. Try audible tones if needed.");
            const read = reader(expected,session,(done,total)=>{
                if (done===total) return;
                status(offer ? 1 : 2, "Receiving part "+(done+1)+" of "+total+"…");
                timeout(18000,"Part of the signal was missed. Move closer and restart both devices.");
            });
            const packet = new Promise<NonNullable<ReturnType<typeof read>>>(resolve => {
                processor.port.onmessage = ({data}: MessageEvent<Float32Array>) => {
                    if (stopped) return;
                    try {
                        const raw = modem.decode(id,new Uint8Array(data.buffer));
                        if (!raw.length) return;
                        const decoded = read(new Uint8Array(raw));
                        if (!decoded) return;
                        timeout(60000,"Connection setup took too long. Try again on both devices.");
                        if (offer) status(2,"Preparing the reply…");
                        processor.port.onmessage = null;
                        resolve(decoded);
                    } catch (err) { rejectStep(err instanceof Error ? err : new Error("Couldn’t read the signal. Try again.")); }
                };
            });
            return Promise.race([failure,packet]);
        }

        async function play(description: RTCSessionDescriptionInit, session: number, mode: boolean) {
            // Give the sender time to switch from its speaker to listening.
            if (!sender) await Promise.race([failure,new Promise(resolve=>setTimeout(resolve,650))]);
            const frames = describe(description,session,mode);
            for (const [index,frame] of frames.entries()) {
                if (index) await Promise.race([failure,new Promise(resolve=>setTimeout(resolve,400))]);
                const samples = waveform(modem,id,frame,mode,true);
                const buffer = ctx.createBuffer(1,samples.length,48000);
                buffer.getChannelData(0).set(samples);
                const source = ctx.createBufferSource();
                source.buffer = buffer;
                source.connect(ctx.destination);
                const part = frames.length>1 ? " "+(index+1)+" of "+frames.length : "";
                status(sender ? 1 : 2,(sender ? "Sending pairing signal" : "Signal received. Replying")+part+"…",buffer.duration);
                timeout(15000,"Playback interrupted. Check your speaker and retry.");
                const done = new Promise<void>(resolve => { source.onended = () => resolve(); });
                source.start();
                await Promise.race([failure,done]);
            }
        }

        timeout(60000,"Connection setup took too long. Try again on both devices.");
        await Promise.race([failure,exchangeSDP(pc,sender,audible,play,listen,signal)]);
    } catch (error) {
        connection?.close();
        throw error;
    } finally {
        stopped = true;
        clearTimeout(timer);
        signal.removeEventListener("abort",abort);
        node?.port.close();
        node?.disconnect();
        stream?.getTracks().forEach(t=>t.stop());
        release?.();
        void ctx.close();
    }
}

// One complete local description per device. The browser embeds its own
// addresses. No signaling socket or separate candidate messages.
export async function exchangeSDP(
    pc: RTCPeerConnection, sender: boolean, audible: boolean,
    play: (description: RTCSessionDescriptionInit, session: number, mode: boolean) => Promise<void>,
    listen: (type: "offer" | "answer", session?: number) => Promise<{
        description: RTCSessionDescriptionInit; session: number; audible: boolean
    }>, signal: AbortSignal
) {
    async function local(description: RTCSessionDescriptionInit) {
        await pc.setLocalDescription(description);
        if (pc.iceGatheringState !== "complete") {
            await new Promise<void>((resolve,reject) => {
                const cleanup = () => {
                    pc.removeEventListener("icegatheringstatechange", check);
                    signal.removeEventListener("abort", abort);
                };
                const abort = () => { cleanup(); reject(new Error("Pairing stopped.")); };
                const check = () => {
                    if (pc.iceGatheringState === "complete") { cleanup(); resolve(); }
                };
                pc.addEventListener("icegatheringstatechange", check);
                signal.addEventListener("abort", abort);
                if (signal.aborted) abort();
                else check();
            });
        }
        signal.throwIfAborted();
        return pc.localDescription!;
    }

    if (sender) {
        const session = crypto.getRandomValues(new Uint32Array(1))[0];
        const offer = await local(await pc.createOffer());
        await play(offer,session,audible);
        const answer = await listen("answer",session);
        await pc.setRemoteDescription(answer.description);
    } else {
        const offer = await listen("offer");
        await pc.setRemoteDescription(offer.description);
        const answer = await local(await pc.createAnswer());
        await play(answer,offer.session,offer.audible);
    }
}
