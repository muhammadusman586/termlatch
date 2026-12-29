import { calm, one } from "./stage.js";

type Tint = "dim" | "green" | "red" | "violet";
type Span = string | [text: string, tint: Tint];
type Row = Span[];

export type PretendShell = {
  wake(first: string): Promise<void>;
  sleep(): void;
  focus(): void;
};

const PROMPT = "~/code/harbor % ";
const PRETEND = "This shell is pretend. It runs in this page and reaches nothing.";

const files = new Map<string, Row[]>([
  [
    "notes.txt",
    [["The build is still running on the Mac."], ["Look at the queue test."]],
  ],
  [
    "queue.ts",
    [
      ["export async function send(job: Job) {"],
      ["  for (let turn = 0; turn < limit; turn++) {"],
      ["    if (await deliver(job)) return;"],
      ["    await wait(2 ** turn * 250);"],
      ["  }"],
      ["}"],
    ],
  ],
]);

const tests: Row[] = [
  [],
  [[" RUN ", "violet"], " ~/code/harbor"],
  [],
  [[" ✓ ", "green"], "clock.test.ts (6 tests)"],
  [[" ✓ ", "green"], "store.test.ts (21 tests)"],
  [[" ✓ ", "green"], "queue.test.ts (14 tests)"],
  [],
  [" Tests  ", ["41 passed", "green"]],
];

const commands = new Map<string, Row[]>([
  ["help", [[PRETEND], ["Try: ls, cat notes.txt, git status, pnpm test, clear, exit"]]],
  ["ls", [["notes.txt  package.json  queue.ts  test"]]],
  ["pwd", [["/Users/you/code/harbor"]]],
  ["whoami", [["you"]]],
  [
    "git status",
    [
      ["On branch retry-queue"],
      ["Changes not staged for commit:"],
      [["  modified:   queue.ts", "red"]],
      [["  modified:   test/queue.test.ts", "red"]],
    ],
  ],
  ["pnpm test", tests],
]);

function answer(line: string): Row[] {
  if (line.startsWith("echo ")) return [[line.slice(5)]];
  const [, name] = line.match(/^cat (?:\.\/)?(\S+)$/) ?? [];
  if (name) return files.get(name) ?? [[`cat: ${name}: No such file`]];
  return (
    commands.get(line) ?? [
      [`zsh: command not found: ${line.split(" ")[0]}`],
      ["This shell is pretend. Type help for what it knows."],
    ]
  );
}

function render(row: Row): HTMLElement {
  const node = document.createElement("div");
  if (!row.length) node.textContent = " ";
  for (const part of row) {
    const [text, tint] = typeof part === "string" ? [part] : part;
    const span = document.createElement("span");
    if (tint) span.className = tint;
    span.textContent = text;
    node.append(span);
  }
  return node;
}

export function createShell(
  root: HTMLElement,
  { onExit }: { onExit: () => void },
): PretendShell {
  const log = one(".log", root);
  const form = one("form", root);
  const input = one<HTMLInputElement>("input", root);
  const shell = one(".shell", root);
  const past: string[] = [];
  let turn = 0;
  let back = 0;
  let touched = false;

  const print = (row: Row) => {
    log.append(render(row));
    shell.scrollTop = shell.scrollHeight;
  };
  const wait = (time: number) =>
    new Promise<void>((done) => setTimeout(done, calm() ? 0 : time));
  const focus = () => input.focus({ preventScroll: true });

  async function run(text: string): Promise<void> {
    const line = text.trim();
    const now = ++turn;
    print([[PROMPT, "dim"], text]);
    input.value = "";
    if (!line) return;
    past.push(line);
    back = past.length;
    if (line === "exit") return onExit();
    if (line === "clear") return log.replaceChildren();
    const rows = answer(line);
    for (const row of rows) {
      if (now !== turn) return;
      print(row);
      if (rows === tests) await wait(130);
    }
  }

  async function wake(first: string): Promise<void> {
    const now = ++turn;
    root.dataset.awake = "";
    shell.inert = false;
    touched = false;
    log.replaceChildren();
    print([[PRETEND, "dim"]]);
    await wait(700);
    for (let i = 1; i <= first.length; i++) {
      if (now !== turn || touched) return;
      input.value = first.slice(0, i);
      await wait(55);
    }
    await wait(260);
    if (now === turn && input.value === first) await run(first);
  }

  function sleep(): void {
    turn++;
    delete root.dataset.awake;
    shell.inert = true;
    input.value = "";
  }

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    void run(input.value);
  });
  input.addEventListener("input", () => (touched = true));
  input.addEventListener("keydown", (event) => {
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    event.preventDefault();
    back = Math.max(0, Math.min(past.length, back + (event.key === "ArrowUp" ? -1 : 1)));
    input.value = past[back] ?? "";
  });
  root.addEventListener("click", ({ target }) => {
    if (!(target instanceof Element)) return;
    const command = target.closest<HTMLElement>("[data-run]")?.dataset.run;
    if (command) return void run(command);
    if (target.closest(".shell") && !String(getSelection())) focus();
  });

  sleep();
  return { wake, sleep, focus };
}
