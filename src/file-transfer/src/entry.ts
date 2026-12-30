import "./pwa";

if (new URLSearchParams(location.search).has("benchmark")) {
    document.getElementById("transferLanding")!.hidden = true;
    document.getElementById("bench")!.classList.remove("hidden");
    await import("./benchmark/index.js");
} else {
    await import("./index.js");
}
