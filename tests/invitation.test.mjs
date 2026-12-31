import test from "node:test";
import assert from "node:assert/strict";
import { destination, parseInvitation } from "../public/dist/file-transfer/src/invitation.js";

const origin = "https://rool.test";
test("current and legacy links open the intended category", () => {
  for (const [query, section] of [
    ["", "Files"], ["roomCode=12345", "Files"], ["games", "Games"],
    ["rally&pad=12345", "Games"], ["clipboard&roomCode=12345", "Chat"],
    ["benchmark", "Speed test"], ["sound", "Sound lab"]
  ]) assert.equal(destination(new URLSearchParams(query)), section);
});

test("code fields accept spaced codes and matching invitations", () => {
  for (const [section, url] of [
    ["Files", "/?roomCode=ab123"], ["Files", "/file-transfer/?roomCode=ab123"],
    ["Chat", "/?clipboard&roomCode=ab123"], ["Games", "/?rally&pad=ab123"]
  ]) {
    assert.deepEqual(parseInvitation(origin + url, section, origin), {code: "AB123"});
    assert.deepEqual(parseInvitation(" a b 123 ", section, origin), {code: "AB123"});
  }
});

test("wrong categories offer guidance and invalid links never become codes", () => {
  assert.deepEqual(parseInvitation(origin + "/?clipboard&roomCode=abcde", "Files", origin), {target: "Chat"});
  for (const text of ["ABC", "AAAAAA", "AB!CD", "https://other.test/?roomCode=abcde",
    origin + "/?rally&roomCode=abcde", origin + "/?roomCode=abcde1", origin + "/?sound&roomCode=abcde", origin + "/?benchmark&roomCode=abcde"]) {
    assert.deepEqual(parseInvitation(text, "Files", origin), {});
  }
});
