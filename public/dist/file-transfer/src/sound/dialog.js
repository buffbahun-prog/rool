import { PeerTransfer } from "../core/peer-transfer.js";
import { PeerType } from "../types.js";
import { pairBySound } from "./pair.js";
const el = (name) => document.getElementById("nearby" + name);
const dialog = el("Dialog");
const progress = el("Progress");
const audible = el("Audible");
const action = el("Action");
const cancel = el("Cancel");
const status = el("Status");
const wifiError = "The devices couldn’t connect over Wi-Fi. Check local network access or try a different Wi-Fi network.";
export function openPairing(sender, files, bind, notify) {
    if (dialog.open)
        return;
    const device = el("Device");
    const name = el("Name");
    const state = el("State");
    const self = el("Self");
    const session = new AbortController();
    let attempt;
    let peer;
    let timer = 0, animation = 0;
    el("Role").textContent = sender ? "Sending · " + files.length + (files.length === 1 ? " file" : " files") : "Receiving files";
    el("Guide").textContent = "Start on either device. " + (sender ?
        "On the other one, open Receive files → Pair by sound." :
        "On the other one, select files and choose Pair by sound.");
    el("Tone").hidden = !sender;
    audible.checked = false;
    function clean() {
        clearTimeout(timer);
        clearInterval(animation);
        attempt?.abort();
        attempt = undefined;
        el("Code").textContent = "";
    }
    function setup(reason = "") {
        device.hidden = self.hidden = true;
        el("Setup").hidden = false;
        if (reason)
            dialog.scrollTop = 0;
        el("Code").hidden = el("Activity").hidden = true;
        el("Title").textContent = reason ? "Try pairing again" : "Pair by sound";
        status.textContent = reason;
        cancel.textContent = "Cancel";
        action.hidden = false;
        action.textContent = reason ? "Try again" : "Start pairing";
        action.onclick = start;
        if (dialog.open)
            action.focus();
    }
    function stop(reason = "") {
        clean();
        peer?.cancelLocalPairing();
        peer = undefined;
        if (reason)
            setup(reason);
        else {
            session.abort();
            dialog.close();
        }
    }
    function step(n, text, seconds) {
        clearInterval(animation);
        status.textContent = text;
        el("Activity").querySelectorAll("li").forEach((item, i) => {
            if (i === n)
                item.setAttribute("aria-current", "step");
            else
                item.removeAttribute("aria-current");
        });
        progress.removeAttribute("value");
        if (seconds) {
            const began = performance.now();
            progress.value = 0;
            animation = window.setInterval(() => progress.value = (performance.now() - began) / (1000 * seconds), 100);
        }
    }
    async function start() {
        if (attempt || !dialog.open)
            return;
        const current = attempt = new AbortController();
        const { signal } = current;
        let verifying = false, transferring = false;
        // A fast data channel can open before the last audio buffer ends.
        // Wait for microphone cleanup before showing either Pair button.
        let audioDone = false;
        let pendingCode;
        el("Setup").hidden = action.hidden = true;
        device.hidden = false;
        device.classList.remove("found");
        name.textContent = sender ? "Nearby receiver" : "Nearby sender";
        state.textContent = "Starting microphone…";
        el("Title").textContent = "Finding device";
        el("Activity").hidden = false;
        cancel.focus();
        function createPeer(pc) {
            const local = peer = new PeerTransfer(sender ? PeerType.Sender : PeerType.Reciever, files, undefined, undefined, pc);
            pc.addEventListener("connectionstatechange", () => {
                if (pc.connectionState === "failed")
                    stop(wifiError);
            }, { signal });
            local.on("error", err => {
                if (transferring)
                    notify(err.message);
                else if (!signal.aborted)
                    stop("Connection interrupted. Restart pairing on both devices.");
            });
            const showCode = (value) => {
                if (signal.aborted || verifying)
                    return;
                verifying = true;
                clearTimeout(timer);
                clearInterval(animation);
                el("Activity").hidden = true;
                el("Title").textContent = "Compare codes";
                state.textContent = "Connected over Wi-Fi";
                el("Code").textContent = value;
                el("Code").hidden = action.hidden = false;
                status.textContent = "If both codes match, tap Pair on each device.";
                action.textContent = "Pair";
                cancel.textContent = "Cancel";
                action.focus();
                action.onclick = () => {
                    if (signal.aborted || action.hidden)
                        return;
                    action.hidden = true;
                    cancel.focus();
                    el("Title").textContent = "Waiting to pair";
                    status.textContent = "Tap Pair on the other device if both codes match.";
                    timer = window.setTimeout(() => stop("Confirmation expired. Pair both devices again."), 120000);
                    bind(local);
                    local.onPrivaryPopoverConfirm(true);
                };
            };
            local.on("safetyCode", ({ value }) => {
                if (audioDone)
                    showCode(value);
                else
                    pendingCode = () => showCode(value);
            });
            local.on("fileInfo", () => {
                if (signal.aborted)
                    return;
                transferring = true;
                clean();
                session.abort();
                dialog.close();
            });
            return local;
        }
        try {
            await pairBySound(createPeer, sender, audible.checked, (n, text, seconds) => {
                if (signal.aborted || verifying)
                    return;
                if (!device.classList.contains("found")) {
                    if (n === 0)
                        state.textContent = sender ? "Searching for a receiver…" : "Listening for a sender…";
                    else if (!sender)
                        state.textContent = "Sender nearby";
                    else if (n === 1)
                        state.textContent = "Receiver ready";
                    else if (n === 2)
                        state.textContent = "Invitation sent";
                    if (n === 1)
                        el("Title").textContent = "Pairing nearby";
                }
                step(n, text, seconds);
            }, signal, (local, alias) => {
                if (signal.aborted || verifying)
                    return;
                if (local) {
                    self.hidden = false;
                    self.textContent = "Your pairing name · " + alias;
                    if (sender)
                        state.textContent = "Receiver ready";
                }
                else {
                    device.classList.add("found");
                    name.textContent = alias;
                    state.textContent = "Signal received";
                    el("Title").textContent = "Device found";
                }
            });
            audioDone = true;
            if (signal.aborted)
                return;
            if (pendingCode)
                return pendingCode();
            el("Title").textContent = "Device found";
            state.textContent = "Connecting over Wi-Fi…";
            step(3, "Keep both devices on this Wi-Fi until the transfer finishes.");
            timer = window.setTimeout(() => stop(wifiError), 30000);
        }
        catch (error) {
            if (signal.aborted)
                return;
            stop(error instanceof DOMException ?
                (error.name === "NotAllowedError" ? "Allow microphone access in site settings, then retry." :
                    "Check your microphone and local network access, then retry.") :
                error instanceof Error ? error.message : "Couldn’t pair. Try again on both devices.");
        }
    }
    cancel.onclick = () => stop();
    dialog.oncancel = event => { event.preventDefault(); stop(); };
    document.addEventListener("visibilitychange", () => {
        if (document.hidden && attempt)
            stop("Pairing stopped. Keep both devices open and try again.");
    }, { signal: session.signal });
    window.addEventListener("pagehide", () => stop(), { signal: session.signal });
    setup();
    dialog.showModal();
    action.focus();
}
