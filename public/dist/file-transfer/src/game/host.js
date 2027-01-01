import { Orbit, compass } from "./orbit.js";
import { globe } from "./globe.js";
import { ReadyGate } from "./ready.js";
import { Rally, step, tilt } from "./engine.js";
import { colors, renderer } from "./court.js";
import { PadCues, soundtrack } from "./feedback.js";
import { PadLink } from "./link.js";
const el = (id) => document.getElementById(id);
const names = ["P1 · Bottom", "P2 · Top"];
const buttons = (id) => el(id);
function orbitLayout(canvas, game) {
    document.body.classList.add("orbitHost");
    const bar = document.querySelector(".rallyNav");
    bar.insertBefore(document.querySelector(".scoreStrip"), el("gameMusic"));
    bar.appendChild(el("gamePause"));
    const menu = document.createElement("select");
    menu.id = "cameraMode";
    menu.setAttribute("aria-label", "Camera angle");
    for (const [value, label] of [["auto", "Auto camera"], ["classic", "Classic view"], ["high", "High angle"], ["low", "Low angle"], ["manual", "Drag to orbit"]]) {
        menu.add(new Option(label, value));
    }
    if (matchMedia("(prefers-reduced-motion: reduce)").matches)
        menu.value = "classic";
    bar.insertBefore(menu, el("gameMusic"));
    const render = globe(canvas, game, false, menu);
    if (!document.fullscreenEnabled)
        return render;
    const toggle = document.createElement("button");
    const refresh = () => {
        toggle.textContent = document.fullscreenElement ? "Exit fullscreen" : "Fullscreen";
    };
    refresh();
    toggle.onclick = async () => {
        try {
            if (document.fullscreenElement)
                await document.exitFullscreen();
            else
                await document.documentElement.requestFullscreen();
        }
        catch {
            toggle.textContent = "Fullscreen unavailable";
            toggle.disabled = true;
        }
    };
    document.addEventListener("fullscreenchange", refresh);
    bar.appendChild(toggle);
    return render;
}
export function host(count, orbit = false) {
    const game = orbit ? new Orbit(count) : new Rally(count);
    const field = el("field");
    if (orbit) {
        el("gameTitle").firstChild.textContent = "Orbit ";
        field.setAttribute("aria-label", "Orbit Rally spherical court");
    }
    const music = soundtrack(buttons("gameMusic"), orbit);
    const cues = [new PadCues(), new PadCues()];
    const draw = game instanceof Orbit ? orbitLayout(field, game) : renderer(field, game);
    const axes = [0, 0, 0, 0];
    const seen = [0, 0];
    const connected = [false, false];
    const links = [];
    const slots = [];
    const labels = [];
    const codes = new Set();
    const gate = new ReadyGate(count);
    let serial = 0;
    const pause = buttons("gamePause");
    let state = "waiting";
    let best = 0, deadline = 0, round = 0;
    let running = true;
    function ready(i) { return seen[i] > 0 && performance.now() - seen[i] < 1400; }
    function allReady() { return ready(0) && (count === 1 || ready(1)); }
    function result() {
        return count === 1 ? "Game over" : "Player " + (game.missed === 0 ? 2 : 1) + " wins";
    }
    function notice() {
        if (state === "over")
            return result();
        if (state === "countdown")
            return String(Math.max(1, Math.ceil((deadline - performance.now()) / 1000)));
        if (state === "paused")
            return "Paused";
        if (state === "playing")
            return "Rally " + game.hits;
        if (allReady())
            return "Ready";
        if (connected.slice(0, count).every(Boolean))
            return "Choose controls";
        return "Pair your " + (count === 1 ? "phone" : "phones");
    }
    function roundAction() {
        if (state === "waiting")
            return "Start game";
        if (state === "over")
            return "Play again";
        if (state === "paused")
            return "Resume";
        return "";
    }
    function sendState(i) {
        const status = ready(i) ? notice() : "Choose a control";
        const extra = [++serial, gate.ticket(i), roundAction(), gate.voted(i), count];
        if (game instanceof Orbit) {
            const aim = game.defending === i && game.missed === null ? game.target : null;
            extra.push("orbit", aim ? compass(aim).map(v => Math.round(v * 10000)) : null);
        }
        links[i].send(cues[i].packet(i, status, performance.now(), extra));
    }
    function sync() {
        links.forEach((_, i) => {
            if (!ready(i) && gate.voted(i))
                gate.reset(i);
        });
        if ((state === "playing" || state === "countdown") && (!allReady() || document.hidden))
            state = "paused";
        if (roundAction() && gate.complete && allReady() && !document.hidden) {
            gate.advance();
            if (state !== "paused")
                game.serve(Math.random() - .5, ++round % 2 === 0);
            cues.forEach(cue => cue.clear());
            deadline = performance.now() + 3000;
            state = "countdown";
        }
        const active = state === "playing" || state === "countdown";
        music(active);
        if (orbit) {
            el("players").hidden = active;
            el("court").classList.toggle("counting", state === "countdown");
        }
        const waiting = !allReady();
        el("gameOverlay").hidden = state === "playing";
        const headline = notice();
        if (el("call").textContent !== headline)
            el("call").textContent = headline;
        const missing = links.findIndex((_, i) => !connected[i]);
        const pending = links.map((_, i) => i).filter(i => !gate.voted(i));
        const device = count === 1 ? "your phone" : pending.length === 1 ?
            "Player " + (pending[0] + 1) + "’s phone" : "both phones";
        el("instructions").textContent = waiting
            ? missing >= 0 ? "Open Games on " + (count === 1 ? "your phone" : "Player " + (missing + 1) + "’s phone") + " and enter its code."
                : "Turn the phone sideways and choose tilt or touch."
            : roundAction() ? (state === "over" ? game.hits + " returns · " : "") +
                "Tap " + roundAction() + " on " + device : "";
        pause.hidden = state !== "playing" && state !== "countdown";
        el("score").textContent = "Rally " + game.hits;
        best = Math.max(best, game.hits);
        el("best").textContent = "Best " + best;
        links.forEach((_, i) => {
            if (seen[i])
                labels[i].textContent = !ready(i) ? "Reconnect phone"
                    : roundAction() && !gate.voted(i) ? "Connected" : "Ready";
            sendState(i);
        });
    }
    function pair(i) {
        gate.reset(i);
        cues[i].clear();
        links[i]?.close();
        seen[i] = axes[i] = axes[i + 2] = 0;
        connected[i] = false;
        const slot = slots[i];
        const name = document.createElement("b");
        name.textContent = names[i];
        const label = labels[i] = document.createElement("strong");
        label.textContent = "Pairing…";
        const action = document.createElement("button");
        action.textContent = "New code";
        action.onclick = () => pair(i);
        name.id = "playerSlot" + i;
        action.id = "playerAction" + i;
        action.setAttribute("aria-labelledby", action.id + " " + name.id);
        slot.replaceChildren(name, label, action);
        let last = -1;
        let openedAt = 0;
        function lost() {
            if (links[i] !== link)
                return;
            seen[i] = axes[i] = axes[i + 2] = 0;
            gate.reset(i);
            connected[i] = false;
            label.textContent = "Disconnected";
            action.textContent = "New code";
            action.onclick = () => pair(i);
            sync();
        }
        const link = links[i] = new PadLink(() => {
            connected[i] = true;
            openedAt = performance.now();
            label.textContent = "Connected";
            action.textContent = "Replace";
            action.onclick = () => pair(i);
            sync();
        }, raw => {
            if (links[i] !== link)
                return;
            let data;
            try {
                data = JSON.parse(raw);
            }
            catch {
                return;
            }
            if (Array.isArray(data) && data[0] === "pause" && data[1] === gate.ticket(i)) {
                if (state === "playing" || state === "countdown")
                    pause.click();
                return;
            }
            if (!Array.isArray(data) || (data.length !== 4 && data.length !== 5))
                return;
            const [seq, kind, value, ticket, forward = 0] = data;
            if (!Number.isFinite(forward))
                return;
            if (orbit && data.length < 5) {
                if (performance.now() - openedAt > 1500 && last === -1)
                    label.textContent = "Update phone";
                return;
            }
            if (!Number.isSafeInteger(seq) || seq <= last || !Number.isFinite(value))
                return;
            if (kind === "tilt")
                axes[i] = tilt(value);
            else if (kind === "touch")
                axes[i] = Math.max(-1, Math.min(1, value));
            else if (kind !== "idle")
                return;
            if (orbit)
                axes[i + 2] = kind === "tilt" ? tilt(forward) : Math.max(-1, Math.min(1, forward));
            last = seq;
            const before = ready(i);
            seen[i] = kind === "idle" ? 0 : performance.now();
            if (kind === "idle")
                label.textContent = "Choose controls";
            if (!before && gate.voted(i))
                gate.reset(i);
            const changed = kind !== "idle" && roundAction() && gate.accept(i, ticket);
            if (changed || before !== ready(i))
                sync();
        }, lost);
        sync();
        void link.host(code => {
            if (codes.has(code))
                return pair(i);
            codes.add(code);
            label.textContent = code;
            action.textContent = "Copy link";
            action.onclick = async () => {
                const url = location.origin + "/?rally&pad=" + code;
                try {
                    await navigator.clipboard.writeText(url);
                    action.textContent = "Copied";
                    setTimeout(() => { if (action.textContent === "Copied")
                        action.textContent = "Copy link"; }, 1500);
                }
                catch {
                    window.prompt("Copy controller link", url);
                }
            };
        }).catch(() => { link.close(); lost(); });
    }
    for (let i = 0; i < count; i++) {
        const slot = document.createElement("div");
        slot.style.setProperty("--player", colors[i]);
        el("players").appendChild(slot);
        slots.push(slot);
        pair(i);
    }
    pause.onclick = () => { state = "paused"; sync(); };
    document.addEventListener("visibilitychange", sync);
    const timer = setInterval(sync, 400);
    let last = performance.now(), remaining = 0;
    function frame(now) {
        if (!running)
            return;
        if (state === "countdown" && now >= deadline) {
            state = "playing";
            sync();
        }
        if (state === "playing" && !allReady())
            sync();
        remaining += Math.max(0, Math.min(.08, (now - last) / 1000));
        last = now;
        const prev = game instanceof Orbit ? game.contacts : game.hits;
        while (remaining >= step) {
            const event = game.tick(axes, state === "playing");
            if (event) {
                const { player, cue } = event;
                cues[player].record(cue, now);
                // sync() sends immediately. A second packet covers a dropped hit.
                const link = links[player];
                setTimeout(() => {
                    if (running && links[player] === link && ready(player)) {
                        sendState(player);
                    }
                }, 55);
            }
            remaining -= step;
        }
        if (state === "playing" && game.missed !== null) {
            state = "over";
            sync();
        }
        else if ((game instanceof Orbit ? game.contacts : game.hits) !== prev)
            sync();
        draw(state === "playing");
        requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
    window.addEventListener("pagehide", () => {
        running = false;
        music(false);
        clearInterval(timer);
        links.forEach(link => link.close());
    });
}
