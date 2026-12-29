import { expect, type Page } from "@playwright/test";
import {
  allowDrops,
  beforeGrants,
  drop,
  holdAcks,
  kept,
  release,
  run,
  shows,
  test,
} from "./local.js";
import { join, paste, rows, scene, status } from "./setup.js";

const nothing = { tab: 0, keys: [], extractable: false };
const forgotten = (page: Page) => expect.poll(() => kept(page)).toEqual(nothing);
const connections = (page: Page) => page.evaluate(() => window.sockets.length);
const acked = (page: Page) => page.waitForTimeout(300);

test("comes back after a reload and types", async ({ page, local }) => {
  const agent = await local("type");
  await page.goto(agent.link);
  await shows(page, "typing");
  await run(page, "printf '\\033[1;31mred\\033[0m-%s\\n' $((6*7))");
  await expect(rows(page)).toContainText("red-42");
  for (const word of ["first", "second"]) {
    await page.reload();
    await shows(page, "typing");
    await expect(rows(page)).toContainText("red-42");
    await run(page, `echo ${word}-$((6*7))`);
    await expect(rows(page)).toContainText(`${word}-42`);
    expect(await beforeGrants(page)).toEqual([]);
  }
  expect(agent.stopped()).toBe(false);
});

test("comes back to looking only after a reload", async ({ page, local }) => {
  const agent = await local("view");
  await page.goto(agent.link);
  await shows(page, "looking");
  await expect(rows(page)).toContainText("ready>");
  await page.reload();
  await shows(page, "looking");
  await expect(rows(page)).toContainText("ready>");
  await run(page, "touch viewer");
  await acked(page);
  expect(await page.evaluate(() => window.sent.some((item) => +item > 0))).toBe(false);
});

test("stays on Look after a reload when the person chose it", async ({ page, local }) => {
  const agent = await local("type");
  await page.goto(agent.link);
  await shows(page, "typing");
  await expect(rows(page)).toContainText("ready>");
  await page.locator("#look").click();
  await shows(page, "holding");
  for (let i = 0; i < 2; i += 1) {
    await page.reload();
    await shows(page, "holding");
    await run(page, "touch stray");
    await expect(page.locator("#note")).toContainText("Plug into Type first");
  }
  await acked(page);
  expect(agent.read("stray")).toBe("");
  expect(await page.evaluate(() => window.sent.some((item) => +item > 0))).toBe(false);
  await page.locator("#type").click();
  await shows(page, "typing");
  await page.reload();
  await shows(page, "typing");
  await run(page, "echo typed-$((6*7)) | tee typed");
  await expect.poll(() => agent.read("typed")).toBe("typed-42\n");
  await page.locator("#look").click();
  await shows(page, "holding");
  await page.locator("#ask").click();
  await page.locator("#leave").click();
  await shows(page, "left");
  await forgotten(page);
});

test("comes back after leaving the page for a moment", async ({ page, local }) => {
  const agent = await local("type");
  await page.goto(agent.link);
  await shows(page, "typing");
  await run(page, "echo before-$((6*7))");
  await expect(rows(page)).toContainText("before-42");
  await page.goto("about:blank");
  await page.waitForTimeout(500);
  await page.goBack();
  await shows(page, "typing");
  await expect(rows(page)).toContainText("before-42");
});

test("carries on after a dropped connection", async ({ page, local }) => {
  const agent = await local("type");
  await page.goto(agent.link);
  await shows(page, "typing");
  await run(page, "echo before-$((6*7))");
  await expect(rows(page)).toContainText("before-42");
  await acked(page);
  await page.locator(".xterm").evaluate((node) => node.setAttribute("data-same", ""));
  await run(page, "sleep 1; echo meanwhile-$((6*7))");
  await acked(page);
  await drop(page);
  await expect.poll(() => connections(page)).toBe(2);
  await shows(page, "typing");
  await expect(rows(page)).toContainText("meanwhile-42");
  await run(page, "echo after-$((6*7))");
  await expect(rows(page)).toContainText("after-42");
  await expect(rows(page)).toContainText("before-42");
  await expect(page.locator(".xterm")).toHaveAttribute("data-same", "");
  expect(await beforeGrants(page)).toEqual([]);
});

for (const how of ["a drop", "a reload"]) {
  test(`shows looking only when the Mac changed it during ${how}`, async ({
    page,
    agent,
    origin,
    problems,
  }) => {
    const ticket = (letter: string) => letter.repeat(42) + "A";
    await join(page, agent, origin);
    agent.grant("type");
    agent.send({ t: "ticket", ticket: ticket("a") });
    await shows(page, "typing");
    await expect
      .poll(() => page.evaluate(() => sessionStorage.getItem("termlatch-terminal")))
      .toContain("ticket");
    await page.locator("#look").click();
    await shows(page, "holding");
    if (how === "a drop") agent.socket!.terminate();
    else await page.reload();
    await expect.poll(() => agent.of("resume").length).toBe(1);
    agent.send({ t: "challenge", nonce: ticket("n") });
    await expect.poll(() => agent.of("proof").length).toBe(1);
    agent.send({ t: "ticket", ticket: ticket("b") });
    agent.send({ t: "replay", epoch: 2, seq: 0, through: 0, cols: 80, rows: 24 });
    await expect
      .poll(() => agent.of("ack").at(-1))
      .toEqual({ t: "ack", epoch: 2, seq: 0 });
    agent.grant("view", 3);
    await shows(page, "looking");
    await expect(page.locator("#type")).toHaveAttribute("aria-disabled", "true");
    await page.keyboard.type("x");
    await expect(page.locator("#note")).toContainText("Your Mac allowed looking only");
    expect(agent.input).toBe("");
    allowDrops(problems);
  });
}

test("leaves the ticket to the new page while a reload is slow", async ({
  page,
  agent,
  origin,
  problems,
}) => {
  await join(page, agent, origin);
  agent.grant("type");
  agent.send({ t: "ticket", ticket: "a".repeat(42) + "A" });
  await shows(page, "typing");
  await page.waitForTimeout(300);
  await page.route(origin, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    await route.continue();
  });
  await page.reload();
  await expect.poll(() => agent.of("resume").length).toBe(1);
  await page.waitForTimeout(300);
  expect(agent.of("resume")).toEqual([
    { t: "resume", v: 1, ticket: "a".repeat(42) + "A", seq: null },
  ]);
  agent.socket!.terminate();
  allowDrops(problems);
});

test("draws everything again when an ack was lost", async ({ page, local }) => {
  const agent = await local("type");
  await page.goto(agent.link);
  await shows(page, "typing");
  await expect(rows(page)).toContainText("ready>");
  await acked(page);
  await page.locator(".xterm").evaluate((node) => node.setAttribute("data-same", ""));
  await page.evaluate(() => {
    const socket = window.sockets[0]!;
    const send = socket.send.bind(socket);
    socket.send = (data) => {
      if (typeof data !== "string" || !data.includes('"ack"')) send(data);
    };
  });
  await run(page, "echo unheard-$((6*7))");
  await expect(rows(page)).toContainText("unheard-42");
  await acked(page);
  await drop(page);
  await expect.poll(() => connections(page)).toBe(3);
  await shows(page, "typing");
  await expect(rows(page)).toContainText("unheard-42");
  await expect(page.locator(".xterm")).toHaveCount(1);
  await expect(page.locator(".xterm")).not.toHaveAttribute("data-same", "");
  expect((await rows(page).innerText()).split("unheard-42")).toHaveLength(2);
});

test("answers a terminal query once, not again during the replay", async ({
  page,
  local,
}) => {
  const agent = await local("type");
  await page.goto(agent.link);
  await shows(page, "typing");
  await run(page, "stty raw -echo; printf '\\033[2J\\033[H\\033[6n'; cat > got");
  await expect.poll(() => agent.read("got")).toBe("\u001b[1;1R");
  for (let i = 0; i < 2; i += 1) {
    await page.reload();
    await shows(page, "typing");
    await acked(page);
    expect(await beforeGrants(page)).toEqual([]);
  }
  expect(agent.read("got")).toBe("\u001b[1;1R");
  await page.keyboard.type("x");
  await expect.poll(() => agent.read("got")).toBe("\u001b[1;1Rx");
});

test("sends nothing typed or pasted during the replay", async ({ page, local }) => {
  const agent = await local("type");
  await page.goto(agent.link);
  await shows(page, "typing");
  await run(page, "head -c 1000000 /dev/zero | tr '\\0' 'a'; echo; echo done-$((6*7))");
  await expect(rows(page)).toContainText("done-42", { timeout: 30_000 });
  await run(page, "stty raw -echo; echo waiting; cat > got");
  await expect(rows(page)).toContainText("waiting");
  await acked(page);
  await holdAcks(page);
  await page.reload();
  await shows(page, "returning");
  await expect(status(page)).toContainText("Getting your terminal back.");
  await expect(page.locator("#note")).toContainText("Nothing you type is sent");
  await expect(page.locator("#ask")).toBeHidden();
  await page.keyboard.type("early");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Control+c");
  await paste(page, "pasted");
  await release(page);
  await shows(page, "typing");
  await acked(page);
  expect(await beforeGrants(page)).toEqual([]);
  expect(agent.read("got")).toBe("");
  await page.keyboard.type("x");
  await expect.poll(() => agent.read("got")).toBe("x");
});

const ticketKept = (page: Page) =>
  expect
    .poll(() => page.evaluate(() => sessionStorage.getItem("termlatch-terminal")))
    .toContain("ticket");

test("a copied tab cannot take the terminal or its key", async ({ page, local }) => {
  test.slow();
  const agent = await local("type");
  await page.goto(agent.link);
  await shows(page, "typing");
  await ticketKept(page);
  const opened = page.waitForEvent("popup");
  await page.evaluate(() => void window.open(location.href));
  const copy = await opened;
  await expect(scene(copy)).toHaveAttribute("data-scene", "gone", { timeout: 60_000 });
  await expect(status(copy)).toContainText("open in another tab");
  await run(page, "echo still-$((6*7))");
  await expect(rows(page)).toContainText("still-42");
  await copy.close();
  await page.reload();
  await shows(page, "typing");
  await expect(rows(page)).toContainText("still-42");
});

test("a ticket cannot be used after it was replaced", async ({ page, local }) => {
  const agent = await local("type");
  await page.goto(agent.link);
  await shows(page, "typing");
  await expect.poll(() => page.evaluate(() => sessionStorage.length)).toBe(1);
  await ticketKept(page);
  const old = await page.evaluate(() => sessionStorage.getItem("termlatch-terminal")!);
  await page.reload();
  await shows(page, "typing");
  await page.goto("about:blank");
  await page.goto(new URL("/favicon.svg", agent.link).href);
  await page.evaluate(
    (value) => sessionStorage.setItem("termlatch-terminal", value),
    old,
  );
  await page.goto(new URL("/", agent.link).href);
  await shows(page, "gone");
  await expect(page.locator("#headline")).toHaveText("Could not get it back.");
  await expect(status(page)).toContainText("Your Mac did not let this one in.");
  await forgotten(page);
});

test("disconnecting stops the shell at once and clears both records", async ({
  page,
  local,
}) => {
  const agent = await local("type");
  await page.goto(agent.link);
  await shows(page, "typing");
  await page.reload();
  await shows(page, "typing");
  expect(await kept(page)).toMatchObject({ tab: 1, extractable: false });
  await page.locator("#ask").click();
  await page.locator("#leave").click();
  await shows(page, "left");
  await agent.finished;
  await forgotten(page);
});

test("clears both records when the shell exits", async ({ page, local }) => {
  const agent = await local("type");
  await page.goto(agent.link);
  await shows(page, "typing");
  await run(page, "exit 3");
  await shows(page, "ended");
  await forgotten(page);
});

test("clears both records when the Mac stops it", async ({ page, local }) => {
  const agent = await local("type");
  await page.goto(agent.link);
  await shows(page, "typing");
  agent.stop();
  await shows(page, "returning");
  await shows(page, "lost");
  await forgotten(page);
});

test("clears both records on a denial", async ({ page, agent, origin, problems }) => {
  await join(page, agent, origin);
  expect((await kept(page)).keys).toHaveLength(1);
  agent.send({ t: "denied" });
  await shows(page, "denied");
  await forgotten(page);
  allowDrops(problems);
});

test("keeps the ticket and the key to itself", async ({ page, local }) => {
  const logs: string[] = [];
  page.on("console", (message) => logs.push(message.text()));
  page.on("request", (request) => logs.push(request.url()));
  const agent = await local("type");
  await page.goto(agent.link);
  await shows(page, "typing");
  await page.reload();
  await shows(page, "typing");
  const { id, ticket } = JSON.parse(
    await page.evaluate(() => sessionStorage.getItem("termlatch-terminal")!),
  ) as { id: string; ticket: string };
  expect(ticket).toHaveLength(43);
  const seen = [...logs, page.url(), await page.title(), await page.content()].join();
  for (const secret of [ticket, id]) expect(seen).not.toContain(secret);
  expect(await page.evaluate(() => [{ ...localStorage }, document.cookie])).toEqual([
    {},
    "",
  ]);
});

const blocks: [string, () => void][] = [
  [
    "sessionStorage is blocked",
    () =>
      Object.defineProperty(window, "sessionStorage", {
        get() {
          throw new DOMException("blocked", "SecurityError");
        },
      }),
  ],
  [
    "IndexedDB is blocked",
    () => {
      IDBFactory.prototype.open = () => {
        throw new DOMException("blocked", "SecurityError");
      };
    },
  ],
  [
    "IndexedDB never answers",
    () => {
      IDBFactory.prototype.open = () => new EventTarget() as IDBOpenDBRequest;
    },
  ],
];
for (const [name, block] of blocks) {
  test(`works without recovery when ${name}`, async ({ page, local }) => {
    await page.addInitScript(block);
    const agent = await local("type");
    await page.goto(agent.link);
    await shows(page, "typing");
    await run(page, "echo works-$((6*7))");
    await expect(rows(page)).toContainText("works-42");
    expect(await page.evaluate(() => window.sent.join())).not.toContain("resumeKey");
    await drop(page);
    await shows(page, "lost");
    await agent.finished;
  });
}

test("says when a reload would lose the terminal", async ({ page, local }) => {
  const agent = await local("type");
  await page.goto(agent.link);
  await shows(page, "typing");
  await expect(page.locator("#fragile")).toBeHidden();
  await run(page, "head -c 9000000 /dev/zero | tr '\\0' 'a'; echo; echo done-$((6*7))");
  await expect(rows(page)).toContainText("done-42", { timeout: 30_000 });
  await expect(page.locator("#fragile")).toHaveText("Do not reload");
  await expect(page.locator("#fragile")).toBeVisible();
  await expect(page.locator(".xterm-helper-textarea")).toBeFocused();
  await acked(page);
  await page.evaluate(() => (window.cuts = 1));
  await drop(page);
  await expect.poll(() => connections(page)).toBe(3);
  await shows(page, "typing");
  await run(page, "echo after-$((6*7))");
  await expect(rows(page)).toContainText("after-42");
  await expect(page.locator("#fragile")).toBeVisible();
  await page.reload();
  await shows(page, "gone");
  await expect(status(page)).toContainText("printed too much");
  await forgotten(page);
});

test("deletes keys that nobody came back for", async ({ page, local }) => {
  const agent = await local("type");
  await page.goto(new URL("/", agent.link).href);
  await kept(page);
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve) => {
      const request = indexedDB.open("termlatch", 1);
      request.onsuccess = () => resolve(request.result);
    });
    const keys = db.transaction("keys", "readwrite").objectStore("keys");
    keys.put({ id: "old", idle: Date.now() - 60_000 });
    keys.put({ id: "recent", idle: Date.now() - 30_000 });
    keys.put({ id: "new" });
    await new Promise((resolve) => (keys.transaction.oncomplete = resolve));
    db.close();
  });
  await page.goto("about:blank");
  await page.goto(agent.link);
  await shows(page, "typing");
  await expect.poll(async () => (await kept(page)).keys).not.toContain("old");
  expect((await kept(page)).keys).toEqual(expect.arrayContaining(["recent", "new"]));
});
