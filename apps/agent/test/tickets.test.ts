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
  const chain = tickets(origin, publicKey);
  const token = chain.current!;
  expect(chain.challenge(token, 4)).toBeUndefined();
  chain.disconnect();
  const foreign = tickets(origin, publicKey);
  foreign.disconnect();
  expect(foreign.challenge(token, 4)).toBeUndefined();
  const a = chain.challenge(token, 4)!;
  const b = chain.challenge(token, 4)!;
  expect(a.consume(proof(a.nonce, token, 4, other))).toBeUndefined();
  expect(a.consume(proof(a.nonce, token, 4, key, origin + "1"))).toBeUndefined();
  expect(a.consume(proof(a.nonce, token, null))).toBeUndefined();
  expect(a.consume(proof(b.nonce, token, 4))).toBeUndefined();
  const rotated = a.consume(proof(a.nonce, token, 4))!;
  expect(!!rotated && rotated !== token).toBe(true);
  chain.disconnect();
  expect(b.consume(proof(b.nonce, token, 4))).toBeUndefined();
  expect(chain.challenge(token, 4)).toBeUndefined();
  const next = chain.challenge(rotated, null)!;
  chain.revoke();
  expect(next.consume(proof(next.nonce, rotated, null))).toBeUndefined();
  expect(chain.challenge(rotated, null)).toBeUndefined();
});

it("checks the 60 second limit at proof time even when the timer is late", () => {
  vi.useFakeTimers();
  try {
    const chain = tickets(origin, publicKey);
    const token = chain.current!;
    chain.disconnect();
    vi.advanceTimersByTime(59_999);
    chain.disconnect();
    const request = chain.challenge(token, 0)!;
    const signed = proof(request.nonce, token, 0);
    vi.advanceTimersByTime(1);
    expect(request.consume(signed)).toBeUndefined();
    expect(chain.challenge(token, 0)).toBeUndefined();
  } finally {
    vi.useRealTimers();
  }
});
