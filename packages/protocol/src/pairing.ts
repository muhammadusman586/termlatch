import { z } from "zod";
import { PROTOCOL_VERSION, MAX_FRAME_BYTES } from "./limits.js";
import { modeSchema } from "./messages.js";

const nonce = z.string().regex(/^[A-Za-z0-9_-]{21}[AQgw]$/);
const common = { v: z.literal(PROTOCOL_VERSION), r: nonce, a: nonce };
const agent = z.literal("agent");
const sdp = z.string().min(1).max(MAX_FRAME_BYTES);
const offerHash = z.string().regex(/^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/);

const signature = z.string().regex(/^[\w-]{85}[AQgw]$/);
const publicKey = z.string().regex(/^[\w-]{86}[AEIMQUYcgkosw048]$/);
const identity = { v: common.v, id: nonce, generation: z.number().int().positive() };
export const recordSchema = z.strictObject({
  ...identity,
  origin: z.string().max(512),
  mac: publicKey,
  phone: publicKey,
  mode: modeSchema,
  r: nonce,
  key: offerHash,
  ticket: offerHash,
});
export type ReturnRecord = z.infer<typeof recordSchema>;
const control = { v: common.v };
export const returnSchema = z.discriminatedUnion("t", [
  z.strictObject({ ...control, t: z.literal("enrol") }),
  z.strictObject({ ...identity, t: z.literal("enrolled") }),
  z.strictObject({ ...control, t: z.literal("decline") }),
  z.strictObject({ ...control, t: z.literal("key"), phone: publicKey }),
  z.strictObject({ ...control, t: z.literal("replace"), record: recordSchema }),
  z.strictObject({ ...identity, t: z.literal("saved"), digest: offerHash }),
  z.strictObject({
    ...identity,
    t: z.literal("granted"),
    epoch: z.number().int().min(1).max(0xffffffff),
  }),
  z.strictObject({
    ...control,
    t: z.literal("return-proof"),
    ticket: offerHash,
    signature,
  }),
  z.strictObject({
    ...control,
    t: z.literal("return-code"),
    seconds: z.number().int().min(1).max(60),
    code: z.string().regex(/^[0-9]{4}$/),
  }),
  z.strictObject({ ...control, t: z.literal("pulse"), nonce }),
  z.strictObject({ ...control, t: z.literal("alive"), nonce }),
]);
export type ReturnControl = z.infer<typeof returnSchema>;
export function readReturn(raw: unknown) {
  if (typeof raw !== "string" || raw.length > 2048) return;
  try {
    const msg = returnSchema.parse(JSON.parse(raw));
    if (JSON.stringify(msg) === raw) return msg;
  } catch {
    return;
  }
}
export function returnFrame(msg: ReturnControl) {
  return JSON.stringify(returnSchema.parse(msg));
}

export const pairingSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    ...common,
    role: agent,
    kind: z.literal("return-challenge"),
    mode: modeSchema,
    signature,
  }),
  z.strictObject({
    ...common,
    role: z.literal("browser"),
    kind: z.literal("return-offer"),
    b: nonce,
    seq: z.number().int().nonnegative().nullable(),
    sdp,
    signature,
  }),
  z.strictObject({
    ...common,
    role: agent,
    kind: z.literal("return-answer"),
    b: nonce,
    sdp,
    signature,
  }),
  z.strictObject({
    ...common,
    role: agent,
    kind: z.literal("challenge"),
    origin: z.string().max(512).optional(),
  }),
  z.strictObject({
    ...common,
    role: z.literal("browser"),
    kind: z.literal("offer"),
    b: nonce,
    sdp,
  }),
  z.strictObject({
    ...common,
    role: agent,
    kind: z.literal("answer"),
    b: nonce,
    offerHash,
    sdp,
  }),
]);

export const checkSchema = z.discriminatedUnion("t", [
  z.strictObject({ t: z.literal("ready"), a: nonce, b: nonce }),
  z.strictObject({ t: z.literal("code"), code: z.string().regex(/^[0-9]{4}$/) }),
  z.strictObject({
    t: z.literal("approved"),
    mode: modeSchema,
    text: z.literal("Mac connected"),
  }),
  z.strictObject({ t: z.literal("accepted") }),
  z.strictObject({ t: z.literal("stopped") }),
  z.strictObject({
    t: z.literal("confirmed"),
    recovery: z.literal(true).optional(),
    text: z.literal("Phone connected"),
  }),
]);

export type PairMessage = z.infer<typeof pairingSchema>;
export type CheckMessage = z.infer<typeof checkSchema>;

export function readCheck(data: unknown): CheckMessage | undefined {
  if (typeof data !== "string" || data.length > 256) return;
  try {
    return checkSchema.safeParse(JSON.parse(data)).data;
  } catch {
    return;
  }
}
