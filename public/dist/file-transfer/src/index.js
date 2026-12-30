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
    downloadBtn.hidden = peerType === PeerType.Sender;
    if (viewPage === ViewPage.FilesTransfer)
        downloadBtn.disabled = true;
    document.querySelector("section:not(.hidden) button:not([disabled])")?.focus();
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
localFileUploadBtn.addEventListener("dragover", event => event.preventDefault());
localFileUploadBtn.addEventListener("drop", event => {
    event.preventDefault();
    if (event.dataTransfer)
        addFiles(event.dataTransfer.files);
});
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
localFileUploadNextBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    if (fileHandles.length <= 0)
        return;
    viewPage = ViewPage.CreateRoom;
    updatePageUI();
});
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
    if (confirm("End this session? Unfinished transfers will stop."))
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
code.addEventListener("paste", event => {
    const text = event.clipboardData?.getData("text").trim();
    if (!text)
        return;
    let value = text;
    try {
        const link = new URL(text);
        value = link.searchParams.get("roomCode") ?? "";
    }
    catch {
        // Plain codes can also be copied with spacing.
    }
    event.preventDefault();
    value = value.replace(/\s/g, "").toUpperCase();
    code.value = /^[A-Z0-9]{5}$/.test(value) ? value : "";
    code.dispatchEvent(new Event("input"));
    if (!code.value)
        pinHelp.textContent = "Paste a five-character code or a Rool room link.";
});
code.addEventListener("keydown", event => {
    if (event.key === "Enter")
        roomJoinBtn.click();
});
const roomCode = new URL(location.href).searchParams.get("roomCode");
if (roomCode && /^[a-z0-9]{5}$/i.test(roomCode)) {
    peerType = PeerType.Reciever;
    viewPage = ViewPage.JoinRoom;
    updatePageUI();
    code.value = roomCode.toUpperCase();
    if (roomJoinBtn.disabled)
        code.focus();
    else
        roomJoinBtn.focus();
}
const createRoomBtn = document.getElementById("createRoomBtn");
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
    const status = document.getElementById("recoveryStatus");
    peer.on("recovery", event => {
        status.textContent = event.status;
    });
    const visibility = () => peer.setBackground(document.hidden);
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("pagehide", () => peer.setBackground(true));
    window.addEventListener("pageshow", visibility);
    window.addEventListener("online", () => peer.reconnect());
    visibility();
}
pauseToggleBtn.addEventListener("click", () => {
    if (senderWRTC)
        senderWRTC.onTransferPause();
    if (recieverWRTC)
        recieverWRTC.onTransferPause();
});
createRoomBtn?.addEventListener("click", async () => {
    if (senderWS || !navigator.onLine)
        return;
    createRoomBtn.dataset.busy = "true";
    createRoomBtn.setAttribute("disabled", "disabled");
    if (infoBarText)
        infoBarText.textContent = "Creating Room";
    if (infoBar)
        infoBar.classList.add("show-info");
    senderWS = new SenderWS();
    senderWS.on("error", () => {
        const status = infoBarText;
        if (status)
            status.textContent = "Room unavailable. Check your connection and go back to try again.";
    });
    senderWRTC = new PeerTransfer(PeerType.Sender, fileHandles);
    senderWRTC.on("error", (error) => popoverUI("error", error.message));
    senderWS.on("roomCreate", (payload) => {
        const code = payload.code;
        if (!code) {
            if (infoBarText)
                infoBarText.textContent = "Could not create the room. Go back to try again.";
            createRoomBtn.removeAttribute("disabled");
            return;
        }
        if (createdRoomCodeText)
            createdRoomCodeText.textContent = code;
        if (senderWRTC)
            trackSession(senderWRTC, code);
    });
    senderWS.on("roomJoining", () => {
        if (infoBarText)
            infoBarText.textContent = "Joining Room";
    });
    senderWS.on("roomJoin", async () => {
        if (infoBarText)
            infoBarText.textContent = "Waiting for the receiver…";
    });
    senderWS.on("answer", (payload) => {
        senderWRTC?.setAnswer(payload.value);
        if (infoBarText)
            infoBarText.textContent = "Connecting devices…";
    });
    senderWS.on("recieverCandidates", (payload) => {
        console.log("reciever candidates", payload);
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
    let fileProgressElms = [];
    let fileProgressAnims = [];
    senderWRTC.on("fileInfo", (payload) => {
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
            fpe.elms.uploadStatusElm.textContent = "Uploading";
            fpe.elms.pauseBtnElm.addEventListener("click", () => {
                senderWRTC?.onFilePause(fpe.fileId);
            });
            fpe.elms.dwnldBtnElm.remove();
            fpe.elms.selectButtonElm.remove();
        });
        viewPage = ViewPage.FilesTransfer;
        updatePageUI();
    });
    senderWRTC.on("progress", (payload) => {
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
    senderWRTC.on("transferPause", (payload) => {
        const { by, paused } = payload;
        if (by === "remote")
            applyRemotePause(paused, "reciever");
        else {
            pauseToggleBtn.textContent = paused ? "Resume" : "Pause";
            pauseToggleBtn.classList.toggle("paused", paused);
        }
    });
    senderWRTC.on("filePause", (payload) => {
        const { fileId, by, paused } = payload;
        const filePrgElm = fileProgressElms.find(fpe => fpe.fileId === fileId);
        if (!filePrgElm?.elms)
            throw new Error("No file with fileId: " + fileId + " found");
        if (by === "remote") {
            filePrgElm.elms.uploadStatusElm.textContent = paused ? "Paused by receiver" : "Uploading";
        }
        else {
            filePrgElm.elms.pauseBtnTxtElm.textContent = paused ? "Resume" : "Pause";
            filePrgElm.elms.pauseBtnElm.classList.toggle("paused", paused);
        }
    });
    senderWRTC.on("fileUploadComplete", (payload) => {
        const { fileId } = payload;
        const filePrgElm = fileProgressElms.find(fpe => fpe.fileId === fileId);
        if (!filePrgElm?.elms)
            throw new Error("No file with fileId: " + fileId + " found");
        filePrgElm.elms.uploadStatusElm.textContent = "Upload Complete";
        filePrgElm.elms.pauseBtnElm.disabled = true;
    });
    await senderWS.init();
    if (!createdRoomCodeText?.textContent)
        return;
    createRoomBtn.hidden = true;
    document.querySelector("#showQrCard p").textContent =
        "On the other device, choose Receive files and enter this code.";
    await senderWRTC.initWRTC();
    const createRoomCodeCont = document.getElementById("createRoomCodeCont");
    createRoomCodeCont?.classList.remove("hidden");
});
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
    roomJoinBtn.setAttribute("disabled", "disabled");
    if (infoBarR)
        infoBarR.classList.add("show-info");
    if (infoBarTextR)
        infoBarTextR.textContent = "Joining Room";
    recieverWS = new RecieverWS();
    recieverWS.on("error", () => {
        const status = infoBarTextR;
        if (status)
            status.textContent = "Room unavailable. Check your connection and go back to try again.";
    });
    recieverWRTC = new PeerTransfer(PeerType.Reciever, []);
    trackSession(recieverWRTC, roomCode);
    recieverWRTC.on("error", (error) => popoverUI("error", error.message));
    recieverWS.on("roomJoining", () => {
        if (infoBarTextR)
            infoBarTextR.textContent = "Joining Room";
    });
    recieverWS.on("roomJoin", async () => {
        if (infoBarTextR)
            infoBarTextR.textContent = "Joined Room";
    });
    recieverWS.on("offer", async (payload) => {
        console.log("offer", payload.value);
        recieverWRTC?.setOffer(payload.value);
        if (infoBarTextR)
            infoBarTextR.textContent = "Connecting devices…";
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
    let fileProgressElms = [];
    let fileProgressAnims = [];
    const selectedFileIdsForDwnld = new Map();
    recieverWRTC.on("fileInfo", (payload) => {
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
            fpe.elms.uploadStatusElm.textContent = "Downloading";
            fpe.elms.pauseBtnElm.addEventListener("click", () => {
                recieverWRTC?.onFilePause(fpe.fileId);
            });
            fpe.elms.dwnldBtnElm.addEventListener("click", async () => {
                if (fpe.elms?.dwnldBtnElm) {
                    fpe.elms.dwnldBtnElm.disabled = true;
                    const fileHandleName = recieverWRTC?.onFileDownload(fpe.fileId);
                    if (!fileHandleName)
                        return;
                    const root = await navigator.storage.getDirectory();
                    const fileHandle = await root.getFileHandle(fileHandleName);
                    console.log(fileHandle);
                    const file = await fileHandle.getFile();
                    const url = URL.createObjectURL(file);
                    const downloadElm = document.createElement("a");
                    downloadElm.href = url;
                    downloadElm.download = file.name;
                    downloadElm.style.display = "none";
                    document.body.appendChild(downloadElm);
                    downloadElm.click();
                    document.body.removeChild(downloadElm);
                    URL.revokeObjectURL(url);
                    fpe.elms.dwnldBtnElm.disabled = false;
                }
            });
            fpe.elms.selectButtonElm.addEventListener("click", (evt) => {
                if (fpe.elms?.selectButtonElm) {
                    const isSelected = fpe.elms.selectButtonElm.classList.toggle("selected");
                    fpe.elms.selectButtonElm.setAttribute("aria-pressed", String(isSelected));
                    fpe.elms.selectButtonElm.textContent = isSelected ? "Selected" : "Select";
                    selectedFileIdsForDwnld.set(fpe.fileId, isSelected);
                    downloadBtn.disabled = !Array.from(selectedFileIdsForDwnld.values()).some(Boolean);
                }
            });
            fpe.elms.dwnldBtnElm.disabled = true;
        });
        viewPage = ViewPage.FilesTransfer;
        updatePageUI();
    });
    recieverWRTC.on("progress", (payload) => {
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
    recieverWRTC.on("isHashing", (payload) => {
        const filePrgElm = fileProgressElms.find(fpe => fpe.fileId === payload.fileId);
        if (!filePrgElm?.elms)
            throw new Error("no progress percentage element found for fileId: " + payload.fileId);
        filePrgElm.elms.uploadStatusElm.textContent = "Verifying File";
        filePrgElm.elms.pauseBtnElm.disabled = true;
    });
    recieverWRTC.on("isFileValid", (payload) => {
        const filePrgElm = fileProgressElms.find(fpe => fpe.fileId === payload.fileId);
        if (!filePrgElm?.elms)
            throw new Error("no progress percentage element found for fileId: " + payload.fileId);
        filePrgElm.elms.uploadStatusElm.textContent = payload.isValid ? "Verified" : "Verification failed";
        if (payload.isValid) {
            filePrgElm.elms.dwnldBtnElm.disabled = false;
            downloadBtn.disabled = false;
            filePrgElm.elms.selectButtonElm.disabled = false;
            filePrgElm.elms.selectButtonElm.textContent = "Selected";
            filePrgElm.elms.selectButtonElm.classList.add("selected");
            filePrgElm.elms.selectButtonElm.setAttribute("aria-pressed", "true");
            selectedFileIdsForDwnld.set(payload.fileId, true);
        }
    });
    recieverWRTC.on("transferPause", (payload) => {
        const { by, paused } = payload;
        if (by === "remote")
            applyRemotePause(paused, "sender");
        else {
            pauseToggleBtn.textContent = paused ? "Resume" : "Pause";
            pauseToggleBtn.classList.toggle("paused", paused);
        }
    });
    recieverWRTC.on("filePause", (payload) => {
        const { fileId, by, paused } = payload;
        const filePrgElm = fileProgressElms.find(fpe => fpe.fileId === fileId);
        if (!filePrgElm?.elms)
            throw new Error("No file with fileId: " + fileId + " found");
        if (by === "remote") {
            filePrgElm.elms.uploadStatusElm.textContent = paused ? "Paused by sender" : "Downloading";
        }
        else {
            console.log("paused", paused);
            filePrgElm.elms.pauseBtnTxtElm.textContent = paused ? "Resume" : "Pause";
            filePrgElm.elms.pauseBtnElm.classList.toggle("paused", paused);
        }
    });
    downloadBtn.addEventListener("click", () => {
        if (downloadBtn.disabled)
            return;
        downloadBtn.disabled = true;
        fileProgressElms.map((fpe) => fpe.fileId)
            .filter(fi => selectedFileIdsForDwnld.get(fi))
            .forEach(async (fi) => {
            const fileHandleName = recieverWRTC?.onFileDownload(fi);
            if (!fileHandleName)
                return;
            const root = await navigator.storage.getDirectory();
            const fileHandle = await root.getFileHandle(fileHandleName);
            console.log(fileHandle);
            const file = await fileHandle.getFile();
            const url = URL.createObjectURL(file);
            const downloadElm = document.createElement("a");
            downloadElm.href = url;
            downloadElm.download = file.name;
            downloadElm.style.display = "none";
            document.body.appendChild(downloadElm);
            downloadElm.click();
            document.body.removeChild(downloadElm);
            URL.revokeObjectURL(url);
        });
        downloadBtn.disabled = false;
    });
    await recieverWRTC.initWRTC();
    await recieverWS.init(roomCode);
});
const popoverElm = document.getElementById("privacyPopover");
function privacyPopover(safetyNum) {
    const numDisplayElm = document.getElementById("safetyNum");
    if (!popoverElm || !numDisplayElm)
        throw new Error("Privacy popover element not on the DOM");
    numDisplayElm.textContent = safetyNum;
    popoverElm.showPopover();
}
const safetyCodeMatchBtn = document.getElementById("privacyBtnMatch");
const safetyCodeBypassBtn = document.getElementById("privacyBtnBypass");
safetyCodeMatchBtn?.addEventListener("click", () => {
    if (popoverElm)
        popoverElm.hidePopover();
    if (peerType === PeerType.Sender && senderWRTC) {
        senderWRTC.onPrivaryPopoverConfirm(true);
    }
    else if (peerType === PeerType.Reciever && recieverWRTC) {
        recieverWRTC.onPrivaryPopoverConfirm(true);
    }
});
safetyCodeBypassBtn?.addEventListener("click", () => {
    if (popoverElm)
        popoverElm.hidePopover();
    if (peerType === PeerType.Sender && senderWRTC) {
        senderWRTC.onPrivaryPopoverConfirm(false);
    }
    else if (peerType === PeerType.Reciever && recieverWRTC) {
        recieverWRTC.onPrivaryPopoverConfirm(false);
    }
});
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
        popoverUI("error", "Failed to copy.");
    }
}
async function shareSecurityCode(code) {
    try {
        await navigator.share({
            title: "Security Code",
            text: code,
        });
    }
    catch {
        popoverUI("error", "Failed to share");
    }
}
async function shareRoomUrl(code) {
    try {
        await navigator.share({
            title: "Room Join URL",
            text: `${location.origin}/?roomCode=${code}`,
        });
    }
    catch {
        popoverUI("error", "Failed to share");
    }
}
function popoverUI(type, message) {
    const errorPopoverElm = document.getElementById("errorPop");
    const errorMessageElm = document.getElementById("errPopMsg");
    const errorPopTitle = document.getElementById("errorPopTitle");
    if (!errorPopoverElm || !errorMessageElm || !errorPopTitle)
        return;
    errorPopoverElm.classList.remove("show");
    errorPopoverElm.classList.add("show");
    errorMessageElm.textContent = message;
    errorPopTitle.textContent = type.toUpperCase();
    if (type === "success") {
        errorPopoverElm.classList.add("success");
    }
    else {
        errorPopoverElm.classList.remove("success");
    }
    const keyframes = [
        { transform: 'translateX(calc(-50% + 200px))', opacity: 0 },
        { transform: 'translateX(-50%)', opacity: 1 },
    ];
    const options = {
        duration: 500,
        iterations: 1,
        easing: 'ease-in-out'
    };
    errorPopoverElm.animate(keyframes, options);
    setTimeout(() => {
        const dissaperKeyframe = [
            { transform: 'translateX(-50%)', opacity: 1 },
            { transform: 'translateX(calc(-50% + 200px))', opacity: 0 },
        ];
        const dissaperAnim = errorPopoverElm.animate(dissaperKeyframe, options);
        dissaperAnim.onfinish = () => {
            errorPopoverElm.classList.remove("show");
            errorPopoverElm.classList.remove("success");
        };
    }, 5000);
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
