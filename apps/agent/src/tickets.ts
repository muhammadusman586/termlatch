import { createPublicKey, randomBytes, timingSafeEqual, verify } from "node:crypto";
import { resumeProof } from "@termlatch/protocol";

export const reconnectWindow = 60_000;

const random = () => randomBytes(32).toString("base64url");

export function tickets(origin: string, resumeKey: string) {
  const raw = Buffer.from(resumeKey, "base64url");
  if (raw.length !== 65 || raw[0] !== 4 || raw.toString("base64url") !== resumeKey)
    throw Error("Invalid reconnect key");
  const key = createPublicKey({
    format: "jwk",
    key: {
      kty: "EC",
      crv: "P-256",
      x: raw.subarray(1, 33).toString("base64url"),
      y: raw.subarray(33).toString("base64url"),
    },
  });
  let current: string | undefined = random();
  let deadline = 0;
  function valid(ticket: string) {
    return (
      current !== undefined &&
      ticket.length === current.length &&
      Date.now() < deadline &&
      timingSafeEqual(Buffer.from(current), Buffer.from(ticket))
    );
  }
  return {
    get current() {
      return current;
    },
    disconnect() {
      if (current && !deadline) deadline = Date.now() + reconnectWindow;
    },
    revoke() {
      current = undefined;
      deadline = 0;
    },
    challenge(ticket: string, seq: number | null) {
      if (!valid(ticket)) return;
      const nonce = random();
      const data = resumeProof(origin, nonce, ticket, seq);
      return {
        nonce,
        consume(signature: string) {
          if (
            !valid(ticket) ||
            !verify(
              "sha256",
              data,
              { key, dsaEncoding: "ieee-p1363" },
              Buffer.from(signature, "base64url"),
            )
          )
            return;
          deadline = 0;
          current = random();
          return current;
        },
      };
    },
  };
}
