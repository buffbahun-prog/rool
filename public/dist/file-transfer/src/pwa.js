import { destination } from "./invitation.js";
const page = destination(new URLSearchParams(location.search));
const lab = page === "Sound lab";
const ready = document.getElementById("ready");
const install = document.getElementById("install");
const notice = document.getElementById("offline");
function updateConnection() {
    document.body.classList.toggle("offlineFiles", !navigator.onLine && page === "Files");
    notice.hidden = navigator.onLine || lab;
    document.getElementById("soundLink").hidden = navigator.onLine || (page !== "Files" && page !== "Chat");
    document.getElementById("directSound").hidden = lab || !document.getElementById("soundLink").hidden;
    const network = document.getElementById("network");
    network.textContent = navigator.onLine ? "Online" : "Offline";
    network.classList.toggle("disconnected", !navigator.onLine);
    for (const id of ["roomJoinBtn", "localFileUploadNextBtn"]) {
        const button = document.getElementById(id);
        button.disabled = !navigator.onLine || button.dataset.busy === "true";
    }
}
window.addEventListener("online", updateConnection);
window.addEventListener("offline", updateConnection);
updateConnection();
window.addEventListener("beforeinstallprompt", event => {
    event.preventDefault();
    install.hidden = false;
    install.onclick = async () => {
        install.hidden = true;
        await event.prompt();
    };
});
window.addEventListener("appinstalled", () => { install.hidden = true; });
if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("/sw.js").then(registration => {
        const worker = registration.installing;
        worker?.addEventListener("statechange", () => {
            if (worker.state === "redundant" && !registration.active) {
                ready.textContent = "Offline setup failed. Reload when online.";
            }
        });
        return navigator.serviceWorker.ready;
    }).then(() => {
        ready.textContent = "App available offline";
    }).catch(() => {
        ready.textContent = "Offline setup unavailable in this browser";
    });
}
