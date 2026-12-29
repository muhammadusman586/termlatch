import { z } from "zod";
import { PROTOCOL_VERSION, MAX_FRAME_BYTES } from "./limits.js";
import { modeSchema } from "./messages.js";

const nonce = z.string().regex(/^[A-Za-z0-9_-]{21}[AQgw]$/);
const common = { v: z.literal(PROTOCOL_VERSION), r: nonce, a: nonce };
const agent = z.literal("agent");
const sdp = z.string().min(1).max(MAX_FRAME_BYTES);
const offerHash = z.string().regex(/^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/);

export const pairingSchema = z.discriminatedUnion("kind", [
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
  z.strictObject({ t: z.literal("confirmed"), text: z.literal("Phone connected") }),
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
