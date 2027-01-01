// PadLink is unordered and can drop packets. Repeat a cue briefly with the
// same ID, without turning every periodic scoreboard update into a sound.
export class PadCues {
    constructor() {
        this.id = 0;
        this.until = 0;
    }
    record(cue, now) {
        this.id++;
        this.cue = cue;
        this.until = now + (cue === "loss" ? 1250 : 120);
    }
    clear() {
        this.cue = undefined;
    }
    packet(player, status, now, state = []) {
        return JSON.stringify([player, status, this.id, now < this.until ? this.cue : null, ...state]);
    }
}
export function cueReceiver(play) {
    let last = 0;
    return (id, cue) => {
        if (typeof id !== "number" || !Number.isSafeInteger(id) || id <= last)
            return;
        last = id;
        if (cue === "hit" || cue === "loss")
            play(cue);
    };
}
export function soundtrack(button, orbit) {
    const music = new Audio(orbit ? "/assets/orbit-eclipse.mp3" : "/assets/rally.mp3");
    music.loop = true;
    music.volume = 0.32;
    let active = false;
    let enabled = true;
    try {
        enabled = localStorage.getItem("rool.game.music") !== "off";
    }
    catch { /* Storage is optional. */ }
    function update() {
        button.setAttribute("aria-pressed", String(enabled));
        button.textContent = enabled ? "Music on" : "Music off";
        if (!active || !enabled) {
            music.pause();
            return;
        }
        void music.play().catch(() => {
            if (!active || !enabled || !music.paused)
                return;
            enabled = false;
            update();
        });
    }
    update();
    button.onclick = () => {
        enabled = !enabled;
        try {
            localStorage.setItem("rool.game.music", enabled ? "on" : "off");
        }
        catch { /* Session only. */ }
        update();
    };
    return (playing) => {
        if (active === playing)
            return;
        active = playing;
        update();
    };
}
export function controllerFeedback() {
    const sound = document.getElementById("padSound");
    const vibration = document.getElementById("padVibration");
    vibration.parentElement.hidden = typeof navigator.vibrate !== "function";
    sound.parentElement.hidden = typeof AudioContext === "undefined";
    let context;
    // Start audio inside the player's tilt/touch gesture, before permission awaits.
    function unlock() {
        if (!sound.checked || typeof AudioContext === "undefined")
            return;
        try {
            context ?? (context = new AudioContext({ latencyHint: "interactive" }));
            if (context.state !== "running")
                void context.resume().catch(() => { });
        }
        catch {
            sound.checked = false;
        }
    }
    sound.onchange = unlock;
    vibration.onchange = () => { if (!vibration.checked)
        navigator.vibrate?.(0); };
    const receive = cueReceiver(cue => {
        if (document.hidden)
            return;
        const hit = cue === "hit";
        if (vibration.checked)
            navigator.vibrate?.(hit ? 25 : [110, 65, 180]);
        if (!sound.checked || context?.state !== "running")
            return;
        const tone = context.createOscillator();
        const gain = context.createGain();
        const now = context.currentTime;
        const end = now + (hit ? 0.11 : 0.52);
        tone.type = hit ? "sine" : "triangle";
        tone.frequency.setValueAtTime(hit ? 670 : 440, now);
        tone.frequency.exponentialRampToValueAtTime(hit ? 1020 : 125, hit ? now + 0.035 : end);
        gain.gain.setValueAtTime(0, now);
        gain.gain.linearRampToValueAtTime(0.24, now + 0.004);
        gain.gain.exponentialRampToValueAtTime(0.0001, end);
        tone.connect(gain).connect(context.destination);
        tone.start(now);
        tone.stop(end);
    });
    return { unlock, receive, close() {
            sound.onchange = vibration.onchange = null;
            void context?.close().catch(() => { });
            context = undefined;
            navigator.vibrate?.(0);
        } };
}
