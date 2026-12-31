import "./pwa.js";
import { destination, parseInvitation } from "./invitation.js";
const current = destination(new URLSearchParams(location.search));
const el = (id) => document.getElementById(id);
if (current === "Speed test")
    el("speedLink").hidden = true;
else if (current === "Sound lab")
    el("soundLink").hidden = true;
else
    el("nav" + current).setAttribute("aria-current", "page");
for (const field of document.querySelectorAll("input.pin")) {
    field.addEventListener("input", () => field.setCustomValidity(""));
    field.addEventListener("paste", event => {
        const text = event.clipboardData?.getData("text");
        if (!text)
            return;
        event.preventDefault();
        const { code, target } = parseInvitation(text, current, location.origin);
        field.value = code ?? "";
        field.dispatchEvent(new Event("input"));
        if (!code) {
            field.setCustomValidity(target ? "Open this link in " + target + "." : "Enter a five-character code.");
            field.reportValidity();
        }
    });
}
if (current !== "Files")
    el("transferLanding").hidden = true;
if (current === "Sound lab") {
    el("soundLab").hidden = false;
    await import("./sound/index.js");
}
else if (current === "Games") {
    el("rally").classList.remove("hidden");
    await import("./game/index.js");
}
else if (current === "Chat") {
    el("clipboard").classList.remove("hidden");
    await import("./clipboard.js");
}
else if (current === "Speed test") {
    el("bench").classList.remove("hidden");
    await import("./benchmark/index.js");
}
else {
    await import("./index.js");
}
