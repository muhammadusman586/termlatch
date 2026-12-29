import { resumeProof } from "@termlatch/protocol";

export const RECOVERY_MS = 60_000;

const DATABASE = "termlatch";
const KEYS = "keys";
const SAVED = "termlatch-terminal";
const PREPARE_MS = 1000;
const LOCK_MS = 3000;
const DATABASE_MS = 5000;
const curve = { name: "ECDSA", namedCurve: "P-256" };

type Saved = { id: string; ticket?: string; look?: boolean };
type StoredKey = { id: string; key: CryptoKey; idle?: number };

export interface Recovery {
  readonly ticket: string | undefined;
  prepare(): Promise<string | undefined>;
  reopen(): Promise<"ready" | "elsewhere" | "missing">;
  keep(ticket: string): void;
  sign(origin: string, nonce: string, seq: number | null): Promise<string>;
  forget(): void;
}

const encode = (bytes: ArrayBuffer) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");

const lockName = (id: string) => `termlatch-${id}`;

function read(): Saved | undefined {
  try {
    const saved = JSON.parse(sessionStorage.getItem(SAVED) ?? "null") as Saved | null;
    return typeof saved?.id === "string" ? saved : undefined;
  } catch {
    return undefined;
  }
}

function answer<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function database(): Promise<IDBDatabase> {
  const request = indexedDB.open(DATABASE, 1);
  request.onupgradeneeded = () =>
    request.result.createObjectStore(KEYS, { keyPath: "id" });
  return answer(request);
}

async function change<T>(act: (keys: IDBObjectStore) => Promise<T>): Promise<T> {
  const db = await database();
  try {
    const transaction = db.transaction(KEYS, "readwrite");
    const done = new Promise<void>((resolve, reject) => {
      transaction.oncomplete = () => resolve();
      transaction.onabort = () => reject(transaction.error);
    });
    const [result] = await Promise.all([act(transaction.objectStore(KEYS)), done]);
    return result;
  } finally {
    db.close();
  }
}

function within<T>(work: Promise<T>, limit: number): Promise<T | undefined> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(undefined), limit);
    const settle = (result?: T) => {
      clearTimeout(timer);
      resolve(result);
    };
    work.then(settle, () => settle());
  });
}

function lock(id: string): Promise<(() => void) | undefined> {
  return new Promise((resolve, reject) => {
    const waiting = new AbortController();
    const timer = setTimeout(() => {
      resolve(undefined);
      waiting.abort();
    }, LOCK_MS);
    const hold = () => {
      if (waiting.signal.aborted) return undefined;
      clearTimeout(timer);
      return new Promise<void>((release) => resolve(release));
    };
    navigator.locks.request(lockName(id), { signal: waiting.signal }, hold).catch(reject);
  });
}

async function expireKey(id: string): Promise<void> {
  await navigator.locks.request(lockName(id), { ifAvailable: true }, async (free) => {
    if (!free) return;
    await change(async (keys) => {
      const stored = (await answer(keys.get(id))) as StoredKey | undefined;
      if (!stored) return;
      if (stored.idle === undefined) keys.put({ ...stored, idle: Date.now() });
      else if (Date.now() - stored.idle >= RECOVERY_MS) keys.delete(id);
    });
  });
}

export async function expireKeys(): Promise<void> {
  const ids = await change((keys) => answer(keys.getAllKeys()));
  await Promise.all(ids.map((id) => expireKey(String(id))));
}

export class StoredRecovery implements Recovery {
  readonly #id: string;
  #ticket: string | undefined;
  #key: CryptoKey | undefined;
  #release: (() => void) | undefined;
  #owned: boolean;
  #look: boolean;
  #over = false;

  constructor(saved?: Saved) {
    this.#id = saved?.id ?? crypto.randomUUID();
    this.#ticket = saved?.ticket;
    this.#owned = saved === undefined;
    this.#look = saved?.look === true;
  }

  get ticket(): string | undefined {
    return this.#ticket;
  }

  async prepare(): Promise<string | undefined> {
    const key = await within(this.#create(), PREPARE_MS);
    if (!key) this.forget();
    return key;
  }

  async reopen(): Promise<"ready" | "elsewhere" | "missing"> {
    if (this.#key) return "ready";
    this.#release = await lock(this.#id).catch(() => undefined);
    if (!this.#release) return "elsewhere";
    this.#owned = true;
    const stored = change(async (keys) => {
      const found = (await answer(keys.get(this.#id))) as StoredKey | undefined;
      if (found && !this.#over) keys.put({ id: found.id, key: found.key });
      return found?.key;
    });
    this.#key = await within(stored, DATABASE_MS);
    return this.#key ? "ready" : "missing";
  }

  keep(ticket: string): void {
    if (this.#over) return;
    this.#ticket = ticket;
    this.#remember();
  }

  get look(): boolean {
    return this.#look;
  }

  set look(on: boolean) {
    if (this.#over || on === this.#look) return;
    this.#look = on;
    if (this.#ticket) this.#remember();
  }

  async sign(origin: string, nonce: string, seq: number | null): Promise<string> {
    const proof = resumeProof(origin, nonce, this.#ticket!, seq);
    return encode(
      await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, this.#key!, proof),
    );
  }

  forget(): void {
    if (this.#over) return;
    this.#over = true;
    this.#ticket = this.#key = undefined;
    this.#erase();
    const release = () => this.#release?.();
    if (!this.#owned) return release();
    void within(
      change(async (keys) => keys.delete(this.#id)),
      DATABASE_MS,
    ).then(release);
  }

  async #create(): Promise<string | undefined> {
    const { publicKey, privateKey } = await crypto.subtle.generateKey(curve, false, [
      "sign",
      "verify",
    ]);
    const raw = await crypto.subtle.exportKey("raw", publicKey);
    this.#release = await lock(this.#id);
    if (this.#over) this.#release?.();
    if (this.#over || !this.#release) return undefined;
    this.#save({ id: this.#id });
    await change(async (keys) => {
      if (!this.#over) keys.put({ id: this.#id, key: privateKey });
    });
    if (this.#over) return undefined;
    this.#key = privateKey;
    return encode(raw);
  }

  #remember(): void {
    try {
      this.#save({
        id: this.#id,
        ticket: this.#ticket!,
        ...(this.#look && { look: true }),
      });
    } catch {
      this.#erase();
    }
  }

  #save(saved: Saved): void {
    sessionStorage.setItem(SAVED, JSON.stringify(saved));
  }

  #erase(): void {
    try {
      if (read()?.id === this.#id) sessionStorage.removeItem(SAVED);
    } catch {
      return;
    }
  }
}

export function savedTerminal(): StoredRecovery | undefined {
  const saved = read();
  if (!saved) return undefined;
  const recovery = new StoredRecovery(saved);
  if (recovery.ticket) return recovery;
  recovery.forget();
  return undefined;
}
