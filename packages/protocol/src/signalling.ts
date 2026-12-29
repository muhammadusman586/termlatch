import { z } from "zod";
import { MAX_FRAME_BYTES, PROTOCOL_VERSION } from "./limits.js";

const room = z.string().regex(/^[A-Za-z0-9_-]{21}[AQgw]$/);
const v = z.literal(PROTOCOL_VERSION);
const body = z.string().regex(/^[\w-]+\.\.[\w-]+\.[\w-]+\.[\w-]+$/);

const signal = z.discriminatedUnion("t", [
  z.strictObject({ t: z.literal("return-register"), v, room, body }),
  z.strictObject({ t: z.literal("return-join"), v, room }),
  z.strictObject({ t: z.literal("early") }),
  z.strictObject({ t: z.literal("register"), v, room, body }),
  z.strictObject({ t: z.literal("join"), v, room }),
  z.strictObject({ t: z.literal("registered") }),
  z.strictObject({ t: z.literal("busy") }),
  z.strictObject({ t: z.literal("challenge"), body }),
  z.strictObject({ t: z.literal("offer"), body }),
  z.strictObject({ t: z.literal("reject") }),
  z.strictObject({ t: z.literal("answer"), body }),
]);

export type Signal = z.infer<typeof signal>;

export function parseSignal(data: unknown): Signal | undefined {
  if (
    typeof data !== "string" ||
    data.length > MAX_FRAME_BYTES ||
    new TextEncoder().encode(data).length > MAX_FRAME_BYTES
  )
    return;
  try {
    return signal.safeParse(JSON.parse(data)).data;
  } catch {
    return;
  }
}
