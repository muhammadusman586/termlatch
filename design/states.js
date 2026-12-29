const groups = [
  [
    "Now: the page on the same Mac",
    [
      ["connecting", "Connecting", "For a moment, while the page reaches the command."],
      [
        "wait",
        "Waiting",
        "The Mac asks for type or view. The plug hovers under the port.",
      ],
      ["denied", "Denied", "The answer was no, or nobody answered. The port is shut."],
      [
        "refused",
        "Link used or expired",
        "The page connected, but the Mac hung up. The cord falls short.",
      ],
      [
        "nolink",
        "Link missing",
        "The page opened or reloaded without its link. Only the plug shows.",
      ],
      ["live", "Typing", "Plugged into Type."],
      [
        "held",
        "Looking, by choice",
        "The Mac allowed typing and you moved the plug to Look. Type stays open.",
      ],
      [
        "look",
        "Looking, set by the Mac",
        "The Mac allowed viewing only. The size is fixed and Type is shut.",
      ],
      [
        "asking",
        "Disconnect, are you sure?",
        "Pulling the plug or pressing Disconnect asks once.",
      ],
      [
        "note",
        "Typing while only looking",
        "The page says why nothing happened, then the line goes away.",
      ],
      ["ended", "Shell ended", "The last screen stays. The plug lies by the ports."],
      ["left", "You disconnected", "The last screen stays."],
      ["lost", "Connection lost", "The last screen stays. The plug is pulled far back."],
    ],
  ],
  [
    "Later: phone pairing and reconnecting",
    [
      ["start", "Start page", "With the QR code and phone pairing, M1."],
      ["wait-later", "Waiting for a phone", "The Mac names the device, M1."],
      ["lost-later", "Reconnecting", "For 60 seconds the plug can go back in, M2."],
    ],
  ],
];
const query = {
  asking: "screen=live&ask",
  note: "screen=look&note",
  "wait-later": "screen=wait&when=later",
  "lost-later": "screen=lost&when=later",
};
const main = document.querySelector("main");
let theme = location.hash === "#dark" ? "dark" : "light";

for (const [title, states] of groups) {
  main.insertAdjacentHTML("beforeend", `<h2>${title}</h2><div class="board"></div>`);
  for (const [name, label, about] of states) {
    main.lastElementChild.insertAdjacentHTML(
      "beforeend",
      `<article data-name="${name}"><h3>${label}</h3><p>${about}</p><div class="shots"><a><img loading="lazy" alt="${label}, desktop" /></a><a><img loading="lazy" alt="${label}, phone" /></a></div></article>`,
    );
  }
}

function draw() {
  for (const article of document.querySelectorAll("article")) {
    const { name } = article.dataset;
    const link = `${query[name] ?? `screen=${name}`}&theme=${theme}`;
    const [wide, small] = article.querySelectorAll("a");
    wide.href = `cord/?${link}`;
    small.href = `phone.html?look=cord&${link}`;
    wide.firstChild.src = `cord/shots/${name}-desktop-${theme}.webp`;
    small.firstChild.src = `cord/shots/${name}-phone-${theme}.webp`;
  }
  for (const button of document.querySelectorAll("nav button")) {
    button.setAttribute("aria-pressed", String(button.dataset.theme === theme));
  }
  history.replaceState(null, "", `#${theme}`);
}

document.querySelector("nav").addEventListener("click", (event) => {
  const button = event.target.closest("button");
  if (!button) return;
  theme = button.dataset.theme;
  draw();
});
draw();
