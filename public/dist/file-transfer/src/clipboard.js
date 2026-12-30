import { SenderWS } from "../ws/sender-ws.js";
import { RecieverWS } from "../ws/reciever-ws.js";
import { PeerTransfer } from "./core/peer-transfer.js";
import { ClipboardLink, clipLimit } from "./core/clipboard-link.js";
import { PeerType } from "./types.js";
document.title = "Shared clipboard · Rool";
const el = (id) => document.getElementById(id);
const button = (id) => el(id);
const draft = el("clipDraft");
const received = el("clipReceived");
const status = el("clipStatus");
const number = el("clipNumber");
const confirm = button("clipConfirm");
const end = button("clipEnd");
const sent = el("clipSent");
const notice = el("clipNotice");
const send = button("clipSend");
const copy = button("clipCopy");
const paste = button("clipPaste");
let peer;
let socket;
let online = false, busy = false, ended = false;
let timer = 0, revision = 0;
const link = new ClipboardLink(text => {
    received.value = text;
    copy.disabled = false;
    notice.textContent = "New text received.";
});
function update() {
    const large = new TextEncoder().encode(draft.value).length > clipLimit;
    send.disabled = !online || busy || !draft.value || large;
    if (!busy)
        sent.textContent = large ? "Shorten the text to 48 KiB or less." : "";
}
function clear() {
    revision++;
    draft.value = received.value = notice.textContent = "";
    copy.disabled = true;
    update();
}
function finish(message) {
    if (ended)
        return;
    ended = true;
    online = false;
    clearTimeout(timer);
    socket?.close();
    peer?.endClipboard();
    clear();
    number.textContent = "";
    number.hidden = confirm.hidden = el("clipBoard").hidden = true;
    status.textContent = message;
    end.textContent = "Pair again";
    end.onclick = () => location.reload();
}
function fail() { finish("Could not connect. Check the room code and open Shared clipboard on both devices."); }
function wait(message, seconds = 45) {
    if (ended)
        return;
    status.textContent = message;
    clearTimeout(timer);
    timer = window.setTimeout(() => finish("Connection timed out. Open both devices and pair again."), seconds * 1000);
}
async function pair(host) {
    if (peer || ended)
        return;
    el("clipSetup").hidden = true;
    end.hidden = false;
    wait(host ? "Creating clipboard room…" : "Joining clipboard room…");
    const rtc = peer = new PeerTransfer(host ? PeerType.Sender : PeerType.Reciever, [], undefined, link);
    rtc.on("error", error => finish(error.message));
    rtc.on("safetyCode", ({ value }) => {
        if (ended || link.paired)
            return;
        wait("Compare the safety codes on both devices. End the session if they differ.", 180);
        number.textContent = value;
        number.hidden = confirm.hidden = false;
        confirm.onclick = () => {
            number.hidden = confirm.hidden = true;
            wait("Waiting for the other device to confirm…", 180);
            rtc.onPrivaryPopoverConfirm(true);
        };
    });
    rtc.on("clipboardReady", () => {
        clearTimeout(timer);
        socket?.close();
        online = true;
        number.hidden = confirm.hidden = true;
        el("clipBoard").hidden = false;
        status.textContent = "Connected · Either device can send.";
        update();
    });
    rtc.on("recovery", ({ status: message }) => {
        online = !message;
        if (message)
            wait(message, 120);
        else {
            clearTimeout(timer);
            status.textContent = "Reconnected · Either device can send.";
        }
        update();
    });
    if (host) {
        const ws = socket = new SenderWS();
        ws.on("error", fail);
        ws.on("answer", p => {
            number.hidden = true;
            wait("Opening peer connection…");
            void rtc.setAnswer(p.value).catch(fail);
        });
        ws.on("recieverCandidates", p => void rtc.addRemoteCandidate(p.value).catch(fail));
        rtc.on("offer", p => ws.sendOffer(p.value));
        rtc.on("senderCandidates", p => ws.sendSenderCandidates(p.value));
        let room = "";
        ws.on("roomCreate", ({ code }) => { room = code; rtc.setRoom(code); });
        await ws.init();
        if (ended)
            return ws.close();
        await rtc.initWRTC();
        if (ended)
            return;
        wait("Enter this room code in Shared clipboard on the other device.", 300);
        number.textContent = room;
        number.hidden = false;
    }
    else {
        const code = el("clipCode").value.toUpperCase();
        rtc.setRoom(code);
        const ws = socket = new RecieverWS();
        ws.on("error", fail);
        ws.on("offer", p => {
            wait("Opening peer connection…");
            void rtc.setOffer(p.value).catch(fail);
        });
        ws.on("senderCandidates", p => void rtc.addRemoteCandidate(p.value).catch(fail));
        rtc.on("answer", p => ws.sendAnswer(p.value));
        rtc.on("recieverCandidates", p => ws.sendRecieverCandidates(p.value));
        await rtc.initWRTC();
        if (ended)
            return;
        await ws.init(code);
        if (ended)
            ws.close();
    }
}
el("clipHost").onclick = () => void pair(true).catch(fail);
el("clipForm").onsubmit = e => { e.preventDefault(); void pair(false).catch(fail); };
draft.oninput = () => { revision++; update(); };
paste.onclick = async () => {
    const version = revision;
    try {
        const text = await navigator.clipboard.readText();
        if (version !== revision || ended)
            return;
        draft.value = text;
        revision++;
        update();
    }
    catch {
        sent.textContent = "Paste directly into the text box using your device’s Paste command.";
        draft.focus();
    }
};
send.onclick = async () => {
    if (send.disabled)
        return;
    const version = revision;
    busy = true;
    update();
    sent.textContent = "Sending…";
    let message = "Delivered to the other device.";
    try {
        await link.send(draft.value);
        if (revision === version)
            draft.value = "";
    }
    catch (error) {
        message = error instanceof Error ? error.message : "Delivery unconfirmed.";
    }
    finally {
        busy = false;
        update();
        if (revision === version && !ended)
            sent.textContent = message;
    }
};
copy.onclick = async () => {
    const text = received.value;
    try {
        await navigator.clipboard.writeText(text);
        if (received.value === text)
            notice.textContent = "Copied to your clipboard.";
    }
    catch {
        if (received.value !== text)
            return;
        received.focus();
        received.select();
        notice.textContent = "Text selected. Use your device’s Copy command.";
    }
};
el("clipClear").onclick = clear;
end.onclick = () => finish("Session ended.");
el("clipBack").onclick = () => finish("Session ended.");
window.addEventListener("pagehide", () => finish("Session ended."));
document.addEventListener("visibilitychange", () => { if (!ended)
    peer?.setBackground(document.hidden); });
el("offline").textContent = "Pairing and reconnecting require internet access.";
function connectivity() {
    button("clipHost").disabled = button("clipJoin").disabled = !navigator.onLine;
    if (!ended && navigator.onLine)
        peer?.reconnect();
}
window.addEventListener("online", connectivity);
window.addEventListener("offline", connectivity);
connectivity();
