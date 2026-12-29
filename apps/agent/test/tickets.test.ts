import { generateKeyPairSync, sign } from "node:crypto";
import { resumeProof } from "@termlatch/protocol";
import { expect, it, vi } from "vitest";
import { tickets } from "../src/tickets.ts";

const origin = "http://127.0.0.1:8080";
const key = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const other = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const { x, y } = key.publicKey.export({ format: "jwk" });
const publicKey = Buffer.concat([
  Buffer.of(4),
  Buffer.from(x!, "base64url"),
  Buffer.from(y!, "base64url"),
]).toString("base64url");

function proof(
  nonce: string,
  ticket: string,
  seq: number | null,
  signer = key,
  site = origin,
) {
  return sign("sha256", resumeProof(site, nonce, ticket, seq), {
    key: signer.privateKey,
    dsaEncoding: "ieee-p1363",
  }).toString("base64url");
}

it("binds a single winner to the session, key, challenge, origin and cursor", () => {
  const chain = tickets(origin, publicKey, vi.fn());
  const token = chain.current!;
  expect(chain.challenge(token, 4)).toBeUndefined();
  chain.disconnect();
  const foreign = tickets(origin, publicKey, vi.fn());
  foreign.disconnect();
  expect(foreign.challenge(token, 4)).toBeUndefined();
  foreign.revoke();
  const a = chain.challenge(token, 4)!;
  const b = chain.challenge(token, 4)!;
  expect(a.prove(proof(a.nonce, token, 4, other))).toBeUndefined();
  expect(a.prove(proof(a.nonce, token, 4, key, origin + "1"))).toBeUndefined();
  expect(a.prove(proof(a.nonce, token, null))).toBeUndefined();
  expect(a.prove(proof(b.nonce, token, 4))).toBeUndefined();
  const competing = b.prove(proof(b.nonce, token, 4))!;
  const rotate = a.prove(proof(a.nonce, token, 4))!;
  const rotated = rotate()!;
  expect(rotate()).toBeUndefined();
  expect(competing()).toBeUndefined();
  expect(!!rotated && rotated !== token).toBe(true);
  chain.disconnect();
  expect(b.prove(proof(b.nonce, token, 4))).toBeUndefined();
  expect(chain.challenge(token, 4)).toBeUndefined();
  const next = chain.challenge(rotated, null)!;
  chain.revoke();
  expect(next.prove(proof(next.nonce, rotated, null))).toBeUndefined();
  expect(chain.challenge(rotated, null)).toBeUndefined();
});

it("checks the 60 second limit at proof time even when the timer is late", () => {
  vi.useFakeTimers();
  try {
    const chain = tickets(origin, publicKey, vi.fn());
    const token = chain.current!;
    chain.disconnect();
    vi.advanceTimersByTime(59_999);
    chain.disconnect();
    const request = chain.challenge(token, 0)!;
    const signed = proof(request.nonce, token, 0);
    const rotate = request.prove(signed)!;
    vi.advanceTimersByTime(1);
    expect(request.prove(signed)).toBeUndefined();
    expect(rotate()).toBeUndefined();
    expect(chain.challenge(token, 0)).toBeUndefined();
  } finally {
    vi.useRealTimers();
  }
});

it("keeps the first deadline on a rotated ticket if replay disconnects", () => {
  vi.useFakeTimers();
  try {
    const chain = tickets(origin, publicKey, vi.fn());
    const ticket = chain.current!;
    chain.disconnect();
    vi.advanceTimersByTime(40_000);
    const request = chain.challenge(ticket, null)!;
    const rotate = request.prove(proof(request.nonce, ticket, null))!;
    const rotated = rotate()!;
    chain.disconnect();
    vi.advanceTimersByTime(19_999);
    expect(chain.challenge(rotated, null)).toBeDefined();
    vi.advanceTimersByTime(1);
    expect(chain.challenge(rotated, null)).toBeUndefined();
  } finally {
    vi.useRealTimers();
  }
});
