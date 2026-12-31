import test from "node:test";
import assert from "node:assert/strict";
import { SoundReport } from "../public/dist/file-transfer/src/sound/report.js";

test("sound report shows endpoints and attempt but omits credentials, hostnames and exception text", () => {
  const report = new SoundReport("123abc",true);
  report.description("send", {type:"offer",sdp:[
    "a=ice-ufrag:secret", "a=ice-pwd:secret", "a=fingerprint:secret",
    "a=candidate:secret 1 udp 1 192.168.0.12 51901 typ host",
    "a=candidate:secret 1 tcp 1 secret.local 9 typ host tcptype active",
    "a=candidate:secret 1 udp 1 fe80::abc 42000 typ host"
  ].join("\r\n")},0xabcd);
  report.error("mic",new DOMException("secret","NotAllowedError"));
  const text = report.text();
  assert.match(text,/sender/);
  assert.match(text,/offer attempt=abcd/);
  assert.match(text,/192\.168\.0\.12:51901/);
  assert.match(text,/mDNS:9 active/);
  assert.match(text,/\[fe80::abc\]:42000/);
  assert.match(text,/NotAllowedError/);
  assert.doesNotMatch(text,/secret/);
});

test("sampled counters survive pair removal, distinguish missing data and freeze on stop", async t => {
  const report = new SoundReport("abc",false);
  t.after(()=>report.stop("cleanup"));
  const pc = new EventTarget();
  const stats = new Map([
    ["private-local",{type:"local-candidate",candidateType:"host",protocol:"udp",address:"10.0.0.3",port:9800}],
    ["private-remote",{type:"remote-candidate",candidateType:"host",protocol:"udp",address:"10.0.0.4",port:9801}],
    ["private-id",{type:"candidate-pair",id:"private-id",localCandidateId:"private-local",remoteCandidateId:"private-remote",
      requestsSent:238,requestsReceived:0,responsesReceived:0,state:"in-progress"}]
  ]);
  pc.getStats = async()=>stats;
  report.watch(pc);
  await new Promise(resolve=>setImmediate(resolve));
  stats.clear();
  pc.dispatchEvent(new Event("iceconnectionstatechange"));
  await new Promise(resolve=>setImmediate(resolve));
  report.stop("failed");
  const text = report.text();
  assert.match(text,/P1 peak 238\/0\/\?\/0\/\?\/\?/);
  assert.match(text,/10.0.0.3:9800 -> host udp 10.0.0.4:9801/);
  assert.match(text,/removed from stats/);
  assert.doesNotMatch(text,/private/);
  pc.connectionState = "closed";
  pc.dispatchEvent(new Event("connectionstatechange"));
  report.line("late");
  assert.equal(report.text(),text);
});
