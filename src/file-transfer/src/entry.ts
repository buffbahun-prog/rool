import "./pwa";

const params = new URLSearchParams(location.search);
if (params.has("clipboard")) {
    document.getElementById("transferLanding")!.hidden = true;
    document.getElementById("clipboard")!.classList.remove("hidden");
    await import("./clipboard.js");
} else if (params.has("benchmark")) {
    document.getElementById("transferLanding")!.hidden = true;
    document.getElementById("bench")!.classList.remove("hidden");
    await import("./benchmark/index.js");
} else {
    await import("./index.js");
}
