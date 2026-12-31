import { destination } from "./invitation.js";
const page = destination(new URLSearchParams(location.search));
export const buildId = "159f16";
const ready = document.getElementById("ready");
const install = document.getElementById("install");
const notice = document.getElementById("offline");
function updateConnection() {
    notice.hidden = navigator.onLine || page === "Sound lab";
    if (page !== "Files")
        notice.textContent = "You’re offline. Reconnect to create or join a room.";
    document.body.classList.toggle("noInternet", !navigator.onLine);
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
        const update = document.getElementById("appUpdate");
        const message = "Update ready. After transfers finish, close every Rool tab and app window, then reopen Rool.";
        function refresh() {
            const waiting = Boolean(registration.waiting && navigator.serviceWorker.controller);
            update.hidden = !waiting;
            update.textContent = waiting ? message : "";
            if (waiting)
                ready.textContent = message;
            else if (registration.active)
                ready.textContent = "App available offline · " + buildId;
        }
        function installing() {
            const worker = registration.installing;
            worker?.addEventListener("statechange", () => {
                if (worker.state === "redundant" && !registration.active)
                    ready.textContent = "Offline setup failed. Reload when online.";
                else
                    refresh();
            });
        }
        registration.addEventListener("updatefound", installing);
        installing();
        refresh();
        return navigator.serviceWorker.ready.then(refresh);
    }).catch(() => {
        ready.textContent = "Offline setup unavailable in this browser";
    });
}
