import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import vm from "node:vm";

const origin = "https://rool.test";
const source = readFileSync("public/sw.js", "utf8");

function worker() {
  const listeners = {};
  const paths = [];
  const removed = [];
  const cache = {
    addAll(requests) {
      for (const request of requests) {
        const url = new URL(request.url);
        assert.equal(url.origin, origin);
        paths.push(url.pathname);
      }
    },
    match(key) { return key; }
  };
  vm.runInNewContext(source, {
    self: {
      location: {origin},
      clients: {claim() {}},
      addEventListener(name, fn) { listeners[name] = fn; }
    },
    caches: {
      open: async () => cache,
      keys: async () => ["rool-transfer-old", "other-app"],
      delete: async name => removed.push(name)
    },
    URL,
    Request: class extends Request {
      constructor(path, options) { super(new URL(path, origin), options); }
    }
  });
  function dispatch(name, request) {
    let result;
    const capture = promise => { result = promise; };
    listeners[name]({request, waitUntil: capture, respondWith: capture});
    return result;
  }
  return {dispatch, paths, removed};
}

test("offline install contains the complete app, including icons and worker modules", async () => {
  const {dispatch, paths} = worker();
  await dispatch("install");
  for (const path of paths) {
    assert.ok(existsSync("public" + (path === "/" ? "/index.html" : path)), path);
    assert.doesNotMatch(path, /^\/(api|room)\//);
  }
  const manifest = JSON.parse(readFileSync("public/manifest.webmanifest", "utf8"));
  assert.equal(manifest.display, "standalone");
  assert.equal(manifest.start_url, "/");
  for (const path of ["/", "/style.css", "/manifest.webmanifest", ...manifest.icons.map(icon => icon.src)]) {
    assert.ok(paths.includes(path), path);
  }
  for (const path of readdirSync("public/dist", {recursive: true})) {
    if (path.endsWith(".js")) assert.ok(paths.includes("/dist/" + path.replaceAll("\\", "/")), path);
  }
});

test("room links resolve to the cached root without caching the room code", async () => {
  const {dispatch} = worker();
  for (const path of ["/", "/?roomCode=AB23C", "/file-transfer/?roomCode=AB23C"]) {
    assert.equal(await dispatch("fetch", {url: origin + path, method: "GET", mode: "navigate"}), "/");
  }
});

test("ignore signaling, external origins, arbitrary files and non-GET requests", () => {
  const {dispatch} = worker();
  for (const path of ["/api/create", "/room/ABCDE", "/my-file", "/style.css?private=true", "https://other.test/style.css"]) {
    assert.equal(dispatch("fetch", {url: new URL(path, origin), method: "GET", mode: "navigate"}), undefined);
  }
  assert.equal(dispatch("fetch", {url: origin + "/", method: "POST", mode: "navigate"}), undefined);
});

test("activation retires only old Rool caches", async () => {
  const {dispatch, removed} = worker();
  await dispatch("activate");
  assert.deepEqual(removed, ["rool-transfer-old"]);
});
