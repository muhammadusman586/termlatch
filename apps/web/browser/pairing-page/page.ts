import { firstLink } from "../../src/link.js";
import "@xterm/xterm/css/xterm.css";
import { Pairing, type PairingState } from "../../src/pairing.js";
import { createTerminal } from "../../src/terminal.js";

declare global {
  interface Window {
    states: PairingState[];
    pairing: Pairing | undefined;
    received: number;
  }
}

window.states = [];
window.received = 0;
if (firstLink?.kind === "pairing") {
  const view = createTerminal(document.getElementById("terminal")!, (data) =>
    window.pairing?.type(data),
  );
  window.pairing = new Pairing({
    connect: firstLink.connect,
    screen: {
      write: (data, done) => {
        window.received += data.byteLength;
        view.write(data, done);
      },
      resize: view.resize,
    },
    onState: (state) => {
      window.states.push(state);
      if (state.name !== "connected") return view.use("done");
      view.open();
      view.use(state.mode);
    },
    onGap: () => {},
    onRefused: () => {},
  });
}
