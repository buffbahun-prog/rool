import { openChat, clearChat, bubble, showTyping } from "./chat.js";
import { SenderWS } from "../ws/sender-ws.js";
import { RecieverWS } from "../ws/reciever-ws.js";
import { PeerTransfer } from "./core/peer-transfer.js";
import { ClipboardLink, clipLimit } from "./core/clipboard-link.js";
import { PeerType } from "./types.js";
document.title = "Chat & clipboard · Rool";
const el = (id) => document.getElementById(id);
const button = (id) => el(id);
const draft = el("clipDraft");
const status = el("clipStatus");
const number = el("clipNumber");
const confirm = button("clipConfirm");
const end = button("clipEnd");
const sent = el("clipSent");
const send = button("clipSend");
const paste = button("clipPaste");
let peer;
let socket;
let online = false, busy = false, ended = false;
let timer = 0, revision = 0;
const invite = el("chatInvite");
const codeField = el("clipCode");
const param = new URL(location.href).searchParams.get("roomCode");
if (param && /^[a-z0-9]{5}$/i.test(param)) {
    codeField.value = param.toUpperCase();
    el("startChat").hidden = true;
    button("clipJoin").focus();
}
function offerInvite(room) {
    const url = location.origin + "/?clipboard&roomCode=" + encodeURIComponent(room);
    const note = el("inviteNotice");
    const manual = el("manualInvite");
    invite.hidden = false;
    el("copyChatCode").onclick = async () => {
        try {
            await navigator.clipboard.writeText(room);
            note.textContent = "Chat code copied.";
        }
        catch {
            manual.value = room;
            manual.hidden = false;
            manual.select();
            note.textContent = "Copy the selected code.";
        }
    };
    el("copyInvite").onclick = async () => {
        try {
            await navigator.clipboard.writeText(url);
            note.textContent = "Chat link copied.";
        }
        catch {
            manual.value = url;
            manual.hidden = false;
            manual.select();
            note.textContent = "Copy the selected link.";
        }
    };
    el("shareInvite").hidden = !navigator.share;
    el("shareInvite").onclick = async () => {
        try {
            await navigator.share({ title: "Join my Rool chat", url });
        }
        catch (error) {
            if (!(error instanceof DOMException && error.name === "AbortError"))
                note.textContent = "Sharing unavailable. Use Copy link.";
        }
    };
}
const link = new ClipboardLink((text, id) => {
    showTyping(false);
    bubble(text, id, false);
}, showTyping);
let typingSince = 0, idle = 0;
function stopTyping() {
    clearTimeout(idle);
    if (typingSince)
        link.indicate(false);
    typingSince = 0;
}
function typing() {
    if (!online || !draft.value)
        return stopTyping();
    const now = Date.now();
    if (now - typingSince >= 1200) {
        link.indicate(true);
        typingSince = now;
    }
    clearTimeout(idle);
    idle = window.setTimeout(stopTyping, 1700);
}
function update() {
    draft.style.height = "auto";
    draft.style.height = Math.max(44, draft.scrollHeight) + "px";
    const large = new TextEncoder().encode(draft.value).length > clipLimit;
    send.disabled = !online || busy || !draft.value.trim() || large;
    sent.textContent = large ? "This message is too long. Split it into smaller messages (48 KB each)." : "";
}
function clear() {
    revision++;
    stopTyping();
    draft.value = "";
    clearChat();
    update();
}
function warnBeforeLeaving(event) {
    event.preventDefault();
    event.returnValue = true;
}
function finish(message) {
    if (ended)
        return;
    ended = true;
    online = false;
    clearTimeout(timer);
    window.removeEventListener("beforeunload", warnBeforeLeaving);
    socket?.close();
    peer?.endClipboard();
    clear();
    showTyping(false);
    document.body.classList.remove("inChat", "inSession");
    el("chatStep").textContent = "Chat ended";
    invite.hidden = true;
    number.textContent = "";
    number.hidden = confirm.hidden = el("clipBoard").hidden = true;
    status.textContent = message;
    end.textContent = "Back to chat";
    end.onclick = () => location.replace("/?clipboard");
}
function fail() { finish("Could not connect. Check the code and open Chat on both devices."); }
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
    document.body.classList.add("inSession");
    el("clipSetup").hidden = true;
    el("chatStep").hidden = false;
    el("chatStep").textContent = host ? "Invite someone" : "Join chat";
    window.scrollTo(0, 0);
    end.hidden = false;
    wait(host ? "Starting chat…" : "Joining chat…");
    const rtc = peer = new PeerTransfer(host ? PeerType.Sender : PeerType.Reciever, [], undefined, link);
    rtc.on("error", error => finish(error.message));
    rtc.on("safetyCode", ({ value }) => {
        if (ended || link.paired)
            return;
        el("chatStep").textContent = "Check both screens";
        number.setAttribute("aria-label", "Safety number");
        wait("Compare the safety numbers. If they differ, cancel.", 180);
        number.textContent = value;
        number.hidden = confirm.hidden = false;
        confirm.focus();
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
        window.addEventListener("beforeunload", warnBeforeLeaving);
        openChat(host);
        status.textContent = "Connected · Either device can send.";
        update();
    });
    rtc.on("recovery", ({ status: message }) => {
        online = !message;
        el("chatState").textContent = message ? "Reconnecting…" : "Connected";
        el("chatState").classList.toggle("waiting", !!message);
        if (message) {
            stopTyping();
            showTyping(false);
        }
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
        ws.on("cancelled", () => finish("The other device canceled pairing. Start a new chat to try again."));
        ws.on("answer", p => {
            number.hidden = invite.hidden = true;
            wait("Connecting… Keep both screens open for up to 45 seconds.");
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
        wait("Open the link on the other device or enter this code in Chat.", 300);
        offerInvite(room);
        number.setAttribute("aria-label", "Chat code");
        number.textContent = room;
        number.hidden = false;
    }
    else {
        const code = el("clipCode").value.toUpperCase();
        rtc.setRoom(code);
        const ws = socket = new RecieverWS();
        ws.on("error", fail);
        ws.on("cancelled", () => finish("The other device canceled pairing. Start a new chat to try again."));
        ws.on("offer", p => {
            wait("Connecting… Keep both screens open for up to 45 seconds.");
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
draft.oninput = () => { revision++; update(); typing(); };
draft.onblur = stopTyping;
draft.onkeydown = event => {
    if (event.key !== "Enter" || event.shiftKey || event.isComposing || event.keyCode === 229)
        return;
    event.preventDefault();
    if (!send.disabled)
        send.click();
};
send.onmousedown = event => event.preventDefault();
paste.onclick = async () => {
    const version = revision;
    try {
        const text = await navigator.clipboard.readText();
        if (version !== revision || ended)
            return;
        draft.setRangeText(text, draft.selectionStart, draft.selectionEnd, "end");
        draft.focus();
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
    const text = draft.value;
    stopTyping();
    revision++;
    busy = true;
    draft.value = "";
    update();
    let delivery;
    try {
        await link.send(text, id => { delivery = bubble(text, id, true); });
        if (delivery)
            delivery.textContent = "Delivered";
    }
    catch {
        if (delivery)
            delivery.textContent = "Unconfirmed";
    }
    finally {
        busy = false;
        update();
    }
};
el("clipClear").onclick = () => {
    if (window.confirm("Clear this chat and draft on this device?"))
        clear();
};
el("chatLeave").onclick = () => {
    if (window.confirm("Leave and clear this chat on both connected devices?"))
        finish("Session ended.");
};
end.onclick = () => {
    socket?.cancelInvite();
    location.replace("/?clipboard");
};
window.addEventListener("pagehide", () => finish("Session ended."));
document.addEventListener("visibilitychange", () => { if (document.hidden)
    stopTyping(); if (!ended)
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
