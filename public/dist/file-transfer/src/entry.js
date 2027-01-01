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
// Validate typed, pasted and autofilled invitations in the same place.
for (const field of document.querySelectorAll("input.pin")) {
    const message = document.createElement("p");
    message.id = field.id + "Error";
    message.className = "fieldError";
    message.setAttribute("role", "alert");
    const row = field.closest(".codeRow") ?? field;
    row.parentNode.insertBefore(message, row.nextSibling);
    field.setAttribute("aria-describedby", [field.getAttribute("aria-describedby"), message.id].filter(Boolean).join(" "));
    field.autocapitalize = "characters";
    field.spellcheck = false;
    const hint = "Enter the five letters or numbers from the other device.";
    function explain(reason = "") {
        message.textContent = reason;
        field.setCustomValidity(reason);
        if (reason)
            field.setAttribute("aria-invalid", "true");
        else
            field.removeAttribute("aria-invalid");
    }
    field.addEventListener("invalid", event => {
        event.preventDefault();
        explain(message.textContent || hint);
        field.focus();
        field.select();
    });
    field.addEventListener("input", event => {
        if (event.isComposing)
            return;
        const { code, target } = parseInvitation(field.value, current, location.origin);
        if (code)
            field.value = code;
        explain(target ? "This invitation is for " + target + ". Open it there." :
            !code && (field.value.length >= 5 || event.inputType === "insertFromPaste") ? hint : "");
    });
    field.addEventListener("paste", event => {
        const text = event.clipboardData?.getData("text");
        if (!text || field.readOnly || field.disabled)
            return;
        if (text.length < 5 && field.value && !text.includes(":"))
            return;
        event.preventDefault();
        field.value = text;
        field.dispatchEvent(new InputEvent("input", { inputType: "insertFromPaste", bubbles: true }));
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
