const best = { window: "dark", cord: "light", cells: "light" };
const labels = {
  live: "typing",
  look: "looking only",
  wait: "waiting for a yes",
  lost: "connection lost",
  start: "start page",
};
const saved = new URLSearchParams(location.hash.slice(1));
const pick = {
  screen: saved.get("screen") in labels ? saved.get("screen") : "live",
  theme: ["dark", "light"].includes(saved.get("theme")) ? saved.get("theme") : "best",
};

for (const article of document.querySelectorAll("article")) {
  article.insertAdjacentHTML(
    "beforeend",
    `<div class="shots"><a><img /><span>Open on desktop</span></a><a><img /><span>Open in a phone</span></a></div>`,
  );
}

function draw() {
  for (const article of document.querySelectorAll("article")) {
    const { name } = article.dataset;
    const theme = pick.theme === "best" ? best[name] : pick.theme;
    const title = article.querySelector("h2").firstChild.textContent.trim();
    const [wide, small] = article.querySelectorAll("a");
    const query = `screen=${pick.screen}&theme=${theme}`;
    wide.href = `${name}/?${query}`;
    small.href = `phone.html?look=${name}&${query}`;
    for (const [link, device] of [
      [wide, "desktop"],
      [small, "phone"],
    ]) {
      const image = link.querySelector("img");
      image.src = `shots/${name}-${pick.screen}-${device}-${theme}.webp`;
      image.alt = `${title}, ${labels[pick.screen]}, ${device}`;
    }
  }
  for (const button of document.querySelectorAll("nav button")) {
    const [key, value] = Object.entries(button.dataset)[0];
    button.setAttribute("aria-pressed", String(pick[key] === value));
  }
  history.replaceState(null, "", `#${new URLSearchParams(pick)}`);
}

document.querySelector("nav").addEventListener("click", (event) => {
  const button = event.target.closest("button");
  if (!button) return;
  Object.assign(pick, button.dataset);
  draw();
});
draw();
