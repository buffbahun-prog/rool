import { SenderWS } from "../../ws/sender-ws";
import { RecieverWS } from "../../ws/reciever-ws";
import { PeerTransfer } from "../core/peer-transfer";
import { PeerType } from "../types";
import { Transport } from "./transport";
import { plan, summary, type Result } from "./plan";
import { Probe } from "./probe";
import { MiB, sample } from "./sample";

document.title = "Speed test · Rool";
const el = (id: string) => document.getElementById(id)!;
el("offline").textContent = "Offline. You can still test this device.";
const status = (message: string) => { el("benchStatus").textContent = message; };
const number = el("pairNumber");
const confirm = el("confirmTest");
const reset = el("resetTest");
const report = {
    mode: "", sizeMiB: 0, peakPageJSHeapBytes: null as number | null,
    rawPeakQueueBytes: null as number | null, filePeakQueueBytes: null as number | null,
    measurements: [] as {label: string, ms: number, MiBps: number}[],
};
const testMode = el("testMode") as HTMLElement & {value: string};
const diagnostics = () => testMode.value === "network";
function showOptions() {
    const local = testMode.value === "local";
    el("networkHelp").hidden = !diagnostics();
    el("basicHelp").hidden = testMode.value !== "pair";
    el("localHelp").hidden = el("localRun").hidden = !local;
    el("pairedTest").hidden = local;
    el("sizeLabel").hidden = diagnostics();
}
testMode.onchange = showOptions;
showOptions();
let transport: Transport | undefined;
let setupTimer = 0;
const trials: Result[] = [];
const rates: number[] = [];
function draw(rate: number) {
    rates.push(rate);
    if (rates.length > 40) rates.shift();
    el("rate").textContent = rate.toFixed(2) + " MiB/s · recent receive speeds";
    const max = Math.max(...rates, 0.01);
    el("bars").replaceChildren(...rates.map(n => {
        const bar = document.createElement("span");
        bar.style.height = (100 * n / max) + "%";
        return bar;
    }));
}

function display(result: Result) {
    trials.push(result);
    if (!result.samples.length) draw(result.MiBps);
    const path = transport!.paths[0];
    el("pathInfo").textContent = "Baseline · " + trials[0].KiB +
        " KiB · 8 MiB buffer · 1 channel · 1 connection · Control RTT " +
        transport!.controlRttMs.toFixed(1) + " ms" +
        (path ? " · " + [path.localType, path.remoteType, path.protocol].join(" / ") +
            (path.rttMs == null ? "" : " · ICE RTT " + path.rttMs.toFixed(1) + " ms") : "");
    el("matrix").replaceChildren(...summary(trials).map(item => {
        const tr = document.createElement("tr");
        for (const value of [item.name, item.hostToGuest, item.guestToHost]) {
            const cell = document.createElement("td");
            cell.textContent = typeof value === "number" ? value.toFixed(2) : value ?? "—";
            tr.appendChild(cell);
        }
        return tr;
    }));
}

function stage(message: string, reason: string, seconds = 40) {
    if (!running) return;
    status(message);
    clearTimeout(setupTimer);
    setupTimer = window.setTimeout(() => fail(reason), seconds * 1000);
}

let worker: Worker | undefined;
let peer: PeerTransfer | undefined;
let socket: SenderWS | RecieverWS | undefined;
let temporary = "";
let running = false;
let timer = 0, sampling = 0;

function sampleHeap() {
    const memory = (performance as Performance & {memory?: {usedJSHeapSize: number}}).memory;
    if (memory) report.peakPageJSHeapBytes = Math.max(report.peakPageJSHeapBytes ?? 0, memory.usedJSHeapSize);
}

function row(label: string, value: string, detail: string) {
    const dt = document.createElement("dt"), dd = document.createElement("dd");
    const small = document.createElement("small");
    dt.textContent = label;
    dd.textContent = value;
    small.textContent = detail;
    dd.appendChild(small);
    el("results").appendChild(dt);
    el("results").appendChild(dd);
}

function result(label: string, ms: number) {
    const MiBps = report.sizeMiB * 1000 / ms;
    report.measurements.push({label, ms, MiBps});
    row(label, MiBps.toFixed(2) + " MiB/s", ms.toFixed(1) + " ms");
}

async function clean() {
    if (!temporary) return;
    const root = await navigator.storage.getDirectory();
    for (let retry = 0; ; retry++) {
        try { return await root.removeEntry(temporary); }
        catch (error) {
            if (error instanceof DOMException && error.name === "NotFoundError") return;
            if (retry === 4) throw error;
            await new Promise(resolve => setTimeout(resolve, 100));
        }
    }
}

async function finish(message: string, success = false) {
    if (!running) return;
    running = false;
    document.body.classList.remove("inSession");
    clearTimeout(timer);
    clearTimeout(setupTimer);
    if (transport && success) setTimeout(() => transport?.stop(), 2000);
    else transport?.stop();
    clearInterval(sampling);
    sampleHeap();
    worker?.terminate();
    socket?.close();
    // Allow the last ordered report to reach the other browser.
    if (success && (transport || report.mode === "host")) setTimeout(() => peer?.stopBenchmark(), 3000);
    else peer?.stopBenchmark();
    confirm.hidden = true;
    number.textContent = "";
    reset.hidden = true;
    status(message);
    if (success && report.measurements.length) {
        const summary = el("testSummary");
        const slowest = report.measurements.reduce((a,b) => a.ms > b.ms ? a : b);
        const verified = report.measurements.find(item => item.label === "Verified file");
        summary.textContent = verified
            ? "Verified transfer averaged " + verified.MiBps.toFixed(1) + " MiB/s between these devices."
            : slowest.label + " took the longest on this device. Higher speeds are better. Choose File transfer to measure between devices.";
        summary.hidden = false;
    }
    try { await clean(); } catch { status(message + " Could not remove temporary test data."); }
    reset.textContent = success ? "Test again" : "Back to tests";
    reset.hidden = false;
    reset.onclick = () => location.reload();
    if (!success && !trials.length) return;
    const heap = report.peakPageJSHeapBytes;
    el("heap").textContent = heap ? "Sampled peak page JS heap · " + (heap / MiB).toFixed(1) +
        " MiB. Excludes worker and native memory." : "Page JS heap measurement unavailable in this browser.";
    el("exportTest").hidden = false;
}

function fail(error: unknown) {
    void finish(error instanceof Error ? error.message : String(error));
}

async function local() {
    const root = await navigator.storage.getDirectory();
    if (!running) return;
    temporary = crypto.randomUUID() + ".bin";
    const handle = await root.getFileHandle(temporary, {create: true});
    if (!running) return clean();
    worker = new Worker(new URL("./local.worker.js", import.meta.url), {type: "module"});
    worker.onerror = event => fail(event.message || "Worker failed");
    worker.onmessage = ({data}) => {
        clearTimeout(setupTimer);
        if (data.error) fail(data.error);
        else if (data.done) void finish("Device test complete · " + report.sizeMiB + " MiB per pass", true);
        else if (data.ms !== undefined) result(data.label, data.ms);
        else status(data.label + "…");
    };
    worker.postMessage({size: report.sizeMiB, handle});
}

async function pair(host: boolean) {
    const probe = new Probe(host, report.sizeMiB, text => { clearTimeout(setupTimer); status(text); }, (raw, file, rawPeak, filePeak) => {
        report.sizeMiB = probe.size;
        report.rawPeakQueueBytes = rawPeak;
        report.filePeakQueueBytes = filePeak;
        result("Raw WebRTC", raw);
        result("Verified file", file);
        row("Peak send queue", (rawPeak / MiB).toFixed(2) + " MiB", "Raw WebRTC");
        row("Peak send queue", (filePeak / MiB).toFixed(2) + " MiB", "Verified file");
        void finish("Verified · " + probe.size + " MiB per pass", true);
    });
    if (diagnostics()) {
        transport = new Transport(host, {
            status(text) {
                clearTimeout(setupTimer);
                el("telemetry").hidden = false;
                status(text);
            },
            tick: draw, result: display, fail,
            complete: () => void finish("Network tests complete · sustained speeds use one pass each way", true)
        });
    }
    if (!host && !transport) temporary = "0_" + probe.temporaryName;
    const rtc = peer = new PeerTransfer(host ? PeerType.Sender : PeerType.Reciever,
        host && !transport ? [sample(probe.size)] : [], transport ?? probe);
    rtc.on("error", fail);
    rtc.on("safetyCode", ({value}) => {
        if (!running) return;
        stage("Compare safety codes on both devices. Cancel if they differ.", "Confirmation expired. Start a new test.", 180);
        number.textContent = value;
        confirm.hidden = false;
        confirm.onclick = () => {
            number.textContent = "";
            confirm.hidden = true;
            stage("Waiting for both devices…", "Confirmation timed out. Confirm both screens and retry.", 180);
            if (transport) socket?.close();
            rtc.onPrivaryPopoverConfirm(true);
        };
    });
    rtc.on("fileInfo", () => socket?.close());
    rtc.on("isFileValid", ({isValid}) => {
        if (!isValid) return fail("File verification failed");
        try { probe.verified(); } catch (error) { fail(error); }
    });
    if (host) {
        const ws = socket = new SenderWS();
        ws.on("error", fail);
        ws.on("cancelled", () => void finish("The other device canceled the test."));
        ws.on("roomCreate", ({code}) => {
            if (!running) return;
            stage("Open Speed test on the other device" + (transport ? ", choose Network diagnostics" : ", choose File transfer") +
                " and join with this code.", "No guest joined. Create a new room.", 180);
            number.textContent = code;
        });
        ws.on("answer", p => {
            stage("Connecting devices… Keep both screens open.", "Couldn’t connect. Check that both devices can reach each other over Wi-Fi.");
            void rtc.setAnswer(p.value).catch(fail);
        });
        ws.on("recieverCandidates", p => void rtc.addRemoteCandidate(p.value).catch(fail));
        rtc.on("offer", p => ws.sendOffer(p.value));
        rtc.on("senderCandidates", p => ws.sendSenderCandidates(p.value));
        await ws.init();
        if (!running) return ws.close();
        await rtc.initWRTC();
    } else {
        const ws = socket = new RecieverWS();
        ws.on("error", fail);
        ws.on("cancelled", () => void finish("The other device canceled the test."));
        ws.on("offer", p => {
            stage("Connecting devices… Keep both screens open.", "Couldn’t connect. Check that both devices can reach each other over Wi-Fi.");
            void rtc.setOffer(p.value).catch(fail);
        });
        ws.on("senderCandidates", p => void rtc.addRemoteCandidate(p.value).catch(fail));
        rtc.on("answer", p => ws.sendAnswer(p.value));
        rtc.on("recieverCandidates", p => ws.sendRecieverCandidates(p.value));
        await rtc.initWRTC();
        if (!running) return;
        stage("Joining room…", "No host offer arrived. Check the room code and restart the host.");
        await ws.init((el("benchCode") as HTMLInputElement).value.toUpperCase());
        if (!running) ws.close();
    }
}

function start(mode: "local" | "host" | "join") {
    running = true;
    document.body.classList.add("inSession");
    report.mode = mode;
    report.sizeMiB = Number((el("sampleSize") as HTMLElement & {value: string}).value);
    el("setup").hidden = true;
    reset.hidden = false;
    el("benchStatus").tabIndex = -1;
    el("benchStatus").focus();
    reset.onclick = () => { socket?.cancelInvite(); void finish("Test canceled."); };
    if (mode === "local") stage("Opening storage and starting the test worker…", "Storage or worker startup timed out.");
    else stage(mode === "host" ? "Creating room…" : "Preparing secure connection…", "Pairing timed out. Check your connection and retry.");
    sampleHeap();
    sampling = window.setInterval(sampleHeap, 100);
    timer = window.setTimeout(() => fail("Test timed out. Please try again."), mode !== "local" && diagnostics() ? 1800000 : 600000);
    (mode === "local" ? local() : pair(mode === "host")).catch(fail);
}

el("localRun").onclick = () => start("local");
el("hostRun").onclick = () => start("host");
el("pairTest").onsubmit = event => { event.preventDefault(); start("join"); };
el("exportTest").onclick = () => {
    const data = transport ? {
        version: 2, role: report.mode === "host" ? "host" : "guest",
        complete: trials.length === plan(transport.limit).length, controlRttMs: transport.controlRttMs,
        paths: transport.paths, messageLimitBytes: transport.limit, trials, medians: summary(trials)
    } : report;
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], {type: "application/json"}));
    const link = document.createElement("a");
    link.href = url;
    link.download = "rool-speed.json";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 3000);
};
function connectivity() {
    for (const id of ["hostRun", "joinRun"]) (el(id) as HTMLButtonElement).disabled = !navigator.onLine;
}
connectivity();
window.addEventListener("online", connectivity);
window.addEventListener("offline", connectivity);
document.addEventListener("visibilitychange", () => {
    if (document.hidden && running) void finish("Test stopped. Keep both screens open for accurate results.");
});
