import type { State } from "./session.js";

export type Description = { title: string; detail: string };

const again = "Run the command again for a new link.";

export function describe(state: State | { name: "no-invite" }): Description {
  switch (state.name) {
    case "no-invite":
      return {
        title: "No link",
        detail: `Open the full link printed by the command. Each link works once. ${again}`,
      };
    case "connecting":
      return { title: "Connecting", detail: "Reaching your terminal." };
    case "waiting":
      return {
        title: "Waiting for approval",
        detail: "Allow this browser in the terminal where you ran the command.",
      };
    case "denied":
      return { title: "Not allowed", detail: `This request was denied. ${again}` };
    case "connected":
      return state.mode === "type"
        ? { title: "Connected", detail: "You can type." }
        : { title: "Connected, view only", detail: "You can watch but not type." };
    case "ended":
      return { title: "Ended", detail: `${ending(state)} ${again}` };
    case "lost":
      return { title: "Connection lost", detail: `${loss(state)} ${again}` };
  }
}

function ending({ code, signal }: State & { name: "ended" }): string {
  if (signal) return `The shell was stopped by signal ${signal}.`;
  return code === null ? "The shell stopped." : `The shell exited with code ${code}.`;
}

function loss({ granted, reason }: State & { name: "lost" }): string {
  if (reason === "invalid") {
    return "The page received something it did not understand and disconnected.";
  }
  return granted
    ? "This terminal is no longer live."
    : "The command may have stopped, or the link was already used or has expired.";
}
