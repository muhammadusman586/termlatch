import { z } from "zod";
import { MAX_COLS, MAX_FRAME_BYTES, MAX_ROWS, PROTOCOL_VERSION } from "./limits.js";

const counter = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const epoch = z.number().int().min(1).max(0xffffffff);
const token = z.string().regex(/^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/);
const size = {
  cols: z.number().int().min(1).max(MAX_COLS),
  rows: z.number().int().min(1).max(MAX_ROWS),
};

export const modeSchema = z.enum(["view", "type"]);

export const clientMessageSchema = z.discriminatedUnion("t", [
  z.strictObject({
    t: z.literal("hello"),
    v: z.literal(PROTOCOL_VERSION),
    method: z.literal("loopback"),
    invite: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
    resumeKey: z
      .string()
      .regex(/^[A-Za-z0-9_-]{87}$/)
      .optional(),
  }),
  z.strictObject({
    t: z.literal("resume"),
    v: z.literal(PROTOCOL_VERSION),
    ticket: token,
    seq: counter.nullable(),
  }),
  z.strictObject({ t: z.literal("leave"), epoch }),
  z.strictObject({
    t: z.literal("proof"),
    signature: z.string().regex(/^[A-Za-z0-9_-]{85}[AQgw]$/),
  }),
  z.strictObject({ t: z.literal("resize"), epoch, ...size }),
  z.strictObject({ t: z.literal("ack"), epoch, seq: counter }),
  z.strictObject({ t: z.literal("pong"), epoch, id: counter }),
]);

export const agentMessageSchema = z.discriminatedUnion("t", [
  z.strictObject({
    t: z.literal("grant"),
    epoch,
    mode: modeSchema,
    seq: counter,
    ...size,
  }),
  z.strictObject({ t: z.literal("challenge"), nonce: token }),
  z.strictObject({ t: z.literal("ticket"), ticket: token }),
  z.strictObject({ t: z.literal("reload-off") }),
  z.strictObject({
    t: z.literal("replay"),
    epoch,
    seq: counter,
    through: counter,
    ...size,
  }),
  z.strictObject({ t: z.literal("denied") }),
  z.strictObject({ t: z.literal("size"), ...size }),
  z.strictObject({ t: z.literal("ping"), id: counter }),
  z.strictObject({ t: z.literal("gap") }),
  z.strictObject({
    t: z.literal("exit"),
    code: z.number().int().nullable(),
    signal: z.number().int().optional(),
  }),
]);

export type Mode = z.infer<typeof modeSchema>;
export type ClientMessage = z.infer<typeof clientMessageSchema>;
export type AgentMessage = z.infer<typeof agentMessageSchema>;

function parse<T>(schema: z.ZodType<T>, text: string): T | undefined {
  if (new TextEncoder().encode(text).byteLength > MAX_FRAME_BYTES) return undefined;

  try {
    return schema.safeParse(JSON.parse(text)).data;
  } catch {
    return undefined;
  }
}

export function parseClientMessage(text: string): ClientMessage | undefined {
  return parse(clientMessageSchema, text);
}

export function parseAgentMessage(text: string): AgentMessage | undefined {
  return parse(agentMessageSchema, text);
}

export function resumeProof(
  origin: string,
  nonce: string,
  ticket: string,
  seq: number | null,
) {
  return new TextEncoder().encode(
    JSON.stringify(["termlatch-resume", PROTOCOL_VERSION, origin, nonce, ticket, seq]),
  );
}
