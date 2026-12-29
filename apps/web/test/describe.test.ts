import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { describe as say } from "../src/describe.js";

const read = (path: string) =>
  readFileSync(new URL(path, import.meta.url), "utf8").replace(/\s+/g, " ");

it("repeats the agent's real question", () => {
  const question =
    "Allow access to a new shell? Enter view or type (default deny after 60s):";
  expect(read("../../agent/src/cli.ts")).toContain(question);
  expect(read("../index.html")).toContain(question);
});

it.each([
  [{ name: "ended", code: 3 }, "It exited with code 3."],
  [{ name: "ended", code: null, signal: 9 }, "It was stopped by signal 9."],
  [{ name: "ended", code: null }, "The shell stopped."],
] as const)("explains %o", (state, text) => {
  expect(say(state).text[0]).toContain(text);
});

it.each([
  [true, "lost"],
  [false, "refused"],
] as const)(
  "shows unreadable data as a safe disconnect, granted %s",
  (granted, scene) => {
    expect(say({ name: "lost", granted, reason: "invalid" })).toMatchObject({
      scene,
      title: "Disconnected to be safe.",
    });
  },
);

it("never calls looking by choice a permission", () => {
  const { title, text } = say({ name: "connected", mode: "type" }, true);
  expect(title).toBe("Looking only");
  expect(text.join()).not.toMatch(/allow|permi/i);
});

it.each([
  ["code", { name: "code", code: "0472" }],
  ["accepted", { name: "accepted" }],
  ["failed", { name: "failed" }],
  ["busy", { name: "busy" }],
  ["revoked", { name: "revoked" }],
  ["reaching", { name: "reaching" }],
] as const)("describes %s without the digits", (scene, state) => {
  const description = say(state);
  expect(description.scene).toBe(scene);
  expect(JSON.stringify(description)).not.toContain("0472");
});

it("says the cord came out when a paired page hears nothing from the Mac", () => {
  expect(say({ name: "lost", granted: true, reason: "closed" }).title).toBe(
    "The cord came out.",
  );
});
