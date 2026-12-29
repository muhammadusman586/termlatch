import type { State } from "./session.js";

export type Scene =
  | "connecting"
  | "waiting"
  | "denied"
  | "refused"
  | "missing"
  | "typing"
  | "holding"
  | "looking"
  | "ended"
  | "left"
  | "lost";

export type Description = {
  scene: Scene;
  title: string;
  text: string[];
  mood: string;
};

const again = "Run the command again on your Mac for a new link.";

export function describe(
  state: State | { name: "no-invite" },
  holding = false,
): Description {
  const scene = sceneOf(state, holding);
  switch (state.name) {
    case "no-invite":
      return {
        scene,
        title: "The link is missing.",
        text: [
          "Open the full link your Mac printed. Reloading this page drops it, because each link works once.",
        ],
        mood: "",
      };
    case "connecting":
      return {
        scene,
        title: "Reaching your Mac.",
        text: [
          "If this takes more than a few seconds, check that the command is still running.",
        ],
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

function sceneOf(state: State | { name: "no-invite" }, holding: boolean): Scene {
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
