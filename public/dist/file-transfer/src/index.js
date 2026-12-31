import { selectedRoute } from "./core/selected-route.js";
import { disableRoomStun, isRoomTest, markRoomTest } from "./core/room-test.js";
import { buildId } from "./pwa.js";
import { monitorPath } from "./core/path-check.js";
import { formatFileSize, formatTimeLeft, getFileCategory } from "./utils/convert.js";
import { PeerType, ViewPage } from "./types.js";
import { SenderWS } from "../ws/sender-ws.js";
import { RecieverWS } from "../ws/reciever-ws.js";
import { PeerTransfer } from "./core/peer-transfer.js";
const pauseToggleBtn = document.getElementById("pauseToggle");
const peerPauseBar = document.getElementById("peerPauseBar");
const peerPauseTextElm = document.getElementById("peerPauseText");
function applyRemotePause(isPause, by) {
    peerPauseBar.classList.toggle("show-peer-pause", isPause);
    peerPauseTextElm.textContent = by === "reciever" ? "Paused by Receiver" : "Paused by Sender";
}
let peerType = null;
let viewPage = ViewPage.TransferLanding;
const roomJoinView = document.getElementById("qrExchangeCard");
const downloadBtn = document.getElementById("downloadBtn");
function updatePageUI() {
    transferLandingView.classList.toggle("hidden", viewPage !== ViewPage.TransferLanding);
    localCardFileUploadView.classList.toggle("hidden", viewPage !== ViewPage.FilesUpload);
    roomJoinView.classList.toggle("hidden", viewPage !== ViewPage.JoinRoom && viewPage !== ViewPage.CreateRoom);
    createRoomView.classList.toggle("hidden", viewPage !== ViewPage.CreateRoom);
    joinRoomView.classList.toggle("hidden", viewPage !== ViewPage.JoinRoom);
    fileTransferView.classList.toggle("hidden", viewPage !== ViewPage.FilesTransfer);
    document.body.classList.toggle("inSession", viewPage === ViewPage.CreateRoom || viewPage === ViewPage.FilesTransfer);
    window.scrollTo(0, 0);
    const title = document.querySelector("section:not(.hidden) > h2, #transferLanding:not(.hidden) h1, #qrExchangeCard:not(.hidden) > div:not(.hidden) h2");
    if (title) {
        title.tabIndex = -1;
        title.focus({ preventScroll: true });
    }
}
const transferLandingView = document.getElementById("transferLanding");
const localCardFileUploadView = document.getElementById("localCardFileUpload");
const sendFileLocalBtn = document.getElementById("sendFileLocal");
const recieveFileLocalBtn = document.getElementById("recieveFileLocal");
const localFileUploadBackBtn = document.getElementById("localFileUploadBackBtn");
recieveFileLocalBtn.addEventListener('click', () => {
    peerType = PeerType.Reciever;
    viewPage = ViewPage.JoinRoom;
    updatePageUI();
    if (navigator.onLine)
        code.focus();
    else
        document.getElementById("soundReceive").focus();
});
sendFileLocalBtn.addEventListener("click", () => {
    peerType = PeerType.Sender;
    viewPage = ViewPage.FilesUpload;
    updatePageUI();
    if (!fileHandles.length)
        picker.click();
});
localFileUploadBackBtn.addEventListener("click", () => {
    peerType = null;
    viewPage = ViewPage.TransferLanding;
    updatePageUI();
});
const localFileUploadBtn = document.getElementById("localFileDrpzn");
const fileHandles = [];
const picker = document.getElementById("localFileInput");
const fileList = document.getElementById("localFileList");
localFileUploadBtn.addEventListener("click", () => picker.click());
picker.addEventListener("change", () => {
    if (picker.files)
        addFiles(picker.files);
    picker.value = "";
});
picker.addEventListener("cancel", () => {
    if (!fileHandles.length)
        localFileUploadBackBtn.click();
});
for (const target of [sendFileLocalBtn, localFileUploadBtn]) {
    target.addEventListener("dragover", event => {
        event.preventDefault();
        target.classList.add("dragging");
    });
    target.addEventListener("dragleave", () => target.classList.remove("dragging"));
    target.addEventListener("drop", event => {
        event.preventDefault();
        target.classList.remove("dragging");
        if (!event.dataTransfer?.files.length)
            return;
        peerType = PeerType.Sender;
        viewPage = ViewPage.FilesUpload;
        updatePageUI();
        addFiles(event.dataTransfer.files);
    });
}
function addFiles(files) {
    if (files.length + fileHandles.length > 256) {
        popoverUI("error", "Choose up to 256 files per transfer.");
        return;
    }
    const encoder = new TextEncoder();
    if (Array.from(files).some(file => encoder.encode(file.name).length > 255)) {
        popoverUI("error", "Shorten file names to 255 UTF-8 bytes or fewer before sharing.");
        return;
    }
    fileHandles.push(...Array.from(files));
    updateLocalFileView();
}
function updateLocalFileView() {
    const total = fileHandles.reduce((sum, file) => sum + file.size, 0);
    document.getElementById("totalVolSummary").textContent = formatFileSize(total, 2);
    document.getElementById("totalFilesSummary").textContent = String(fileHandles.length);
    localCardFileUploadView.classList.toggle("has-file", fileHandles.length > 0);
    localFileUploadBtn.querySelector("strong").textContent = fileHandles.length ? "Add more files" : "Choose files";
    fileList.replaceChildren();
    for (const [index, file] of fileHandles.entries()) {
        const row = document.createElement("li");
        const name = document.createElement("strong");
        name.textContent = file.name;
        const size = document.createElement("span");
        size.textContent = formatFileSize(file.size, 2);
        const remove = document.createElement("button");
        remove.textContent = "×";
        remove.setAttribute("aria-label", "Remove " + file.name);
        remove.onclick = () => {
            fileHandles.splice(index, 1);
            updateLocalFileView();
        };
        row.appendChild(name);
        row.appendChild(size);
        row.appendChild(remove);
        fileList.appendChild(row);
    }
}
const localFileUploadNextBtn = document.getElementById("localFileUploadNextBtn");
const testStatus = document.getElementById("testStatus");
let testingRoom = false;
function enableRoomTest(peer) {
    testStatus.hidden = false;
    testingRoom = disableRoomStun(peer.pairingConnection);
    testStatus.textContent = testingRoom ? "Connection test · STUN server off" :
        "Test unavailable. Update Rool on both devices and try again.";
    return testingRoom;
}
localFileUploadNextBtn.addEventListener("click", () => startRoom(false));
document.getElementById("testRoom").onclick = () => startRoom(true);
function startRoom(test) {
    if (!fileHandles.length || !navigator.onLine || senderWS)
        return;
    viewPage = ViewPage.CreateRoom;
    qrExchangeBackBtn.textContent = "Cancel";
    updatePageUI();
    void createRoom(test).catch(() => {
        infoBarText.textContent = "Could not connect. Cancel and try again.";
    });
}
const qrExchangeBackBtn = document.getElementById("qrExchangeBackBtn");
const createRoomView = document.getElementById("showQrCard");
const joinRoomView = document.getElementById("scanQrCard");
qrExchangeBackBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    if (senderWS || recieverWS) {
        location.replace("/");
        return;
    }
    history.replaceState(null, "", "/");
    if (peerType === PeerType.Sender)
        viewPage = ViewPage.FilesUpload;
    else {
        peerType = null;
        viewPage = ViewPage.TransferLanding;
    }
    updatePageUI();
});
const fileTransferView = document.getElementById("localCardFileTransfer");
const transferCancleBtn = document.getElementById("transferCancleBtn");
function endSession() {
    if (soundAttempt && viewPage !== ViewPage.FilesTransfer)
        return stopSound();
    if (viewPage === ViewPage.FilesTransfer && peerType === PeerType.Sender && senderWRTC?.finished) {
        location.replace("/");
        return;
    }
    const warning = peerType === PeerType.Reciever && viewPage === ViewPage.FilesTransfer
        ? "Leave this transfer? Save any files you want to keep before leaving."
        : "End this session? Unfinished transfers will stop.";
    if (confirm(warning))
        location.replace("/");
}
transferCancleBtn.addEventListener("click", endSession);
document.getElementById("endSession").addEventListener("click", endSession);
const code = document.getElementById("code");
const pinHelp = document.getElementById("pinHelp");
const roomJoinBtn = document.getElementById("roomJoinBtn");
code.addEventListener("input", () => {
    pinHelp.textContent = "";
    code.removeAttribute("aria-invalid");
});
code.addEventListener("keydown", event => {
    if (event.key === "Enter")
        roomJoinBtn.click();
});
const roomCode = new URL(location.href).searchParams.get("roomCode");
if (new URLSearchParams(location.search).has("receive")) {
    recieveFileLocalBtn.click();
}
else if (roomCode && /^[a-z0-9]{5}$/i.test(roomCode)) {
    peerType = PeerType.Reciever;
    viewPage = ViewPage.JoinRoom;
    updatePageUI();
    code.value = roomCode.toUpperCase();
    if (roomJoinBtn.disabled)
        code.focus();
    else
        roomJoinBtn.focus();
}
const createdRoomCodeText = document.getElementById("createdRoomCodeText");
const infoBar = document.getElementById("infoBar");
const infoBarText = document.getElementById("infoBarText");
const infoBarR = document.getElementById("infoBarR");
const infoBarTextR = document.getElementById("infoBarTextR");
let senderWS = null;
let recieverWS = null;
let senderWRTC = null;
let recieverWRTC = null;
function trackSession(peer, room) {
    peer.setRoom(room);
    const panel = document.getElementById("transferRoute");
    const output = document.getElementById("routeSnapshot");
    const copy = document.getElementById("copyRoute");
    const role = peerType === PeerType.Sender ? "sender" : "receiver";
    let first = "";
    let last = "";
    let sequence = 0;
    // Take a snapshot at pairing so even a short transfer has a report.
    // Read the current connection again on demand and after recovery.
    async function snapshot() {
        const pc = peer.pairingConnection;
        const request = ++sequence;
        try {
            const selected = selectedRoute(await pc.getStats());
            if (request !== sequence || pc !== peer.pairingConnection)
                return;
            if (selected) {
                const servers = pc.getConfiguration().iceServers ?? [];
                const stun = servers.some(server => [server.urls].flat().some(url => /^stuns?:/i.test(url)));
                const path = "STUN server configured · " + (stun ? "yes" : "no") + "\n" + selected.route;
                first || (first = path);
                last = "Rool " + buildId + " · " + role + "\n" + path + "\nRound trip · " + selected.latency;
                if (first !== path)
                    last += "\n\nFirst observed route\n" + first;
                output.textContent = last;
                copy.disabled = false;
                return;
            }
        }
        catch { /* Stats can disappear when a transfer ends. */ }
        if (request !== sequence || pc !== peer.pairingConnection)
            return;
        output.textContent = last ? "Last available snapshot\n" + last : "No selected route reported. Try refreshing.";
    }
    peer.on("safetyCode", () => {
        panel.hidden = false;
        void snapshot();
    });
    panel.ontoggle = () => { if (panel.open)
        void snapshot(); };
    document.getElementById("refreshRoute").onclick = () => void snapshot();
    copy.onclick = () => void copyToClipBoard(output.textContent);
    const status = document.getElementById("recoveryStatus");
    peer.on("recovery", event => {
        status.textContent = event.status;
        if (!event.status)
            void snapshot();
    });
    const visibility = () => peer.setBackground(document.hidden);
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("pagehide", () => peer.setBackground(true));
    window.addEventListener("pageshow", visibility);
    window.addEventListener("online", () => peer.reconnect());
    visibility();
}
const transferTitle = document.getElementById("transferTitle");
const transferHint = document.getElementById("transferHint");
function showTransfer(count) {
    if (soundDialog.open)
        soundDialog.close();
    clearInterval(progressTimer);
    const sending = peerType === PeerType.Sender;
    transferTitle.textContent = sending ? "Sending files" : "Receiving files";
    transferHint.textContent = "Keep both devices awake until the transfer finishes.";
    pauseToggleBtn.hidden = count < 2;
    downloadBtn.hidden = sending || count < 2;
    downloadBtn.disabled = true;
    viewPage = ViewPage.FilesTransfer;
    updatePageUI();
}
function finishFile(row) {
    row.pauseBtnElm.hidden = true;
    row.progressPercentageElm.textContent = "100%";
    row.progressSpeedElm.parentElement.hidden = true;
    if (!fileTransferView.querySelector(".pauseBtn:not([hidden])")) {
        pauseToggleBtn.hidden = true;
        const sent = peerType === PeerType.Sender;
        transferTitle.textContent = sent ? "Files sent" : "Transfer finished";
        transferHint.textContent = sent ? "Save the files on the receiving device." : "Save your files before leaving.";
        transferCancleBtn.textContent = "Done";
    }
}
pauseToggleBtn.addEventListener("click", () => {
    if (senderWRTC)
        senderWRTC.onTransferPause();
    if (recieverWRTC)
        recieverWRTC.onTransferPause();
});
function watchRoom(peer, status) {
    const pc = peer.pairingConnection;
    const report = document.getElementById("roomReport");
    const stats = document.getElementById("roomStats");
    report.hidden = false;
    status.textContent = "Connecting devices…";
    function render(summary) {
        stats.textContent = `Build ${buildId} · ICE ${pc.iceConnectionState} · WebRTC ${pc.connectionState} · Rejected routes ${peer.rejectedCandidates} · ${summary}`;
    }
    const monitor = monitorPath(pc, render);
    render(monitor.summary());
    let finished = false;
    const timer = window.setTimeout(() => finish(monitor.failure()), 30000);
    function finish(reason = "") {
        if (finished)
            return;
        finished = true;
        monitor.stop();
        clearTimeout(timer);
        pc.removeEventListener("connectionstatechange", changed);
        peer.off("safetyCode", verified);
        if (reason) {
            if (testingRoom) {
                testStatus.textContent = "Connection test · Couldn’t connect without a STUN server";
                report.setAttribute("open", "");
            }
            render(monitor.summary());
            status.textContent = reason;
        }
        else
            report.hidden = true;
    }
    const verified = () => finish();
    function changed() {
        if (pc.connectionState === "failed" || pc.connectionState === "closed")
            finish(monitor.failure());
        else if (pc.connectionState === "connected")
            status.textContent = "Connected. Preparing safety codes…";
    }
    peer.on("safetyCode", verified);
    pc.addEventListener("connectionstatechange", changed);
    return () => finish("Couldn’t read the connection details. Open the latest Rool on both devices and create a new code.");
}
async function createRoom(test) {
    if (infoBarText)
        infoBarText.textContent = "Creating link…";
    if (infoBar)
        infoBar.classList.add("show-info");
    senderWS = new SenderWS();
    senderWS.on("error", () => {
        const status = infoBarText;
        if (status)
            status.textContent = "Room unavailable. Check your connection and cancel to try again.";
    });
    senderWRTC = new PeerTransfer(PeerType.Sender, fileHandles);
    if (test && !enableRoomTest(senderWRTC))
        return;
    senderWRTC.on("error", (error) => popoverUI("error", error.message));
    senderWS.on("roomCreate", (payload) => {
        const code = payload.code;
        if (!code) {
            if (infoBarText)
                infoBarText.textContent = "Could not create the room. Cancel to try again.";
            return;
        }
        if (createdRoomCodeText)
            createdRoomCodeText.textContent = code;
        if (senderWRTC)
            trackSession(senderWRTC, code);
    });
    senderWS.on("roomJoining", () => {
        if (infoBarText)
            infoBarText.textContent = "Creating link…";
    });
    senderWS.on("roomJoin", async () => {
        if (infoBarText)
            infoBarText.textContent = "Waiting for the receiver…";
    });
    senderWS.on("answer", (payload) => {
        if (!senderWRTC)
            return;
        if (testingRoom) {
            if (!isRoomTest(payload.value)) {
                testStatus.textContent = "Test inconclusive. Update the receiver and create a new code.";
                infoBarText.textContent = "The receiver didn’t confirm the test setting.";
                return;
            }
            testStatus.textContent = "Connection test · STUN servers off on both devices";
        }
        const reject = watchRoom(senderWRTC, infoBarText);
        void senderWRTC.setAnswer(payload.value).catch(reject);
    });
    senderWS.on("recieverCandidates", (payload) => {
        senderWRTC?.addRemoteCandidate(payload.value);
    });
    senderWRTC.on("offer", (payload) => {
        const offerJson = payload.value;
        if (!senderWS || !offerJson)
            return;
        senderWS.sendOffer(testingRoom ? markRoomTest(offerJson) : offerJson);
    });
    senderWRTC.on("senderCandidates", (payload) => {
        const candidateJson = payload.value;
        if (!senderWS || !candidateJson)
            return;
        senderWS.sendSenderCandidates(candidateJson);
    });
    senderWRTC.on("safetyCode", ({ value }) => privacyPopover(value));
    bindSender(senderWRTC);
    await senderWS.init();
    if (!createdRoomCodeText?.textContent)
        return;
    await senderWRTC.initWRTC();
    const createRoomCodeCont = document.getElementById("createRoomCodeCont");
    createRoomCodeCont?.classList.remove("hidden");
}
function bindSender(peer) {
    let fileProgressElms = [];
    let fileProgressAnims = [];
    peer.on("fileInfo", (payload) => {
        senderWS?.close();
        const filesInfoList = payload.files;
        fileProgressElms = filesInfoList.map((fil) => {
            return {
                fileId: fil.fileId,
                elms: createFileCard(fil),
            };
        });
        fileProgressAnims = fileProgressElms.map((fpe) => {
            return {
                fileId: fpe.fileId,
                animId: null,
                currentAngle: 0,
                lastEventTime: null,
                arcPath: fpe.elms?.pathElm ?? null,
                cx: 100,
                cy: 100,
                r: 80,
            };
        });
        fileProgressElms.forEach((fpe) => {
            if (!fpe.elms)
                throw new Error("File card not initialized properly");
            fpe.elms.uploadStatusElm.textContent = "Sending";
            fpe.elms.pauseBtnElm.addEventListener("click", () => {
                senderWRTC?.onFilePause(fpe.fileId);
            });
            fpe.elms.dwnldBtnElm.remove();
            fpe.elms.selectButtonElm.remove();
        });
        showTransfer(filesInfoList.length);
    });
    peer.on("progress", (payload) => {
        const { fileId, progressRatio, timeLeft, speed, of, reset } = payload;
        const filePrgAnim = fileProgressAnims.find(fpa => fpa.fileId === fileId);
        const filePrgElm = fileProgressElms.find(fpe => fpe.fileId === fileId);
        if (!filePrgAnim || !filePrgElm)
            throw new Error("No file with fileId: " + fileId + " found");
        if (!filePrgElm.elms)
            throw new Error("no progress percentage element found for fileId: " + fileId);
        filePrgElm.elms.progressSpeedElm.textContent = `${formatFileSize(speed, 0)}/s`;
        filePrgElm.elms.progressTimeElm.textContent = formatTimeLeft(timeLeft);
        const progressPercentage = (progressRatio * 100).toFixed(1);
        filePrgElm.elms.progressPercentageElm.textContent = progressPercentage + "%";
        const targetRadian = progressRatio * (2 * Math.PI);
        smoothProgressTo(targetRadian, filePrgAnim, reset);
    });
    peer.on("transferPause", (payload) => {
        const { by, paused } = payload;
        if (by === "remote")
            applyRemotePause(paused, "reciever");
        else {
            pauseToggleBtn.textContent = paused ? "Resume all" : "Pause all";
            pauseToggleBtn.classList.toggle("paused", paused);
        }
    });
    peer.on("filePause", (payload) => {
        const { fileId, by, paused } = payload;
        const filePrgElm = fileProgressElms.find(fpe => fpe.fileId === fileId);
        if (!filePrgElm?.elms)
            throw new Error("No file with fileId: " + fileId + " found");
        if (by === "remote") {
            filePrgElm.elms.uploadStatusElm.textContent = paused ? "Paused by receiver" : "Sending";
        }
        else {
            filePrgElm.elms.pauseBtnTxtElm.textContent = paused ? "Resume" : "Pause";
            filePrgElm.elms.pauseBtnElm.classList.toggle("paused", paused);
        }
    });
    peer.on("fileUploadComplete", (payload) => {
        const { fileId } = payload;
        const filePrgElm = fileProgressElms.find(fpe => fpe.fileId === fileId);
        if (!filePrgElm?.elms)
            throw new Error("No file with fileId: " + fileId + " found");
        filePrgElm.elms.uploadStatusElm.textContent = "Sent";
        finishFile(filePrgElm.elms);
    });
}
roomJoinBtn?.addEventListener("click", async () => {
    if (recieverWS || !navigator.onLine)
        return;
    const roomCode = code.value.trim().toUpperCase();
    if (!/^[A-Z0-9]{5}$/.test(roomCode)) {
        pinHelp.textContent = "Enter the five letters or numbers shown on the sender’s screen.";
        code.setAttribute("aria-invalid", "true");
        code.focus();
        return;
    }
    roomJoinBtn.dataset.busy = "true";
    code.readOnly = true;
    qrExchangeBackBtn.textContent = "Cancel";
    document.body.classList.add("inSession");
    roomJoinBtn.setAttribute("disabled", "disabled");
    if (infoBarR)
        infoBarR.classList.add("show-info");
    if (infoBarTextR)
        infoBarTextR.textContent = "Joining…";
    document.getElementById("soundReceive").hidden = true;
    recieverWS = new RecieverWS();
    recieverWS.on("error", () => {
        if (viewPage !== ViewPage.JoinRoom)
            return;
        infoBarTextR.textContent = "Could not join. Check the code and your connection.";
        roomJoinBtn.textContent = "Try another code";
        roomJoinBtn.dataset.busy = "false";
        roomJoinBtn.disabled = !navigator.onLine;
        roomJoinBtn.onclick = () => location.replace("/?receive");
    });
    recieverWRTC = new PeerTransfer(PeerType.Reciever, []);
    trackSession(recieverWRTC, roomCode);
    recieverWRTC.on("error", (error) => popoverUI("error", error.message));
    recieverWS.on("roomJoining", () => {
        if (infoBarTextR)
            infoBarTextR.textContent = "Joining…";
    });
    recieverWS.on("roomJoin", async () => {
        if (infoBarTextR)
            infoBarTextR.textContent = "Waiting for the sender…";
    });
    recieverWS.on("offer", async (payload) => {
        if (!recieverWRTC)
            return;
        if (isRoomTest(payload.value) && !enableRoomTest(recieverWRTC)) {
            infoBarTextR.textContent = "Couldn’t disable the STUN server.";
            return;
        }
        const reject = watchRoom(recieverWRTC, infoBarTextR);
        await recieverWRTC.setOffer(payload.value).catch(reject);
    });
    recieverWS.on("senderCandidates", (payload) => {
        recieverWRTC?.addRemoteCandidate(payload.value);
    });
    recieverWRTC.on("answer", (payload) => {
        recieverWS?.sendAnswer(testingRoom ? markRoomTest(payload.value) : payload.value);
    });
    recieverWRTC.on("recieverCandidates", (payload) => {
        recieverWS?.sendRecieverCandidates(payload.value);
    });
    recieverWRTC.on("safetyCode", ({ value }) => privacyPopover(value));
    bindReceiver(recieverWRTC);
    await recieverWRTC.initWRTC();
    await recieverWS.init(roomCode);
});
function bindReceiver(peer) {
    let fileProgressElms = [];
    let fileProgressAnims = [];
    const selectedFileIdsForDwnld = new Map();
    const names = new Map();
    let saving = false;
    function updateSelection() {
        const count = Array.from(selectedFileIdsForDwnld.values()).filter(Boolean).length;
        downloadBtn.disabled = saving || !count;
        downloadBtn.textContent = count ? "Save selected (" + count + ")" : "Save selected";
    }
    async function saveFile(id) {
        try {
            const key = recieverWRTC?.onFileDownload(id);
            if (!key)
                throw new Error("File unavailable");
            const root = await navigator.storage.getDirectory();
            const handle = await root.getFileHandle(key);
            const link = document.createElement("a");
            link.href = URL.createObjectURL(await handle.getFile());
            link.download = names.get(id) ?? key;
            document.body.appendChild(link);
            link.click();
            link.remove();
            setTimeout(() => URL.revokeObjectURL(link.href), 30000);
        }
        catch {
            popoverUI("error", "Could not save the file. Try Save again.");
        }
    }
    peer.on("fileInfo", (payload) => {
        for (const file of payload.files)
            names.set(file.fileId, file.fileName);
        recieverWS?.close();
        const filesInfoList = payload.files;
        fileProgressElms = filesInfoList.map((fil) => {
            return {
                fileId: fil.fileId,
                elms: createFileCard(fil),
            };
        });
        fileProgressAnims = fileProgressElms.map((fpe) => {
            return {
                fileId: fpe.fileId,
                animId: null,
                currentAngle: 0,
                lastEventTime: null,
                arcPath: fpe.elms?.pathElm ?? null,
                cx: 100,
                cy: 100,
                r: 80,
            };
        });
        fileProgressElms.forEach((fpe) => {
            if (!fpe.elms)
                throw new Error("File card not initialized properly");
            fpe.elms.uploadStatusElm.textContent = "Receiving";
            fpe.elms.pauseBtnElm.addEventListener("click", () => {
                recieverWRTC?.onFilePause(fpe.fileId);
            });
            fpe.elms.selectButtonElm.hidden = filesInfoList.length === 1;
            fpe.elms.dwnldBtnElm.addEventListener("click", async () => {
                const button = fpe.elms.dwnldBtnElm;
                button.disabled = true;
                await saveFile(fpe.fileId);
                button.disabled = false;
            });
            fpe.elms.selectButtonElm.addEventListener("click", (evt) => {
                if (fpe.elms?.selectButtonElm) {
                    const isSelected = fpe.elms.selectButtonElm.classList.toggle("selected");
                    fpe.elms.selectButtonElm.setAttribute("aria-pressed", String(isSelected));
                    fpe.elms.selectButtonElm.textContent = isSelected ? "Selected" : "Select";
                    selectedFileIdsForDwnld.set(fpe.fileId, isSelected);
                    updateSelection();
                }
            });
            fpe.elms.dwnldBtnElm.disabled = true;
        });
        showTransfer(filesInfoList.length);
    });
    peer.on("progress", (payload) => {
        const { fileId, progressRatio, timeLeft, speed, of, reset } = payload;
        const filePrgAnim = fileProgressAnims.find(fpa => fpa.fileId === fileId);
        const filePrgElm = fileProgressElms.find(fpe => fpe.fileId === fileId);
        if (!filePrgAnim || !filePrgElm)
            throw new Error("No file with fileId: " + fileId + " found");
        if (!filePrgElm.elms)
            throw new Error("no progress percentage element found for fileId: " + fileId);
        filePrgElm.elms.progressSpeedElm.textContent = `${formatFileSize(speed, 0)}/s`;
        filePrgElm.elms.progressTimeElm.textContent = formatTimeLeft(timeLeft);
        const progressPercentage = (progressRatio * 100).toFixed(1);
        filePrgElm.elms.progressPercentageElm.textContent = progressPercentage + "%";
        const targetRadian = progressRatio * (2 * Math.PI);
        smoothProgressTo(targetRadian, filePrgAnim);
    });
    peer.on("isHashing", (payload) => {
        const filePrgElm = fileProgressElms.find(fpe => fpe.fileId === payload.fileId);
        if (!filePrgElm?.elms)
            throw new Error("no progress percentage element found for fileId: " + payload.fileId);
        filePrgElm.elms.uploadStatusElm.textContent = "Checking file…";
        filePrgElm.elms.pauseBtnElm.disabled = true;
    });
    peer.on("isFileValid", ({ fileId, isValid }) => {
        const row = fileProgressElms.find(item => item.fileId === fileId)?.elms;
        if (!row || isValid)
            return;
        row.uploadStatusElm.textContent = "Verification failed. Send this file again.";
        finishFile(row);
    });
    peer.on("fileReady", ({ fileId }) => {
        const row = fileProgressElms.find(item => item.fileId === fileId)?.elms;
        if (!row)
            return;
        finishFile(row);
        row.uploadStatusElm.textContent = "Verified";
        row.dwnldBtnElm.disabled = false;
        row.selectButtonElm.disabled = false;
        row.selectButtonElm.textContent = "Selected";
        row.selectButtonElm.classList.add("selected");
        row.selectButtonElm.setAttribute("aria-pressed", "true");
        selectedFileIdsForDwnld.set(fileId, true);
        updateSelection();
    });
    peer.on("transferPause", (payload) => {
        const { by, paused } = payload;
        if (by === "remote")
            applyRemotePause(paused, "sender");
        else {
            pauseToggleBtn.textContent = paused ? "Resume all" : "Pause all";
            pauseToggleBtn.classList.toggle("paused", paused);
        }
    });
    peer.on("filePause", (payload) => {
        const { fileId, by, paused } = payload;
        const filePrgElm = fileProgressElms.find(fpe => fpe.fileId === fileId);
        if (!filePrgElm?.elms)
            throw new Error("No file with fileId: " + fileId + " found");
        if (by === "remote") {
            filePrgElm.elms.uploadStatusElm.textContent = paused ? "Paused by sender" : "Receiving";
        }
        else {
            console.log("paused", paused);
            filePrgElm.elms.pauseBtnTxtElm.textContent = paused ? "Resume" : "Pause";
            filePrgElm.elms.pauseBtnElm.classList.toggle("paused", paused);
        }
    });
    downloadBtn.onclick = async () => {
        saving = true;
        updateSelection();
        const ids = fileProgressElms.map(item => item.fileId).filter(id => selectedFileIdsForDwnld.get(id));
        for (const id of ids)
            await saveFile(id);
        saving = false;
        updateSelection();
    };
}
const popoverElm = document.getElementById("privacyPopover");
function privacyPopover(safetyNum) {
    const numDisplayElm = document.getElementById("safetyNum");
    if (!popoverElm || !numDisplayElm)
        throw new Error("Privacy popover element not on the DOM");
    if (testingRoom) {
        testStatus.textContent = "Connection test passed · STUN server off";
        document.getElementById("testSuccess").hidden = false;
    }
    numDisplayElm.textContent = safetyNum;
    popoverElm.showPopover();
    document.querySelector("main").inert = true;
    safetyCodeMatchBtn?.focus();
}
const safetyCodeMatchBtn = document.getElementById("privacyBtnMatch");
const safetyCodeBypassBtn = document.getElementById("privacyBtnBypass");
function confirmConnection(verified) {
    if (soundAttempt && !verified)
        return;
    popoverElm?.hidePopover();
    document.querySelector("main").inert = false;
    if (soundAttempt) {
        showSoundStatus(3, "Waiting for the other device to confirm…");
        soundDialog.showModal();
        document.getElementById("soundCancel").focus();
    }
    const sending = peerType === PeerType.Sender;
    (sending ? infoBarText : infoBarTextR).textContent = "Waiting for the other device to confirm…";
    (sending ? senderWRTC : recieverWRTC)?.onPrivaryPopoverConfirm(verified);
}
safetyCodeMatchBtn?.addEventListener("click", () => confirmConnection(true));
safetyCodeBypassBtn?.addEventListener("click", () => confirmConnection(false));
const scCopyBtn = document.getElementById("scCopyBtn");
const scShareBtn = document.getElementById("scShareBtn");
scCopyBtn?.addEventListener("click", () => {
    const numDisplayElm = document.getElementById("safetyNum");
    if (!numDisplayElm)
        return;
    const safetyCode = numDisplayElm.textContent;
    copyToClipBoard(safetyCode);
});
scShareBtn?.addEventListener("click", () => {
    const numDisplayElm = document.getElementById("safetyNum");
    if (!numDisplayElm)
        return;
    const safetyCode = numDisplayElm.textContent;
    shareSecurityCode(safetyCode);
});
const copyCodeBtn = document.getElementById("copyBtn");
const shareUrlBtn = document.getElementById("shareBtn");
if (!navigator.share) {
    shareUrlBtn?.setAttribute("hidden", "");
    scShareBtn?.setAttribute("hidden", "");
}
copyCodeBtn?.addEventListener("click", () => {
    const code = createdRoomCodeText?.textContent;
    if (code)
        copyToClipBoard(`${location.origin}/?roomCode=${code}`);
});
shareUrlBtn?.addEventListener("click", () => {
    const code = createdRoomCodeText?.textContent;
    if (code)
        shareRoomUrl(code);
});
async function copyToClipBoard(text) {
    try {
        await navigator.clipboard.writeText(text);
        popoverUI("success", "Copied to clipboard.");
    }
    catch {
        window.prompt("Copy this text", text);
    }
}
async function shareSecurityCode(code) {
    try {
        await navigator.share({
            title: "Security Code",
            text: code,
        });
    }
    catch (error) {
        if (error.name !== "AbortError")
            popoverUI("error", "Could not share. Try copying instead.");
    }
}
async function shareRoomUrl(code) {
    try {
        await navigator.share({
            title: "Receive files with Rool",
            url: `${location.origin}/?roomCode=${code}`,
        });
    }
    catch (error) {
        if (error.name !== "AbortError")
            popoverUI("error", "Could not share. Try copying instead.");
    }
}
let toastTimer = 0;
function popoverUI(type, message) {
    const toast = document.getElementById("errorPop");
    toast.textContent = message;
    toast.classList.toggle("success", type === "success");
    toast.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = window.setTimeout(() => toast.classList.remove("show"), type === "error" ? 6000 : 2500);
}
function createFileCard(fileMeta) {
    const { fileId, fileName, fileType, fileSize, totalChunks } = fileMeta;
    const parentElm = document.getElementById("previewFileList");
    const template = document.getElementById("pieProgressTemplate");
    if (!template || !parentElm)
        return;
    const clone = template.content.cloneNode(true);
    const filterElm = clone.querySelector(".shadowFilter");
    const filterId = `shadowFilter${fileId}`;
    filterElm.id = filterId;
    const pathElm = clone.querySelector(".progressWedge");
    pathElm.setAttribute("filter", `url(#${filterId})`);
    pathElm.id = `progressWedge${fileId}`;
    const uploadStatusElm = clone.querySelector(".uploadStatus");
    uploadStatusElm.id = `uploadStatus${fileId}`;
    const fileNameElm = clone.querySelector(".fileNameTxt");
    fileNameElm.textContent = fileName;
    const fileSizeElm = clone.querySelector(".fileSizeTxt");
    fileSizeElm.textContent = formatFileSize(fileSize, 1);
    const fileTypeElm = clone.querySelector(".fileTypeTxt");
    fileTypeElm.textContent = getFileCategory(undefined, fileType) ?? "Unknown Type";
    const progressSpeedElm = clone.querySelector(".progressSpeed");
    progressSpeedElm.id = `progressSpeed${fileId}`;
    const progressTimeElm = clone.querySelector(".progressTime");
    progressTimeElm.id = `progressTime${fileId}`;
    const progressPercentageElm = clone.querySelector(".progressPercentage");
    progressPercentageElm.id = `progressPercentage${fileId}`;
    const pauseBtnElm = clone.querySelector(".pauseBtn");
    pauseBtnElm.id = `pauseBtn${fileId}`;
    const pauseBtnTxtElm = clone.querySelector(".pauseBtnTxt");
    pauseBtnTxtElm.id = `pauseBtnTxt${fileId}`;
    const dwnldBtnElm = clone.querySelector(".dwnldBtn");
    dwnldBtnElm.id = `dwnldBtn${fileId}`;
    const selectButtonElm = clone.querySelector(".sel");
    selectButtonElm.disabled = true;
    selectButtonElm.id = `selectBtn${fileId}`;
    parentElm.appendChild(clone);
    return { pathElm, uploadStatusElm, progressSpeedElm, progressTimeElm, progressPercentageElm, pauseBtnElm, pauseBtnTxtElm, dwnldBtnElm, selectButtonElm };
}
function smoothProgressTo(targetAngle, animMap, reset = false) {
    if (reset) {
        animMap.currentAngle = 0;
    }
    if (targetAngle <= animMap.currentAngle) {
        return;
    }
    const now = performance.now();
    let calculatedDuration = 300;
    if (animMap.lastEventTime !== null) {
        calculatedDuration = now - animMap.lastEventTime;
    }
    animMap.lastEventTime = now;
    const optimizedDuration = Math.max(150, Math.min(calculatedDuration, 600));
    if (animMap.animId) {
        cancelAnimationFrame(animMap.animId);
    }
    const startAngle = animMap.currentAngle;
    const startTime = performance.now();
    function renderFrame(currentTime) {
        const elapsed = currentTime - startTime;
        const progress = optimizedDuration > 0 ? Math.min(elapsed / optimizedDuration, 1) : 1;
        const easeOutCubic = 1 - Math.pow(1 - progress, 3);
        let frameAngle = startAngle + (targetAngle - startAngle) * easeOutCubic;
        if (frameAngle > animMap.currentAngle) {
            animMap.currentAngle = frameAngle;
        }
        else {
            frameAngle = animMap.currentAngle; // Fallback to current progressive maximum
        }
        if (frameAngle >= 2 * Math.PI)
            frameAngle = 2 * Math.PI - 0.001;
        if (frameAngle <= 0)
            frameAngle = 0.0001;
        const x1 = animMap.cx;
        const y1 = animMap.cy - animMap.r;
        const x2 = animMap.cx + (animMap.r * Math.cos(frameAngle - Math.PI / 2));
        const y2 = animMap.cy + (animMap.r * Math.sin(frameAngle - Math.PI / 2));
        const largeArcFlag = frameAngle > Math.PI ? 1 : 0;
        if (!animMap.arcPath)
            throw new Error("Progress arch svg path not found for fileId: " + animMap.fileId);
        animMap.arcPath.setAttribute("d", `M ${animMap.cx} ${animMap.cy} L ${x1} ${y1} A ${animMap.r} ${animMap.r} 0 ${largeArcFlag} 1 ${x2} ${y2} Z`);
        if (progress < 1) {
            animMap.animId = requestAnimationFrame(renderFrame);
        }
    }
    animMap.animId = requestAnimationFrame(renderFrame);
}
const soundDialog = document.getElementById("soundDialog");
const soundStart = document.getElementById("soundStart");
const soundSetup = document.getElementById("soundSetup");
const soundSteps = document.getElementById("soundSteps");
const soundStatus = document.getElementById("soundStatus");
const soundProgress = document.getElementById("soundProgress");
const tone = document.getElementById("pairAudible");
let soundAttempt;
let soundReport;
const diagnostics = document.getElementById("soundDiagnostics");
const logDetails = document.getElementById("soundDetails");
const logText = document.getElementById("soundLog");
const feedback = document.getElementById("soundFeedback");
function resetReport(report) {
    soundReport = report;
    diagnostics.hidden = !report;
    logDetails.open = false;
    logText.value = feedback.textContent = "";
}
logDetails.ontoggle = () => {
    if (logDetails.open)
        logText.value = soundReport?.text() ?? "";
};
document.getElementById("soundCopy").onclick = async () => {
    const report = soundReport;
    if (!report)
        return;
    const text = report.text();
    try {
        await navigator.clipboard.writeText(text);
        if (report === soundReport)
            feedback.textContent = "Log copied";
    }
    catch {
        if (report !== soundReport)
            return;
        feedback.textContent = "Select and copy the log below.";
        logDetails.open = true;
        logText.value = text;
        logText.focus();
        logText.select();
    }
};
document.getElementById("soundSave").onclick = () => {
    if (!soundReport)
        return;
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([soundReport.text()], { type: "text/plain" }));
    link.download = "rool-" + (soundReport.sender ? "sender" : "receiver") + "-" + Date.now() + ".txt";
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
};
let progressTimer = 0;
function showSoundStatus(step, text, seconds) {
    clearInterval(progressTimer);
    soundStatus.textContent = text;
    soundSteps.querySelectorAll("li").forEach((item, i) => {
        if (i + 1 === step)
            item.setAttribute("aria-current", "step");
        else
            item.removeAttribute("aria-current");
    });
    soundProgress.removeAttribute("value");
    if (seconds) {
        const start = performance.now();
        soundProgress.value = 0;
        progressTimer = window.setInterval(() => {
            soundProgress.value = (performance.now() - start) / (seconds * 1000);
        }, 100);
    }
}
function openSound() {
    if (senderWS || recieverWS || soundAttempt)
        return;
    const sending = peerType === PeerType.Sender;
    if (sending && !fileHandles.length)
        return;
    document.getElementById("soundInstructions").textContent = sending ?
        "On the other device, choose Receive files → Pair by sound → Start listening. Then start here." :
        "Start listening here first. On the sender, choose Send files, select files and tap Pair by sound.";
    document.getElementById("toneChoice").hidden = !sending;
    soundStart.textContent = sending ? "Start pairing" : "Start listening";
    soundSetup.hidden = soundStart.hidden = false;
    soundSteps.hidden = true;
    soundStatus.textContent = "";
    soundDialog.showModal();
    soundStart.focus();
}
function stopSound(reason = "") {
    if (viewPage === ViewPage.FilesTransfer)
        return;
    clearInterval(progressTimer);
    soundReport?.stop(reason ? "Pairing failed" : "Cancelled");
    if (!reason)
        resetReport();
    else if (soundReport) {
        logText.value = soundReport.text();
        feedback.textContent = "";
    }
    soundAttempt?.abort();
    soundAttempt = undefined;
    (senderWRTC ?? recieverWRTC)?.cancelLocalPairing();
    senderWRTC = recieverWRTC = null;
    if (popoverElm?.matches(":popover-open"))
        popoverElm.hidePopover();
    document.querySelector("main").inert = false;
    document.body.classList.remove("soundSession");
    soundDialog.close();
    if (reason) {
        openSound();
        soundStatus.textContent = reason;
        soundStart.textContent = "Try again";
    }
}
async function startSound() {
    if (soundAttempt || peerType === null)
        return;
    const modules = await import("./sound/pair.js").catch(() => null);
    if (!soundDialog.open || soundAttempt)
        return;
    if (!modules) {
        soundStatus.textContent = "Sound pairing unavailable. Reload Rool while online and retry.";
        return;
    }
    const { pairBySound, SoundReport } = modules;
    const attempt = soundAttempt = new AbortController();
    const sender = peerType === PeerType.Sender;
    const report = new SoundReport(buildId, sender);
    resetReport(report);
    document.body.classList.add("soundSession");
    soundSteps.hidden = false;
    soundSetup.hidden = soundStart.hidden = true;
    document.getElementById("soundCancel").focus();
    let verifying = false;
    let watchdog = 0;
    attempt.signal.addEventListener("abort", () => clearTimeout(watchdog), { once: true });
    const createPeer = (pc) => {
        const peer = new PeerTransfer(sender ? PeerType.Sender : PeerType.Reciever, sender ? fileHandles : [], undefined, undefined, pc);
        if (sender)
            senderWRTC = peer;
        else
            recieverWRTC = peer;
        peer.on("error", error => {
            if (attempt.signal.aborted)
                return;
            report.error("Peer", error);
            if (viewPage === ViewPage.FilesTransfer)
                popoverUI("error", error.message);
            else
                stopSound("Connection interrupted. Try again on both devices.");
        });
        peer.on("safetyCode", ({ value }) => {
            if (attempt.signal.aborted || verifying)
                return;
            report.stop("Safety code ready");
            verifying = true;
            clearTimeout(watchdog);
            clearInterval(progressTimer);
            soundDialog.close();
            if (sender)
                bindSender(peer);
            else
                bindReceiver(peer);
            privacyPopover(value);
        });
        return peer;
    };
    try {
        await pairBySound(createPeer, sender, tone.checked, showSoundStatus, attempt.signal, report);
        if (attempt.signal.aborted || verifying)
            return;
        showSoundStatus(3, "Connecting devices…");
        report.line("Sound exchange finished. Waiting for safety code");
        watchdog = window.setTimeout(() => {
            report.line("Safety code timeout");
            stopSound("Couldn’t connect. Check both devices are on the same Wi-Fi and try again.");
        }, 30000);
    }
    catch (error) {
        if (attempt.signal.aborted || viewPage === ViewPage.FilesTransfer)
            return;
        report.error("Pairing", error);
        const reason = error instanceof DOMException ?
            (error.name === "NotAllowedError" ? "Allow microphone access in site settings and retry." :
                "Couldn’t pair. Check your microphone and Wi-Fi, then retry on both devices.") :
            error instanceof Error ? error.message : "Pairing failed. Try again.";
        stopSound(reason);
    }
}
document.getElementById("soundSend").onclick = openSound;
document.getElementById("soundReceive").onclick = openSound;
soundStart.onclick = startSound;
document.getElementById("soundCancel").onclick = () => stopSound();
soundDialog.oncancel = event => { event.preventDefault(); stopSound(); };
document.addEventListener("visibilitychange", () => {
    if (document.hidden && soundAttempt && soundDialog.open) {
        soundReport?.line("Page hidden");
        stopSound("Pairing stopped. Keep both screens open and try again.");
    }
});
window.addEventListener("pagehide", () => { if (soundAttempt)
    stopSound(); });
