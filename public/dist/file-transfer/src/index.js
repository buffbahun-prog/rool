import "./pwa.js";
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
    code.focus();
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
    const seen = new Set();
    const duplicate = fileHandles.some(f => {
        const key = JSON.stringify([f.name, f.size, f.lastModified]);
        if (seen.has(key))
            return true;
        seen.add(key);
        return false;
    });
    document.getElementById("selectionNote").textContent = duplicate
        ? "Some files look identical. Remove any extra copies before sending." : "";
    document.getElementById("sendSummary").textContent = fileHandles.length +
        (fileHandles.length === 1 ? " file · " : " files · ") + formatFileSize(total, 2);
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
            (fileList.children[Math.min(index, fileHandles.length - 1)]?.querySelector("button") ?? localFileUploadBtn).focus();
        };
        row.appendChild(name);
        row.appendChild(size);
        row.appendChild(remove);
        fileList.appendChild(row);
    }
}
const localFileUploadNextBtn = document.getElementById("localFileUploadNextBtn");
localFileUploadNextBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    if (!fileHandles.length || !navigator.onLine || senderWS)
        return;
    document.getElementById("selectionNote").textContent = "";
    viewPage = ViewPage.CreateRoom;
    qrExchangeBackBtn.textContent = "← Edit files";
    updatePageUI();
    deadline(30);
    void createRoom().catch(() => {
        showFailure("Couldn’t create an invitation. Check your connection.");
    });
});
const qrExchangeBackBtn = document.getElementById("qrExchangeBackBtn");
const createRoomView = document.getElementById("showQrCard");
const joinRoomView = document.getElementById("scanQrCard");
qrExchangeBackBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    if (senderWS || recieverWS) {
        resetInvitation(true);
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
    if (viewPage !== ViewPage.FilesTransfer) {
        resetInvitation(true);
        return;
    }
    if (viewPage === ViewPage.FilesTransfer && peerType === PeerType.Sender && senderWRTC?.finished) {
        location.replace("/");
        return;
    }
    const warning = peerType === PeerType.Reciever && viewPage === ViewPage.FilesTransfer
        ? "Leave this transfer? Check your downloads first. Unsaved files will be lost."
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
let invitationTimer = 0;
let tracking = new AbortController();
function deadline(seconds) {
    clearTimeout(invitationTimer);
    invitationTimer = window.setTimeout(() => showFailure("Connection timed out. Keep both devices online and start a new invitation."), seconds * 1000);
}
function showFailure(reason) {
    if ((!senderWS && !recieverWS) || viewPage === ViewPage.FilesTransfer)
        return;
    const sending = peerType === PeerType.Sender;
    resetInvitation(false);
    const note = sending ? document.getElementById("selectionNote") : pinHelp;
    note.textContent = reason;
    if (!sending) {
        code.select();
        code.setAttribute("aria-invalid", "true");
    }
}
function resetInvitation(notify) {
    clearTimeout(invitationTimer);
    tracking.abort();
    tracking = new AbortController();
    const ws = senderWS ?? recieverWS;
    ws?.clearListeners();
    if (notify)
        ws?.cancelInvite();
    else
        ws?.close();
    senderWRTC?.cancelInvitation();
    recieverWRTC?.cancelInvitation();
    senderWS = recieverWS = null;
    senderWRTC = recieverWRTC = null;
    if (popoverElm?.matches(":popover-open"))
        popoverElm.hidePopover();
    document.querySelector("main").inert = false;
    document.querySelector("header").inert = false;
    document.getElementById("createRoomCodeCont").classList.add("hidden");
    createdRoomCodeText.textContent = "";
    infoBarTextR.textContent = infoBarText.textContent = "";
    qrExchangeBackBtn.textContent = "← Back";
    code.readOnly = false;
    code.removeAttribute("aria-invalid");
    roomJoinBtn.dataset.busy = "false";
    roomJoinBtn.disabled = !navigator.onLine;
    document.getElementById("pairReceive").hidden = false;
    viewPage = peerType === PeerType.Sender ? ViewPage.FilesUpload : ViewPage.JoinRoom;
    updatePageUI();
    if (peerType === PeerType.Sender) {
        updateLocalFileView();
        localFileUploadNextBtn.focus();
    }
    else
        code.focus();
}
function trackSession(peer, room) {
    peer.setRoom(room);
    const status = document.getElementById("recoveryStatus");
    peer.on("recovery", event => {
        status.textContent = event.status;
    });
    const visibility = () => peer.setBackground(document.hidden);
    const options = { signal: tracking.signal };
    document.addEventListener("visibilitychange", visibility, options);
    window.addEventListener("pagehide", () => peer.setBackground(true), options);
    window.addEventListener("pageshow", visibility, options);
    window.addEventListener("online", () => peer.reconnect(), options);
    visibility();
}
const transferTitle = document.getElementById("transferTitle");
const transferHint = document.getElementById("transferHint");
function showTransfer(count) {
    clearTimeout(invitationTimer);
    const sending = peerType === PeerType.Sender;
    transferTitle.textContent = sending ? "Sending files" : "Receiving files";
    transferHint.textContent = "Keep both devices awake until the transfer finishes.";
    pauseToggleBtn.hidden = count < 2;
    document.getElementById("saveTray").hidden = sending || count < 2;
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
async function createRoom() {
    createRoomView.querySelector("h2").textContent = "Invite receiver";
    document.getElementById("inviteHelp").hidden = false;
    if (infoBarText)
        infoBarText.textContent = "Creating link…";
    if (infoBar)
        infoBar.classList.add("show-info");
    const socket = senderWS = new SenderWS();
    socket.on("cancelled", () => showFailure("The receiver canceled. Your files are still selected."));
    socket.on("error", () => showFailure("Couldn’t start sharing. Check your connection."));
    const peer = senderWRTC = new PeerTransfer(PeerType.Sender, fileHandles);
    peer.on("error", error => viewPage === ViewPage.FilesTransfer ? popoverUI("error", error.message) :
        showFailure("Couldn’t connect. Keep both devices online and try again."));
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
        deadline(45);
        document.getElementById("createRoomCodeCont").classList.add("hidden");
        void peer.setAnswer(payload.value).catch(() => {
            if (socket === senderWS)
                showFailure("Couldn’t connect. Create a new link.");
        });
        createRoomView.querySelector("h2").textContent = "Connecting";
        document.getElementById("inviteHelp").hidden = true;
        if (infoBarText)
            infoBarText.textContent = "Connecting… Keep both screens open. This can take up to 45 seconds.";
    });
    senderWS.on("recieverCandidates", (payload) => {
        senderWRTC?.addRemoteCandidate(payload.value);
    });
    senderWRTC.on("offer", (payload) => {
        const offerJson = payload.value;
        if (!senderWS || !offerJson)
            return;
        senderWS.sendOffer(offerJson);
    });
    senderWRTC.on("senderCandidates", (payload) => {
        const candidateJson = payload.value;
        if (!senderWS || !candidateJson)
            return;
        senderWS.sendSenderCandidates(candidateJson);
    });
    senderWRTC.on("safetyCode", (payload) => {
        const safetyCode = payload.value;
        privacyPopover(safetyCode);
    });
    bindSender(senderWRTC);
    await socket.init();
    if (socket !== senderWS)
        return socket.close();
    if (!createdRoomCodeText?.textContent)
        return;
    await peer.initWRTC();
    if (socket !== senderWS)
        return;
    deadline(300);
    infoBarText.textContent = "Waiting for the receiver… Invitation expires in 5 minutes.";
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
    if (recieverWS || !navigator.onLine || !code.reportValidity())
        return;
    pinHelp.textContent = "";
    const roomCode = code.value.trim().toUpperCase();
    if (!/^[A-Z0-9]{5}$/.test(roomCode)) {
        pinHelp.textContent = "Enter the five letters or numbers shown on the sender’s screen.";
        code.setAttribute("aria-invalid", "true");
        code.focus();
        return;
    }
    code.removeAttribute("aria-invalid");
    roomJoinBtn.dataset.busy = "true";
    code.readOnly = true;
    qrExchangeBackBtn.textContent = "Cancel";
    document.body.classList.add("inSession");
    roomJoinBtn.setAttribute("disabled", "disabled");
    if (infoBarR)
        infoBarR.classList.add("show-info");
    if (infoBarTextR)
        infoBarTextR.textContent = "Joining…";
    document.getElementById("pairReceive").hidden = true;
    deadline(45);
    const socket = recieverWS = new RecieverWS();
    socket.on("cancelled", () => showFailure("The sender canceled. Ask for a new code."));
    socket.on("error", () => showFailure("Couldn’t join. Check the code or ask for a new one."));
    const peer = recieverWRTC = new PeerTransfer(PeerType.Reciever, []);
    peer.on("error", error => viewPage === ViewPage.FilesTransfer ? popoverUI("error", error.message) :
        showFailure("Couldn’t connect. Ask the sender for a new code."));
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
        void peer.setOffer(payload.value).catch(() => {
            if (socket === recieverWS)
                showFailure("Couldn’t connect. Ask for a new code.");
        });
        if (infoBarTextR)
            infoBarTextR.textContent = "Connecting… Keep both screens open. This can take up to 45 seconds.";
    });
    recieverWS.on("senderCandidates", (payload) => {
        recieverWRTC?.addRemoteCandidate(payload.value);
    });
    recieverWRTC.on("answer", (payload) => {
        recieverWS?.sendAnswer(payload.value);
    });
    recieverWRTC.on("recieverCandidates", (payload) => {
        recieverWS?.sendRecieverCandidates(payload.value);
    });
    recieverWRTC.on("safetyCode", (payload) => {
        const safetyCode = payload.value;
        privacyPopover(safetyCode);
    });
    bindReceiver(recieverWRTC);
    await peer.initWRTC();
    if (socket !== recieverWS)
        return;
    await socket.init(roomCode);
    if (socket !== recieverWS)
        socket.close();
});
function bindReceiver(peer) {
    let fileProgressElms = [];
    let fileProgressAnims = [];
    const selectedFileIdsForDwnld = new Map();
    const names = new Map();
    let saving = false;
    const selectAll = document.getElementById("selectAllFiles");
    const clearAll = document.getElementById("clearFiles");
    function selectReady(value) {
        for (const { fileId, elms } of fileProgressElms) {
            if (!elms || !selectedFileIdsForDwnld.has(fileId))
                continue;
            const button = elms.selectButtonElm;
            button.classList.toggle("selected", value);
            button.setAttribute("aria-pressed", String(value));
            button.textContent = value ? "Selected" : "Select";
            selectedFileIdsForDwnld.set(fileId, value);
        }
        updateSelection();
    }
    selectAll.onclick = () => selectReady(true);
    clearAll.onclick = () => selectReady(false);
    updateSelection();
    function updateSelection() {
        const count = Array.from(selectedFileIdsForDwnld.values()).filter(Boolean).length;
        selectAll.disabled = saving || count === selectedFileIdsForDwnld.size;
        clearAll.disabled = saving || !count;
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
            const row = fileProgressElms.find(item => item.fileId === id)?.elms;
            if (row) {
                row.uploadStatusElm.textContent = "Download requested";
                row.dwnldBtnElm.textContent = "Save again";
            }
            transferHint.textContent = "Check your downloads. If a file is missing, save it individually.";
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
            fpe.elms.selectButtonElm.disabled = true;
            const filename = names.get(fpe.fileId) ?? "";
            fpe.elms.selectButtonElm.setAttribute("aria-label", "Select " + filename);
            fpe.elms.dwnldBtnElm.setAttribute("aria-label", "Save " + filename);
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
    deadline(180);
    document.querySelector("header").inert = true;
    numDisplayElm.textContent = safetyNum;
    popoverElm.showPopover();
    document.querySelector("main").inert = true;
    safetyCodeMatchBtn?.focus();
}
const safetyCodeMatchBtn = document.getElementById("privacyBtnMatch");
const safetyCodeBypassBtn = document.getElementById("privacyBtnBypass");
function confirmConnection(verified) {
    deadline(180);
    document.querySelector("header").inert = false;
    popoverElm?.hidePopover();
    document.querySelector("main").inert = false;
    const sending = peerType === PeerType.Sender;
    qrExchangeBackBtn.focus();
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
document.getElementById("copyFileCode").onclick = () => {
    if (createdRoomCodeText?.textContent)
        void copyToClipBoard(createdRoomCodeText.textContent);
};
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
// Keep the audio modem and Wi-Fi pairing lifecycle out of room transfers.
async function openNearby() {
    const sender = peerType === PeerType.Sender;
    const view = viewPage;
    if (sender && !fileHandles.length)
        return;
    const module = await import("./sound/dialog.js").catch(() => null);
    if (viewPage !== view || senderWS || recieverWS)
        return;
    if (!module)
        return popoverUI("error", "Reconnect once to update offline pairing.");
    module.openPairing(sender, sender ? fileHandles : [], peer => {
        if (sender) {
            senderWRTC = peer;
            bindSender(peer);
        }
        else {
            recieverWRTC = peer;
            bindReceiver(peer);
        }
    }, message => popoverUI("error", message));
}
document.getElementById("pairSend").onclick = openNearby;
document.getElementById("pairReceive").onclick = openNearby;
