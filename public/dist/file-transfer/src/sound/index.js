import { bytes, loadModem, waveform } from "./codec.js";
import { estimate, frames, gapMs, limit, nameLimit, reader } from "./packet.js";
document.title = "Rool · Share by sound";
const el = (id) => document.getElementById(id);
const listen = el("labListen");
const send = el("labSend");
const action = el("labAction");
const message = el("labText");
const audible = el("labAudible");
const status = el("labStatus"), result = el("labResult");
const time = el("signalTime"), label = el("signalLabel");
const canvas = el("soundWave");
const pen = canvas.getContext("2d");
let sending = false;
let cancel;
function wave(samples) {
    pen.clearRect(0, 0, 900, 230);
    pen.fillStyle = samples ? "#73f2b4" : "#ff513b";
    for (let i = 0; i < 90; i++) {
        let peak = 0;
        if (samples) {
            for (let j = i * 11; j < (i + 1) * 11; j++)
                peak = Math.max(peak, Math.abs(samples[j] || 0));
        }
        const h = samples ? Math.min(78, 3 + Math.sqrt(peak) * 145) :
            3 + Math.sin(i * .31) ** 2 * Math.sin(i * Math.PI / 90) ** 3 * 55;
        pen.fillRect(i * 10 + 2, 123 - h, 6, h * 2);
    }
}
const picker = el("soundFile");
const chooseFile = el("chooseSoundFile");
const copy = el("labCopy");
const save = el("labSave");
const progress = el("labProgress");
let file;
let received;
function refresh() {
    const size = file ? file.size : bytes(message.value).length;
    const nameSize = file ? bytes(file.name).length : 0;
    const error = size > limit ? "Choose a smaller file or shorten the text. The limit is 4 KB." :
        nameSize > nameLimit ? "Shorten the file name." : "";
    el("labBytes").textContent = file ? "" : size + " / " + limit + " bytes";
    el("soundFilename").textContent = file ? file.name + " · " + file.size + " bytes" : "";
    chooseFile.textContent = file ? "Remove file" : "Or choose a file · 4 KB max";
    message.disabled = !!file || !!cancel;
    chooseFile.disabled = audible.disabled = !!cancel;
    message.setAttribute("aria-invalid", String(!file && !!error));
    action.disabled = sending && !cancel && (!!error || (!file && !message.value.trim()));
    el("bandHelp").textContent = audible.checked ? "Start at low volume." : "High tones may be audible. Use moderate volume.";
    const seconds = estimate(1 + nameSize + size);
    const duration = seconds < 60 ? seconds + " s" : Math.floor(seconds / 60) + " min " + seconds % 60 + " s";
    el("estimate").textContent = error || (size || file ? "About " + duration + ". Start listening on the other device first." : "");
}
function idle() {
    cancel = undefined;
    action.textContent = sending ? "Send sound" : "Start listening";
    label.textContent = sending ? "Speaker ready" : "Mic off";
    time.textContent = "";
    progress.hidden = true;
    wave();
    refresh();
}
function clearResult() {
    received = undefined;
    result.textContent = "";
    result.hidden = copy.hidden = save.hidden = true;
    status.textContent = "";
}
function choose(sender) {
    cancel?.();
    sending = sender;
    send.setAttribute("aria-pressed", String(sender));
    listen.setAttribute("aria-pressed", String(!sender));
    el("sendFields").hidden = !sender;
    el("listenHelp").hidden = sender;
    clearResult();
    idle();
}
function show(payload) {
    received = payload;
    result.hidden = false;
    if ("text" in payload) {
        result.textContent = payload.text;
        copy.hidden = false;
    }
    else {
        result.textContent = payload.name + " · " + payload.data.length + " bytes";
        save.hidden = false;
    }
    action.textContent = "Listen again";
}
copy.onclick = async () => {
    const item = received;
    if (!item || !("text" in item))
        return;
    try {
        await navigator.clipboard.writeText(item.text);
        if (received === item)
            status.textContent = "Text copied.";
    }
    catch {
        if (received === item) {
            window.getSelection()?.selectAllChildren(result);
            status.textContent = "Select and copy the text below.";
        }
    }
};
save.onclick = () => {
    if (!received || !("data" in received))
        return;
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([received.data], { type: "application/octet-stream" }));
    link.download = received.name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
};
function audioContext() {
    try {
        return new AudioContext({ sampleRate: 48000 });
    }
    catch {
        return new AudioContext();
    }
}
async function start() {
    if (!sending && (!navigator.mediaDevices?.getUserMedia || !window.isSecureContext)) {
        status.textContent = "Open Rool over HTTPS in a browser with microphone access.";
        return;
    }
    let closed = false;
    let context, stream;
    let processor, release;
    let timer = 0, next = 0;
    function finish(note) {
        if (closed)
            return;
        closed = true;
        clearInterval(timer);
        clearTimeout(next);
        processor?.port.close();
        processor?.disconnect();
        stream?.getTracks().forEach(track => track.stop());
        void context?.close();
        release?.();
        idle();
        status.textContent = note;
    }
    cancel = () => finish(sending ? "Sending stopped." : "Listening stopped.");
    clearResult();
    action.textContent = "Stop";
    refresh();
    status.textContent = sending ? "Preparing sound…" : "Allow microphone access to listen.";
    try {
        const ctx = context = audioContext();
        const ready = ctx.resume();
        const mic = sending ? undefined : navigator.mediaDevices.getUserMedia({ audio: {
                echoCancellation: false, noiseSuppression: false, autoGainControl: false, channelCount: 1, sampleRate: { ideal: 48000 }
            } }).then(input => {
            if (closed)
                input.getTracks().forEach(track => track.stop());
            else
                stream = input;
            return input;
        });
        const [modem, input] = await Promise.all([loadModem(), mic, ready]);
        if (closed)
            return;
        modem.disableLog();
        const params = modem.getDefaultParameters();
        params.sampleRateInp = ctx.sampleRate;
        const id = modem.init(params);
        if (id < 0)
            throw new Error("Modem unavailable");
        release = () => modem.free(id);
        if (!input) {
            const packets = frames(file ? { name: file.name, data: new Uint8Array(await file.arrayBuffer()) } : { text: message.value });
            if (closed)
                return;
            const mode = audible.checked;
            label.textContent = mode ? "Audible" : "High frequency";
            progress.hidden = false;
            progress.max = packets.length;
            let index = 0;
            const play = () => {
                if (closed)
                    return;
                try {
                    const samples = waveform(modem, id, packets[index], mode);
                    const buffer = ctx.createBuffer(1, samples.length, 48000);
                    buffer.getChannelData(0).set(samples);
                    const source = ctx.createBufferSource();
                    source.buffer = buffer;
                    source.connect(ctx.destination);
                    source.onended = () => {
                        if (closed)
                            return;
                        clearInterval(timer);
                        progress.value = ++index;
                        if (index < packets.length)
                            next = window.setTimeout(play, gapMs);
                        else {
                            finish("Sound played. Check the other screen to confirm receipt.");
                            action.textContent = "Send again";
                        }
                    };
                    status.textContent = "Sending · " + (index + 1) + " of " + packets.length + " bursts";
                    time.textContent = (index + 1) + " / " + packets.length;
                    progress.value = index;
                    const began = ctx.currentTime;
                    source.start();
                    timer = window.setInterval(() => {
                        const elapsed = ctx.currentTime - began;
                        wave(samples.subarray(Math.floor(elapsed * 48000)));
                        progress.value = index + Math.min(1, elapsed / buffer.duration);
                    }, 60);
                }
                catch {
                    finish("Couldn’t play the signal. Check your speaker and try again.");
                }
            };
            play();
            return;
        }
        input.getAudioTracks()[0].onended = () => finish("Microphone disconnected. Try again.");
        await ctx.audioWorklet.addModule("/assets/sound-input.js");
        if (closed)
            return;
        const node = processor = new AudioWorkletNode(ctx, "sound-input");
        node.onprocessorerror = () => finish("Audio stopped. Try listening again.");
        let deadline = performance.now() + 30000, lastPaint = 0;
        const read = reader((done, total) => {
            deadline = performance.now() + 30000;
            progress.hidden = false;
            progress.max = total;
            progress.value = done;
            status.textContent = "Received " + done + " of " + total + " parts. Keep both devices still.";
        });
        node.port.onmessage = ({ data }) => {
            if (closed)
                return;
            if (performance.now() - lastPaint > 50) {
                wave(data);
                lastPaint = performance.now();
            }
            try {
                const raw = modem.decode(id, new Uint8Array(data.buffer));
                if (!raw.length)
                    return;
                const payload = read(new Uint8Array(raw));
                if (!payload)
                    return;
                finish("Received. Wait for the sound to stop before replying.");
                show(payload);
            }
            catch {
                finish("The signal was damaged. Move closer and send again.");
            }
        };
        ctx.createMediaStreamSource(input).connect(node).connect(ctx.destination);
        label.textContent = "Mic on";
        status.textContent = "Listening… Tap Send sound on the other device.";
        timer = window.setInterval(() => {
            const left = Math.ceil((deadline - performance.now()) / 1000);
            time.textContent = left + " s";
            if (left <= 0)
                finish(progress.hidden ? "No signal. Move closer or try audible tones." :
                    "Some parts are missing. Start listening and resend the whole item.");
        }, 250);
    }
    catch (error) {
        const denied = error instanceof DOMException && error.name === "NotAllowedError";
        finish(denied && !sending ? "Microphone blocked. Allow it in site settings, then try again." :
            sending ? "Couldn’t send. Check your file and speaker." : "Couldn’t listen. Check your microphone and try again.");
    }
}
listen.onclick = () => choose(false);
send.onclick = () => choose(true);
chooseFile.onclick = () => {
    if (!file)
        return picker.click();
    file = undefined;
    clearResult();
    refresh();
};
picker.onchange = () => {
    file = picker.files?.[0];
    picker.value = "";
    clearResult();
    refresh();
};
action.onclick = () => { if (cancel)
    cancel();
else
    void start(); };
message.oninput = audible.onchange = () => { clearResult(); idle(); };
document.addEventListener("visibilitychange", () => { if (document.hidden)
    cancel?.(); });
window.addEventListener("pagehide", () => cancel?.());
choose(false);
