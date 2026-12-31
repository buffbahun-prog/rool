import { bytes, encode, limit, loadModem, unpack } from "./codec";

document.title = "Rool · Sound Lab";
const el = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const listen = el<HTMLButtonElement>("labListen");
const send = el<HTMLButtonElement>("labSend");
const action = el<HTMLButtonElement>("labAction");
const message = el<HTMLInputElement>("labText");
const audible = el<HTMLInputElement>("labAudible");
const status = el("labStatus"), result = el("labResult");
const reading = el("labReading"), time = el("signalTime"), label = el("signalLabel");
const canvas = el<HTMLCanvasElement>("soundWave");
const pen = canvas.getContext("2d")!;
let sending = false;
let cancel: (() => void) | undefined;
let received = 0, expired = 0, rejected = 0;

function wave(samples?: Float32Array) {
    pen.clearRect(0,0,900,230);
    pen.fillStyle = samples ? "#73f2b4" : "#ff513b";
    for (let i=0; i<90; i++) {
        let peak = 0;
        if (samples) {
            for (let j=i*11; j<(i+1)*11; j++) peak = Math.max(peak,Math.abs(samples[j] || 0));
        }
        const h = samples ? Math.min(78, 3 + Math.sqrt(peak)*145) :
            3 + Math.sin(i*.31)**2 * Math.sin(i*Math.PI/90)**3 * 55;
        pen.fillRect(i*10+2,123-h,6,h*2);
    }
}

function refresh() {
    const length = bytes(message.value).length;
    el("labBytes").textContent = length + " / " + limit + " bytes";
    const over = length > limit;
    action.disabled = !cancel && sending && (over || !message.value.trim());
    message.setAttribute("aria-invalid", String(over));
    el("bandHelp").textContent = over ? "Shorten the message by " + (length-limit) + " bytes." :
        audible.checked ? "This plays a burst of beeps. Start at low volume." :
        "High frequencies may be audible. Use a moderate speaker volume.";
}

function idle() {
    cancel = undefined;
    message.disabled = audible.disabled = false;
    action.textContent = sending ? "Send sound" : "Start listening";
    label.textContent = sending ? "Speaker ready" : "Mic off";
    time.textContent = "";
    wave();
    refresh();
}

function choose(sender: boolean) {
    cancel?.();
    sending = sender;
    send.setAttribute("aria-pressed",String(sender));
    listen.setAttribute("aria-pressed",String(!sender));
    el("sendFields").hidden = !sender;
    el("listenHelp").hidden = sender;
    el("labHint").textContent = sender ?
        "Start listening on the other device first. Anyone nearby can receive this. Avoid private information." :
        "Mic turns off after one message or 30 seconds. Audio stays on this device.";
    result.hidden = true;
    status.textContent = "";
    idle();
}

function report(text: string, mode: boolean, seconds: number) {
    const size = bytes(text).length;
    reading.textContent = [mode ? "Audible" : "High frequency", size + " bytes",
        seconds.toFixed(2) + " s of sound", (size/seconds).toFixed(1) + " bytes/s"].join(" · ");
}

function totals() {
    const rate = received + expired ? Math.round(100*received/(received+expired)) + "% successful listens · " : "";
    el("labTotals").textContent = rate + received + " received · " + expired + " timed out · " + rejected + " unrecognized packets";
}

function audioContext() {
    try { return new AudioContext({sampleRate:48000}); }
    catch { return new AudioContext(); }
}

// Compare spectral peaks on this device only. These are digital levels,
// not calibrated room loudness or proof that a packet was decoded.
function monitor(analyser: AnalyserNode) {
    analyser.fftSize = 2048;
    analyser.smoothingTimeConstant = 0;
    const bins = new Float32Array(analyser.frequencyBinCount);
    const rate = analyser.context.sampleRate;
    const peak = (low: number, high: number) => {
        const bin = (hz: number) => Math.round(hz * analyser.fftSize / rate);
        return Math.max(...bins.subarray(bin(low),bin(high)));
    };
    let high = -Infinity, low = -Infinity;
    const display = (db: number) => db < -100 ? "below −100" : Math.round(db);
    return () => {
        analyser.getFloatFrequencyData(bins);
        high = Math.max(high,peak(14900,19600));
        low = Math.max(low,peak(1800,6400));
        el("labLevels").textContent = "Mic peaks at " + rate/1000 + " kHz sample rate · High band " +
            display(high) + " dBFS · Audible band " + display(low) + " dBFS";
    };
}

async function start() {
    if (!sending && (!navigator.mediaDevices?.getUserMedia || !window.isSecureContext)) {
        status.textContent = "Open Rool over HTTPS in a browser with microphone access.";
        return;
    }
    let closed = false;
    let context: AudioContext | undefined, stream: MediaStream | undefined;
    let processor: AudioWorkletNode | undefined, release: (() => void) | undefined;
    let timer = 0;
    let completed = false;
    function finish(note: string) {
        if (closed) return;
        closed = true;
        clearInterval(timer);
        processor?.port.close();
        processor?.disconnect();
        stream?.getTracks().forEach(track => track.stop());
        void context?.close();
        release?.();
        idle();
        if (!completed) reading.textContent = "No completed message.";
        status.textContent = note;
    }
    cancel = () => finish(sending ? "Sending stopped." : "Listening stopped.");
    message.disabled = audible.disabled = true;
    result.hidden = true;
    reading.textContent = "Waiting for a signal…";
    el("labLevels").textContent = "";
    action.textContent = "Stop";
    status.textContent = sending ? "Preparing sound…" : "Allow microphone access to listen.";
    try {
        const ctx = context = audioContext();
        const ready = ctx.resume();
        const mic = sending ? undefined : navigator.mediaDevices.getUserMedia({audio: {
            echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1, sampleRate: {ideal: 48000}
        }}).then(input => {
            if (closed) input.getTracks().forEach(track => track.stop());
            else stream = input;
            return input;
        });
        const [modem,input] = await Promise.all([loadModem(),mic,ready]);
        if (closed) return;
        modem.disableLog();
        const params = modem.getDefaultParameters();
        params.sampleRateInp = ctx.sampleRate;
        const id = modem.init(params);
        if (id < 0) throw new Error("Modem unavailable");
        release = () => modem.free(id);
        if (!input) {
            const text = message.value, mode = audible.checked;
            const samples = encode(modem,id,text,mode);
            const buffer = ctx.createBuffer(1,samples.length,48000);
            buffer.getChannelData(0).set(samples);
            const source = ctx.createBufferSource();
            source.buffer = buffer;
            source.connect(ctx.destination);
            source.onended = () => {
                if (closed) return;
                completed = true;
                report(text,mode,buffer.duration);
                finish("Sound played. Check the other screen for your message.");
                action.textContent = "Send again";
            };
            status.textContent = "Sending… Keep both devices still.";
            label.textContent = mode ? "Audible" : "High frequency";
            const began = ctx.currentTime;
            source.start();
            timer = window.setInterval(() => {
                const elapsed = ctx.currentTime - began;
                wave(samples.subarray(Math.floor(elapsed*48000)));
                time.textContent = Math.max(0,buffer.duration-elapsed).toFixed(1) + " s";
            },60);
            return;
        }
        input.getAudioTracks()[0].onended = () => finish("Microphone disconnected. Reconnect it and try again.");
        await ctx.audioWorklet.addModule("/assets/sound-input.js");
        if (closed) return;
        const node = processor = new AudioWorkletNode(ctx,"sound-input");
        node.onprocessorerror = () => finish("Audio stopped. Try listening again.");
        const deadline = performance.now()+30000;
        let lastPaint = 0;
        node.port.onmessage = ({data}: MessageEvent<Float32Array>) => {
            if (closed) return;
            if (performance.now()-lastPaint > 50) {
                wave(data);
                lastPaint = performance.now();
            }
            try {
                const raw = modem.decode(id,new Uint8Array(data.buffer));
                if (!raw.length) return;
                const packet = unpack(new Uint8Array(raw.buffer,raw.byteOffset,raw.length));
                if (!packet) {
                    rejected++;
                    totals();
                    status.textContent = "Unrecognized signal. Still listening for a Rool message…";
                    return;
                }
                const {text,audible: mode} = packet;
                completed = true;
                report(text,mode,encode(modem,id,text,mode).length/48000);
                received++;
                totals();
                finish("Message received");
                result.textContent = text;
                result.hidden = false;
                action.textContent = "Listen again";
            } catch { finish("Couldn’t read the sound. Try listening again."); }
        };
        const analyser = ctx.createAnalyser();
        const updateLevels = monitor(analyser);
        ctx.createMediaStreamSource(input).connect(analyser).connect(node).connect(ctx.destination);
        updateLevels();
        label.textContent = "Mic on";
        time.textContent = "30 s";
        status.textContent = "Listening… Tap Send sound on the other device.";
        timer = window.setInterval(() => {
            updateLevels();
            const left = Math.ceil((deadline-performance.now())/1000);
            time.textContent = left + " s";
            if (left <= 0) {
                expired++;
                totals();
                finish("No message received. Move closer, disconnect headphones or try audible tones on the sender.");
            }
        },250);
    } catch (error) {
        const denied = error instanceof DOMException && error.name === "NotAllowedError";
        finish(denied && !sending ? "Microphone blocked. Allow it in site settings, then try again." :
            sending ? "Couldn’t play the signal. Check your speaker and reload Sound Lab." :
            "Couldn’t start listening. Check your microphone and use a browser with Web Audio support.");
    }
}

listen.onclick = () => choose(false);
send.onclick = () => choose(true);
action.onclick = () => { if (cancel) cancel(); else void start(); };
message.oninput = audible.onchange = refresh;
document.addEventListener("visibilitychange", () => { if (document.hidden) cancel?.(); });
window.addEventListener("pagehide", () => cancel?.());
choose(false);
