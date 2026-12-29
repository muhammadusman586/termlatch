import { base64url } from "jose";
import { recordSchema, type ReturnRecord } from "@termlatch/protocol";
import { hash, nonce } from "./wire.ts";
import { fingerprint } from "./dtls.ts";

const curve = { name: "ECDSA", namedCurve: "P-256" };
const algorithm = { name: "ECDSA", hash: "SHA-256" };
export async function signingKey() {
  const pair = await crypto.subtle.generateKey(curve, false, ["sign", "verify"]);
  return {
    key: pair.privateKey,
    publicKey: base64url.encode(
      new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey)),
    ),
  };
}
export function verifier(raw: string) {
  const bytes = base64url.decode(raw);
  if (bytes[0] !== 4 || bytes.length !== 65 || base64url.encode(bytes) !== raw)
    throw Error("Invalid public key");
  return crypto.subtle.importKey("raw", new Uint8Array(bytes), curve, false, ["verify"]);
}
export function rotate(
  fields: Pick<ReturnRecord, "origin" | "mode" | "mac" | "phone"> &
    Partial<Pick<ReturnRecord, "id" | "generation">>,
) {
  const secret = () => base64url.encode(crypto.getRandomValues(new Uint8Array(32)));
  return recordSchema.parse({
    ...fields,
    v: 1,
    id: fields.id ?? nonce(),
    generation: (fields.generation ?? 0) + 1,
    r: nonce(),
    key: secret(),
    ticket: secret(),
  });
}
export function digest(record: ReturnRecord) {
  return hash(JSON.stringify(recordSchema.parse(record)));
}
export async function description(sdp: string) {
  const fp = fingerprint(sdp);
  if (!fp) throw Error("Invalid description");
  return [await hash(sdp), fp] as const;
}
type Description = Awaited<ReturnType<typeof description>>;
export type Offer = { b: string; seq: number | null; offer: Description };
type Step =
  | { kind: "challenge" }
  | ({ kind: "offer" } & Offer)
  | ({ kind: "answer" | "proof"; answer: Description } & Offer);
export async function transcript(record: ReturnRecord, a: string, step: Step) {
  const ticket = base64url.encode(
    new Uint8Array(
      await crypto.subtle.digest(
        "SHA-256",
        new Uint8Array(base64url.decode(record.ticket)),
      ),
    ),
  );
  const role = step.kind === "challenge" || step.kind === "answer" ? "agent" : "browser";
  const fields: (string | number | null)[] = [
    "termlatch-rtc-resume",
    record.v,
    role,
    step.kind,
    record.id,
    record.generation,
    record.origin,
    record.r,
    ticket,
    record.mode,
    a,
  ];
  if (step.kind !== "challenge") fields.push(step.b, step.seq, ...step.offer);
  if ("answer" in step) fields.push(...step.answer);
  return new TextEncoder().encode(JSON.stringify(fields));
}
export async function sign(
  key: Awaited<ReturnType<typeof verifier>>,
  data: Uint8Array<ArrayBuffer>,
) {
  return base64url.encode(new Uint8Array(await crypto.subtle.sign(algorithm, key, data)));
}
export function verifySignature(
  key: Awaited<ReturnType<typeof verifier>>,
  data: Uint8Array<ArrayBuffer>,
  signature: string,
) {
  return crypto.subtle.verify(
    algorithm,
    key,
    new Uint8Array(base64url.decode(signature)),
    data,
  );
}
