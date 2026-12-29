import type { PairingState } from "./pairing.js";
import type { State } from "./session.js";

export type PageState =
  State | PairingState | { name: "no-invite" } | { name: "reaching" };

export type Scene =
  | "connecting"
  | "reaching"
  | "code"
  | "accepted"
  | "failed"
  | "busy"
  | "revoked"
  | "waiting"
  | "denied"
  | "refused"
  | "missing"
  | "returning"
  | "gone"
  | "typing"
  | "holding"
  | "looking"
  | "ended"
  | "left"
  | "lost";

const losses: Record<(State & { name: "gone" })["reason"], string> = {
  refused:
    "A page has one minute to come back after a reload. Your Mac did not let this one in.",
  elsewhere: "This terminal is open in another tab. Carry on there.",
  "too-much": "It had printed too much to be shown again after a reload.",
};

export type Description = {
  scene: Scene;
  title: string;
  text: string[];
  mood: string;
};

const again = "Run the command again on your Mac for a new link.";
const slow =
  "If this takes more than a few seconds, check that the command is still running.";

export function describe(state: PageState, holding = false): Description {
  const scene = sceneOf(state, holding);
  switch (state.name) {
    case "no-invite":
      return {
        scene,
        title: "The link is missing.",
        text: ["Open the full link your Mac printed. Each link works once."],
        mood: "",
      };
    case "connecting":
      return {
        scene,
        title: "Reaching your Mac.",
        text: [slow],
        mood: "",
      };
    case "reaching":
      return {
        scene,
        title: "Reaching your Mac.",
        text: ["Next, four digits appear here. You type them on your Mac.", slow],
        mood: "",
      };
    case "code":
      return {
        scene,
        title: "Type this on your Mac.",
        text: ["In the terminal window where you ran the command. Then press return."],
        mood: "",
      };
    case "accepted":
      return {
        scene,
        title: "The digits match.",
        text: [
          "Answer view or type on your Mac. The terminal then opens here by itself.",
        ],
        mood: "",
      };
    case "failed":
      return {
        scene,
        title: "It did not plug in.",
        text: [
          "Each link gets one try, and this one is over. No terminal was opened. Look at the terminal on your Mac for the reason.",
        ],
        mood: "",
      };
    case "busy":
      return {
        scene,
        title: "This link is taken.",
        text: [
          "Another device or tab opened it first, so this page gets no digits and no terminal.",
        ],
        mood: "",
      };
    case "revoked":
      return {
        scene,
        title: "Your Mac pulled the plug.",
        text: [
          "The command was stopped there and this screen was cleared. Run it again on your Mac for a new link.",
        ],
        mood: "Not connected",
      };
    case "returning":
      return {
        scene,
        title: "Getting your terminal back.",
        text: ["Nothing you type is sent until it is here."],
        mood: "Coming back",
      };
    case "gone":
      return {
        scene,
        title: "Could not get it back.",
        text: [losses[state.reason]],
        mood: "",
      };
    case "waiting":
      return {
        scene,
        title: "Almost plugged in.",
        text: [
          "Answer in the terminal window where you ran the command. This page opens by itself.",
          "No answer within a minute counts as no.",
        ],
        mood: "",
      };
    case "denied":
      return {
        scene,
        title: "Your Mac said no.",
        text: [
          "Someone answered no, or nobody answered within a minute. No shell was opened.",
        ],
        mood: "",
      };
    case "connected":
      if (scene === "typing") {
        return {
          scene,
          title: "Typing",
          text: ["What you type goes to your Mac."],
          mood: "Typing",
        };
      }
      return {
        scene,
        title: "Looking only",
        text: [
          holding ? "Nothing you type is sent." : "Your Mac allowed looking, not typing.",
        ],
        mood: "Looking only",
      };
    case "ended":
      return {
        scene,
        title: "The shell ended.",
        text: [`${ending(state)} Run the command again on your Mac for a new one.`],
        mood: "Shell ended",
      };
    case "left":
      return {
        scene,
        title: "You unplugged.",
        text: [
          "That stopped the command too. Run it again on your Mac when you want back in.",
        ],
        mood: "Unplugged",
      };
    case "lost":
      return { scene, ...loss(state), mood: "Not connected" };
  }
}

function sceneOf(state: PageState, holding: boolean): Scene {
  switch (state.name) {
    case "no-invite":
      return "missing";
    case "connected":
      if (state.mode === "view") return "looking";
      return holding ? "holding" : "typing";
    case "lost":
      return state.granted ? "lost" : "refused";
    default:
      return state.name;
  }
}

function ending({ code, signal }: State & { name: "ended" }): string {
  if (signal) return `It was stopped by signal ${signal}.`;
  return code === null ? "The shell stopped." : `It exited with code ${code}.`;
}

function loss({
  granted,
  reason,
}: State & { name: "lost" }): Pick<Description, "title" | "text"> {
  if (reason === "invalid") {
    return {
      title: "Disconnected to be safe.",
      text: [`The page received something it did not understand. ${again}`],
    };
  }
  return granted
    ? {
        title: "The cord came out.",
        text: [`Connection lost. This terminal is no longer live. ${again}`],
      }
    : {
        title: "This link no longer works.",
        text: [
          "It was used already, it is more than five minutes old, or the command has stopped.",
        ],
      };
}
