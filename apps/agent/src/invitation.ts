import { randomBytes, timingSafeEqual } from "node:crypto";
import { parseClientMessage } from "@termlatch/protocol";

export const lifetime = 5 * 60_000;

export function invitation() {
  const expires = Date.now() + lifetime;
  const token = randomBytes(32).toString("base64url");
  let used = false;
  return {
    token,
    consume(frame: string | Uint8Array) {
      if (used || Date.now() >= expires || typeof frame !== "string") return false;
      const message = parseClientMessage(frame);
      if (
        message?.t !== "hello" ||
        !timingSafeEqual(Buffer.from(message.invite), Buffer.from(token))
      )
        return false;
      used = true;
      return true;
    },
  };
}
