import { CompactEncrypt, base64url, compactDecrypt } from "jose";
import {
  MAX_FRAME_BYTES,
  PROTOCOL_VERSION,
  pairingSchema,
  parseSignal,
  type PairMessage,
  type Signal,
} from "@termlatch/protocol";

const header = { alg: "dir", enc: "A256GCM" };
const encodedHeader = base64url.encode(JSON.stringify(header));
const text = new TextEncoder();

export function nonce() {
  return base64url.encode(crypto.getRandomValues(new Uint8Array(16)));
}

export function makeLink(origin: string, r: string, key: Uint8Array) {
  return origin + "/#v" + PROTOCOL_VERSION + "." + r + "." + base64url.encode(key);
}

export function parseLink(value: string, origin: string) {
  if (value.length > 2048 || !value.startsWith(origin + "/#v1.")) return;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return;
  }
  if (
    url.origin !== origin ||
    (url.protocol !== "https:" &&
      !(url.protocol === "http:" && url.hostname === "127.0.0.1"))
  )
    return;
  const parts = /^#v1\.([\w-]{22})\.([\w-]{43})$/.exec(url.hash);
  if (!parts || !parts[1] || !parts[2]) return;
  const r = parts[1],
    key = base64url.decode(parts[2]);
  if (base64url.encode(base64url.decode(r)) !== r || makeLink(origin, r, key) !== value)
    return;
  return { r, key };
}

export async function hash(sdp: string) {
  return base64url.encode(
    new Uint8Array(await crypto.subtle.digest("SHA-256", text.encode(sdp))),
  );
}

export function frame(message: Signal) {
  const json = JSON.stringify(message);
  if (!parseSignal(json)) throw new Error("Invalid signal");
  return json;
}

export async function seal(key: Uint8Array, message: PairMessage) {
  const validated = pairingSchema.safeParse(message);
  if (!validated.success) throw new Error("Invalid pairing message");
  const body = await new CompactEncrypt(text.encode(JSON.stringify(validated.data)))
    .setProtectedHeader(header)
    .encrypt(key);
  if (body.length > MAX_FRAME_BYTES) throw new Error("Pairing message too large");
  return body;
}

export async function open(key: Uint8Array, r: string, body: string) {
  if (body.length > MAX_FRAME_BYTES || !body.startsWith(encodedHeader + "..")) return;
  try {
    const parts = body.split(".");
    if (
      parts.length !== 5 ||
      !parts.every((part) => base64url.encode(base64url.decode(part)) === part)
    )
      return;
    const { plaintext } = await compactDecrypt(body, key, {
      keyManagementAlgorithms: ["dir"],
      contentEncryptionAlgorithms: ["A256GCM"],
    });
    const raw = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
      plaintext,
    );
    const message = pairingSchema.safeParse(JSON.parse(raw)).data;
    if (message?.kind.startsWith("return-") && raw !== JSON.stringify(message)) return;
    if (message?.r === r) return message;
  } catch {
    return;
  }
}
