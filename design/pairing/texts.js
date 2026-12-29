const again = "Run the command again for a new link.";

export const beside = [
  "Scan this with your phone.",
  "",
  "It works once, for five minutes.",
  "Keep it private. Whoever opens",
  "it first can ask to get in.",
  "",
  "Next, your phone shows four",
  "digits. Type them here.",
  "",
  "Press Ctrl+C here to stop.",
];

export const linkLabel = "Or open this private link:";

export const code = [
  "",
  "A device opened the link.",
  "Type the four digits on your phone, then press Return.",
  "You get one try, within a minute.",
  "No digits on your phone? Press Ctrl+C. Someone else opened the link.",
  "",
  "Code: ",
];

export const choose = [
  "",
  "The digits match. What may the phone do?",
  "",
  "  view   watch only",
  "  type   run commands as you, on this Mac",
  "",
  "Anything else means no.",
  "Answer (view or type): ",
];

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

const refusal = (reason) => [
  "",
  `Refused. ${reason}`,
  "No shell was opened, and this link is finished.",
  again,
];

export const refused = {
  code: refusal("The digits did not match."),
  answer: refusal("Only view or type lets a phone in."),
  time: refusal("There was no answer within a minute."),
  gone: refusal("The phone disconnected before you answered."),
};

export const expired = ["", "Nobody opened the link within five minutes.", again];
export const stopped = [
  "",
  "Stopped. No shell was opened, and this link is finished.",
  again,
];
export const revoked = [
  "",
  "Revoked. The phone is cut off and its shell has stopped.",
  again,
];
export const left = ["", "The phone disconnected. Its shell has stopped.", again];
export const ended = ["", "The shell has ended.", again];
