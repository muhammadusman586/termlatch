import { go, one, onScreen, root } from "../shared/core.js";

const query = new URLSearchParams(location.search);
const parts = ["reach", "code", "choose", "failed", "busy", "revoked"];
const shut = ["code", "failed"];
let digits = /^\d{4}$/.test(query.get("code")) ? query.get("code") : "0472";

function fill() {
  const caps = one(".caps");
  const on = root.dataset.screen === "code";
  caps.replaceChildren(
    ...[...(on ? digits : "")].map((digit) =>
      Object.assign(document.createElement("b"), { textContent: digit }),
    ),
  );
  if (on) caps.setAttribute("aria-label", `Your digits: ${[...digits].join(" ")}`);
  else caps.removeAttribute("aria-label");
}

root.toggleAttribute(
  "data-pair",
  query.has("pair") || parts.includes(query.get("screen")),
);

onScreen((next) => {
  if (parts.includes(next)) root.dataset.pair = "";
  one('[data-port="wait"]').classList.toggle("shut", shut.includes(next));
  fill();
  if (parent !== window) parent.postMessage({ screen: next }, location.origin);
});

addEventListener("message", ({ origin, data }) => {
  if (origin !== location.origin) return;
  if (/^\d{4}$/.test(data.digits)) digits = data.digits;
  if (data.theme) {
    root.dataset.theme = data.theme;
    dispatchEvent(new Event("themechange"));
  }
  if (data.screen) go(data.screen);
});
