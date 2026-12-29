import { expect, it } from "vitest";
import { CompactEncrypt, base64url } from "jose";
import { MAX_FRAME_BYTES, pairingSchema, readCheck } from "@termlatch/protocol";
import { makeLink, nonce, open, seal, parseLink, hash } from "../src/wire.ts";
import { fingerprint, matches } from "../src/dtls.ts";

const key = crypto.getRandomValues(new Uint8Array(32));
const r = nonce();
const challenge = { v: 1, r, role: "agent", kind: "challenge", a: nonce() } as const;
const origin = "https://example.invalid";

it("accepts canonical links for this origin only", () => {
  const link = makeLink(origin, r, key);
  expect(parseLink(link, origin)?.r === r).toBe(true);
  for (const value of [
    link.replace("#v1.", "#v0."),
    link + "=",
    link + "\n",
    link.replace("/#", "/?x#"),
    link.slice(0, -1),
    link.replace(origin, "http://example.invalid"),
    link.replace(origin, "https://other.invalid"),
  ]) {
    expect(parseLink(value, origin) === undefined).toBe(true);
  }
  expect(
    parseLink(makeLink("http://example.invalid", r, key), "http://example.invalid") ===
      undefined,
  ).toBe(true);
});

it("authenticates the exact challenge, rejects another room, wrong keys, altered bytes and oversized data", async () => {
  const body = await seal(key, challenge);
  expect((await open(key, r, body))?.kind).toBe("challenge");
  const parts = body.split(".");
  const ciphertext = base64url.decode(parts[3]!);
  ciphertext[0] = ciphertext[0]! ^ 1;
  parts[3] = base64url.encode(ciphertext);
  for (const result of [
    await open(crypto.getRandomValues(new Uint8Array(32)), r, body),
    await open(key, nonce(), body),
    await open(key, r, parts.join(".")),
    await open(key, r, body + "A".repeat(MAX_FRAME_BYTES)),
  ])
    expect(result === undefined).toBe(true);
});

it("rejects downgrade, compression, unexpected headers and extra fields", async () => {
  for (const header of [
    { alg: "dir", enc: "A128GCM" },
    { alg: "dir", enc: "A256GCM", kid: "ignored" },
  ]) {
    const jwe = await new CompactEncrypt(
      new TextEncoder().encode(JSON.stringify(challenge)),
    )
      .setProtectedHeader(header)
      .encrypt(header.enc === "A128GCM" ? key.slice(0, 16) : key);
    expect((await open(key, r, jwe)) === undefined).toBe(true);
  }
  const valid = await seal(key, challenge);
  for (const header of [
    { alg: "dir", enc: "A256GCM", zip: "DEF" },
    { alg: "none", enc: "A256GCM" },
  ]) {
    const altered =
      base64url.encode(JSON.stringify(header)) + valid.slice(valid.indexOf("."));
    expect((await open(key, r, altered)) === undefined).toBe(true);
  }
  for (const extra of [{ v: 0 }, { role: "browser" }, { method: "loopback" }])
    expect(pairingSchema.safeParse({ ...challenge, ...extra }).success).toBe(false);
  expect(
    readCheck(JSON.stringify({ t: "ready", a: nonce(), b: nonce(), mode: "type" })),
  ).toBeUndefined();
});

it("binds the exact offer bytes and a single SHA-256 fingerprint", async () => {
  const cert = Array(32).fill("AB").join(":");
  const sdp =
    "m=application 9 UDP/DTLS/SCTP webrtc-datachannel\r\na=fingerprint:sha-256 " +
    cert +
    "\r\n";
  expect(await hash(sdp)).not.toEqual(await hash(sdp.trim()));
  expect(fingerprint(sdp)).toBe(cert);
  expect(fingerprint(sdp + "a=fingerprint:sha-256 " + cert)).toBeUndefined();
  expect(fingerprint(sdp.replace("sha-256", "sha-1"))).toBeUndefined();
  expect(matches(cert, "sha-256", cert.replace("AB", "00"))).toBe(false);
  expect(matches(cert, "sha-1", cert)).toBe(false);
  expect(matches(cert, "SHA-256", cert.toLowerCase())).toBe(true);
});
