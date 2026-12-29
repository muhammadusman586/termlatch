import type { MacEnd } from "@termlatch/pairing/mac";

const again = "Run the command again for a new link.";

export const connected = {
  view: [
    "",
    "Connected. The phone can watch, not type.",
    "Press Ctrl+C here to cut it off.",
  ],
  type: [
    "",
    "Connected. The phone can run commands as you, on this Mac.",
    "Press Ctrl+C here to cut it off.",
  ],
};

const refusal = (reason: string) => [
  "",
  `Refused. ${reason}`,
  "No shell was opened, and this link is finished.",
  again,
];

export const endings = {
  "wrong-code": refusal("The digits did not match."),
  denied: refusal("Only view or type lets a phone in."),
  timeout: refusal("There was no answer in time."),
  "phone-left": refusal("The phone disconnected before you answered."),
  stopped: ["", "Stopped. No shell was opened, and this link is finished.", again],
  revoked: ["", "Revoked. The phone is cut off and its shell has stopped.", again],
  disconnected: ["", "The phone disconnected. Its shell has stopped.", again],
  ended: ["", "The shell has ended.", again],
  expired: ["", "The link expired after five minutes.", again],
  failed: ["", "The connection failed.", again],
} satisfies Record<MacEnd | "ended", string[]>;
