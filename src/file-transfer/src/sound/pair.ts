import type { PeerTransfer } from "../core/peer-transfer";
import { loadModem, waveform } from "./codec";
import { describe, reader, routeSummary } from "./description";

type Status = (step: number, message: string, seconds?: number) => void;

// The speaker and microphone take turns. The sender only accepts a reply
// carrying this attempt's ID. The normal safety code authenticates the peer.
export async function pairBySound(peer: PeerTransfer, sender: boolean, audible: boolean,
    status: Status, signal: AbortSignal, localOnly: boolean, reportLocal: (summary: string) => void) {
    const pc = peer.pairingConnection;
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia)
        throw new Error("Open Rool over HTTPS and allow microphone access.");
    let ctx: AudioContext;
    try { ctx = new AudioContext({sampleRate:48000}); }
    catch { ctx = new AudioContext(); }
    // Capture exactly the JSON messages normally forwarded by the room socket.
    const candidates: string[] = [];
    let initial: RTCSessionDescriptionInit | undefined;
    const capture = ({value}: {value:string}) => { initial = JSON.parse(value); };
    const collect = ({value}: {value:string}) => {
        const route = JSON.parse(value).candidate;
        if (route) candidates.push(route);
    };
    const descriptionEvent = sender ? "offer" : "answer";
    const candidateEvent = sender ? "senderCandidates" : "recieverCandidates";
    peer.on(descriptionEvent,capture);
    peer.on(candidateEvent,collect);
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
    async function gather() {
        if (pc.iceGatheringState === "complete") return;
        const ready = new Promise<void>(resolve => {
            pc.onicegatheringstatechange = () => {
                if (pc.iceGatheringState === "complete") resolve();
            };
        });
        // A stalled interface must not discard usable addresses from Wi-Fi.
        clearTimeout(timer);
        const deadline = new Promise<void>(resolve => { timer = window.setTimeout(resolve,10000); });
        await Promise.race([failure,ready,deadline]);
        clearTimeout(timer);
        pc.onicegatheringstatechange = null;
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
        status(1,"Preparing a local connection…");
        await Promise.race([failure,peer.initWRTC()]);

        function listen(expected: "offer" | "answer", session?: number) {
            const offer = expected === "offer";
            const seconds = offer ? 60 : 35;
            status(offer ? 1 : 2,offer ? "Listening. Tap Start pairing on the sender." : "Listening for the reply…",seconds);
            timeout(seconds*1000,"No signal received. Move closer and retry on both devices. Try audible tones if needed.");
            const read = reader(expected,session,(done,total)=>{
                if (done===total) return;
                status(offer ? 1 : 2, "Receiving part "+(done+1)+" of "+total+"…");
                timeout(18000,"Part of the signal was missed. Move closer and restart both devices.");
            }, !localOnly);
            const packet = new Promise<NonNullable<ReturnType<typeof read>>>(resolve => {
                processor.port.onmessage = ({data}: MessageEvent<Float32Array>) => {
                    if (stopped) return;
                    try {
                        const raw = modem.decode(id,new Uint8Array(data.buffer));
                        if (!raw.length) return;
                        const decoded = read(new Uint8Array(raw));
                        if (!decoded) return;
                        processor.port.onmessage = null;
                        resolve(decoded);
                    } catch (err) { rejectStep(err instanceof Error ? err : new Error("Couldn’t read the signal. Try again.")); }
                };
            });
            return Promise.race([failure,packet]);
        }

        async function play(session: number, mode: boolean) {
            await gather();
            const gathered = pc.localDescription!;
            const routes = (gathered.sdp ?? "").split(/\r?\n/).filter(l=>l.startsWith("a=candidate:"));
            const frames = describe(initial ?? gathered,session,mode,[...candidates,...routes],!localOnly);
            if (localOnly) reportLocal(routeSummary([...candidates,...routes.map(l=>l.slice(2))]) +
                (pc.iceGatheringState==="complete" ? "" : " (gathering timed out)"));
            for (const [index,frame] of frames.entries()) {
                if (index) await Promise.race([failure,new Promise(resolve=>setTimeout(resolve,400))]);
                const samples = waveform(modem,id,frame,mode);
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

        if (sender) {
            const session = crypto.getRandomValues(new Uint32Array(1))[0];
            await play(session,audible);
            const answer = await listen("answer",session);
            await Promise.race([failure,peer.setAnswer(JSON.stringify(answer.description))]);
            return answer.candidates;
        } else {
            const offer = await listen("offer");
            status(2,"Preparing the reply…");
            timeout(10000,"Couldn’t prepare a reply. Try again on both devices.");
            await Promise.race([failure,peer.setOffer(JSON.stringify(offer.description))]);
            // Leave time for the sender's speaker to drain before replying.
            await Promise.race([failure,new Promise(resolve=>setTimeout(resolve,650))]);
            // Do not begin remote ICE checks until both devices have finished
            // signaling. Otherwise the reply consumes the receiver's ICE budget.
            await play(offer.session,offer.audible);
            return offer.candidates;
        }
    } finally {
        stopped = true;
        clearTimeout(timer);
        signal.removeEventListener("abort",abort);
        peer.off(descriptionEvent,capture);
        peer.off(candidateEvent,collect);
        pc.onicegatheringstatechange = null;
        node?.port.close();
        node?.disconnect();
        stream?.getTracks().forEach(t=>t.stop());
        release?.();
        void ctx.close();
    }
}
