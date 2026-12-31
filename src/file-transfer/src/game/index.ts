import { colors } from "./court";
import { roll, tilt } from "./engine";
import { controllerFeedback } from "./feedback";
import { host } from "./host";
import { PadLink } from "./link";

document.title = "Games · Rool";
const el = (id: string) => document.getElementById(id)!;
const code = el("padCode") as HTMLInputElement;
const join = el("joinPad") as HTMLButtonElement;
const invite = new URL(location.href).searchParams.get("pad");
if (invite && /^[a-z0-9]{5}$/i.test(invite)) {
    code.value = invite.toUpperCase();
    el("gameMenu").classList.add("invited");
    el("padForm").querySelector("label")!.textContent = "Connect this phone as your controller";
    join.focus();
}
el("offline").textContent = "Connect to the internet to pair controllers.";
let pairing = false;
function connectivity() {
    for (const id of ["joinPad", "solo", "versus"]) {
        (el(id) as HTMLButtonElement).disabled = pairing || !navigator.onLine;
    }
}
connectivity();
window.addEventListener("online", connectivity);
window.addEventListener("offline", connectivity);
function show(id: string) {
    document.body.classList.add("playing");
    el("gameMenu").hidden = true;
    el("gameExit").hidden = false;
    el("gameMusic").hidden = id !== "court";
    el(id).hidden = false;
}
function start(count: 1 | 2) {
    show("court");
    host(count);
}
el("solo").onclick = () => start(1);
el("versus").onclick = () => start(2);

function controller(link: PadLink) {
    const feedback = controllerFeedback();
    const landscape = matchMedia("(orientation: landscape)");
    const serve = el("serve") as HTMLButtonElement;
    const rotate = el("rotatePad") as HTMLButtonElement;
    const orientationApi = screen.orientation as ScreenOrientation & {lock?: (mode: "landscape") => Promise<void>};
    rotate.hidden = !orientationApi?.lock || !document.fullscreenEnabled;
    rotate.onclick = async () => {
        try {
            if (!document.fullscreenElement) await document.documentElement.requestFullscreen();
            await orientationApi.lock!("landscape");
        } catch {
            rotate.hidden = true;
            if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
        }
    };
    let serial = 0, ticket = 0, vote = 0;
    let action = "", waiting = false, versus = false;
    serve.hidden = true;
    el("padState").textContent = "Connecting…";
    el("touchOn").hidden = false;
    el("tiltOn").textContent = "Enable tilt";
    el("motionHelp").textContent = "Hold your phone flat, screen up, then enable tilt.";
    const range = el("touchAxis") as HTMLInputElement;
    const help = el("motionHelp");
    const enable = el("tiltOn");
    const indicator = el("gauge").firstElementChild as HTMLElement;
    range.hidden = true;
    range.value = "0";
    let kind: "idle" | "touch" | "tilt" = "idle";
    let neutral: number | undefined;
    let orientation = 0, value = 0, seq = 0, last = 0, lastSent = NaN, attempt = 0;
    let timeout = 0;
    function updateAction() {
        serve.hidden = !action || kind === "idle" || !landscape.matches;
        serve.disabled = waiting || vote === ticket;
        serve.textContent = waiting && versus ? "Waiting for other player…" : serve.disabled ? "Ready…" : action;
    }
    serve.onclick = () => {
        if (!ticket || !action || kind === "idle" || !landscape.matches || serve.disabled) return;
        feedback.unlock();
        vote = ticket;
        updateAction();
        transmit(true);
    };
    function transmit(force = false) {
        const now = performance.now();
        if (!force && (now - last < 30 || (value === lastSent && now - last < 250))) return;
        last = now;
        lastSent = value;
        const axis = kind === "tilt" ? tilt(value) : value;
        indicator.style.left = (50 + 40 * axis) + "%";
        const inactive = document.hidden || !landscape.matches || kind === "idle";
        if (inactive) vote = 0;
        link.send(JSON.stringify([++seq, inactive ? "idle" : kind, value, vote]));
        if (force) updateAction();
    }
    function motion(e: DeviceOrientationEvent) {
        if (e.gamma === null || e.beta === null || !Number.isFinite(e.gamma) || !Number.isFinite(e.beta)) return;
        if (!landscape.matches) return;
        const rotation = screen.orientation?.angle ?? window.orientation ?? 90;
        const angle = roll(e.beta, e.gamma, rotation);
        if (neutral === undefined || rotation !== orientation) {
            clearTimeout(timeout);
            neutral = angle;
            orientation = rotation;
            kind = "tilt";
            help.textContent = "Tilt left or right to steer. Hold flat and tap Recenter to reset.";
            enable.textContent = "Recenter";
            updateAction();
        }
        value = angle - neutral;
    }
    function stopMotion() {
        attempt++;
        clearTimeout(timeout);
        window.removeEventListener("deviceorientation", motion);
        enable.textContent = "Enable tilt";
    }
    function touch() {
        stopMotion();
        kind = "touch";
        range.hidden = false;
        el("touchOn").hidden = true;
        value = Number(range.value) / 100;
        help.textContent = "Drag the slider to steer.";
        transmit(true);
    }
    range.oninput = () => {
        if (kind !== "touch") touch();
        value = Number(range.value) / 100;
    };
    el("touchOn").onclick = () => {
        feedback.unlock();
        touch();
        range.focus();
    };
    enable.onclick = async () => {
        feedback.unlock();
        stopMotion();
        const current = attempt;
        neutral = undefined;
        kind = "idle";
        range.hidden = true;
        el("touchOn").hidden = false;
        value = 0;
        transmit(true);
        help.textContent = "Hold the phone flat and still…";
        const fallback = () => {
            if (current !== attempt) return;
            touch();
            help.textContent = "Tilt unavailable. Drag the slider to play or allow motion and try again.";
        };
        try {
            const sensor = window.DeviceOrientationEvent as typeof DeviceOrientationEvent &
                {requestPermission?: () => Promise<string>};
            if (!sensor || (sensor.requestPermission && await sensor.requestPermission() !== "granted")) return fallback();
            if (current !== attempt) return;
            window.addEventListener("deviceorientation", motion);
            timeout = window.setTimeout(fallback, 3000);
        } catch { fallback(); }
    };
    const timer = setInterval(() => transmit(), 1000 / 30);
    function rotateController() {
        neutral = undefined;
        if (kind === "tilt") value = 0;
        transmit(true);
    }
    landscape.addEventListener("change", rotateController);
    const visibility = () => transmit(true);
    document.addEventListener("visibilitychange", visibility);
    function receive(data: unknown[]) {
        const [, status, id, cue, order, nextTicket, label, accepted, players] = data;
        if (typeof order !== "number" || !Number.isSafeInteger(order) || order <= serial ||
            typeof nextTicket !== "number" || !Number.isSafeInteger(nextTicket) ||
            typeof label !== "string" || !["Start game", "Play again", "Resume", ""].includes(label) ||
            typeof status !== "string") return;
        serial = order;
        ticket = nextTicket;
        action = label;
        waiting = accepted === true;
        versus = players === 2;
        el("padState").textContent = status;
        updateAction();
        feedback.receive(id, cue);
    }
    function close() {
        landscape.removeEventListener("change", rotateController);
        if (document.fullscreenElement) void document.exitFullscreen().catch(() => {});
        feedback.close();
        stopMotion();
        clearInterval(timer);
        document.removeEventListener("visibilitychange", visibility);
    }
    return {receive, close};
}

el("padForm").onsubmit = e => {
    e.preventDefault();
    if (pairing) return;
    pairing = true;
    connectivity();
    el("joinStatus").textContent = "Connecting to the court…";
    let pad: ReturnType<typeof controller> | undefined;
    function failed() {
        pad?.close();
        pairing = false;
        document.body.classList.remove("playing");
        el("gameMenu").hidden = false;
        el("gameExit").hidden = el("pad").hidden = true;
        el("joinStatus").textContent = "Connection lost. Check the code or request a new one on the laptop.";
        connectivity();
    }
    const link = new PadLink(() => {
        show("pad");
        pad = controller(link);
    }, raw => {
        let data;
        try { data = JSON.parse(raw); } catch { return; }
        if (!Array.isArray(data) || ![0,1].includes(data[0]) || typeof data[1] !== "string") return;
        el("playerName").textContent = data[0] === 0 ? "P1 · Bottom" : "P2 · Top";
        el("pad").style.setProperty("--player", colors[data[0]]);
        if (data.length < 9) {
            el("padState").textContent = "Update Rool on the laptop and reconnect.";
            return;
        }
        pad?.receive(data);
    }, failed);
    window.addEventListener("pagehide", () => { pad?.close(); link.close(); }, {once:true});
    void link.join(code.value.toUpperCase()).catch(() => { link.close(); failed(); });
};
window.addEventListener("pageshow", e => { if (e.persisted) location.reload(); });
