import { it, expect } from "vitest";
import { readReturn, returnFrame } from "@termlatch/protocol";
import {
  rotate,
  signingKey,
  verifier,
  sign,
  transcript,
  verifySignature,
} from "../src/transcript.ts";
import { nonce } from "../src/wire.ts";
it("binds every field, including both fingerprints, role, phase and null cursor", async () => {
  const phone = await signingKey(),
    mac = await signingKey();
  const key = await verifier(phone.publicKey);
  const record = rotate({
    mac: mac.publicKey,
    phone: phone.publicKey,
    origin: "https://example.org",
    mode: "view",
  });
  const a = nonce();
  const offer = { b: nonce(), seq: null, offer: ["hash1", "fp1"] } as const;
  const full = { ...offer, answer: ["hash2", "fp2"] } as const;
  for (const step of [
    { kind: "challenge" },
    { kind: "offer", ...offer },
    { kind: "answer", ...full },
    { kind: "proof", ...full },
  ] as const) {
    const data = await transcript(record, a, step);
    const sig = await sign(phone.key, data);
    expect(await verifySignature(key, data, sig)).toBe(true);
    expect(await verifySignature(await verifier(mac.publicKey), data, sig)).toBe(false);
    const fields = JSON.parse(new TextDecoder().decode(data)) as unknown[];
    expect(fields.length).toBe(
      step.kind === "challenge" ? 11 : step.kind === "offer" ? 15 : 17,
    );
    for (const [i, value] of fields.entries()) {
      const modified = fields.with(
        i,
        value === null ? 0 : typeof value === "number" ? value + 1 : "changed",
      );
      expect(
        await verifySignature(
          key,
          new TextEncoder().encode(JSON.stringify(modified)),
          sig,
        ),
      ).toBe(false);
    }
  }
  const raw = returnFrame({ v: 1, t: "replace", record });
  expect(readReturn(raw)?.t).toBe("replace");
  for (const bad of [
    raw.replace('{"v":1', '{"v":1,"v":1'),
    raw.replace('{"v":1', '{"extra":1,"v":1'),
    raw + " ",
    raw.replace('"generation":1', '"generation":0'),
  ])
    expect(readReturn(bad)).toBeUndefined();
});
