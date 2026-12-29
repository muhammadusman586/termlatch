import { recordSchema, returnFrame, type ReturnRecord } from "@termlatch/protocol";
import { digest, signingKey, verifier } from "./transcript.ts";

const slot = "termlatch-phone-v1";
type Key = { key: CryptoKey; expires: number };
async function keys(phone: string, action: "load" | "delete" | CryptoKey) {
  const request = indexedDB.open(slot, 1);
  request.onupgradeneeded = () => request.result.createObjectStore("keys");
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  });
  try {
    return await new Promise<CryptoKey | undefined>((resolve, reject) => {
      const tx = db.transaction("keys", "readwrite");
      const store = tx.objectStore("keys");
      let result: CryptoKey | undefined;
      tx.oncomplete = () => resolve(result);
      tx.onabort = () => reject(tx.error);
      const scan = store.openCursor();
      scan.onsuccess = () => {
        const cursor = scan.result;
        if (!cursor) return;
        if ((cursor.value as Key).expires <= Date.now()) cursor.delete();
        cursor.continue();
      };
      if (action === "delete") {
        store.delete(phone);
        return;
      }
      const get = store.get(phone);
      get.onsuccess = () => {
        const entry = get.result as Key | undefined;
        result =
          action === "load"
            ? entry && entry.expires > Date.now()
              ? entry.key
              : undefined
            : action;
        if (result) store.put({ key: result, expires: Date.now() + 180000 }, phone);
      };
    });
  } finally {
    db.close();
  }
}
export function savedPhone() {
  const raw = sessionStorage.getItem(slot);
  if (!raw) return;
  const record = recordSchema.parse(JSON.parse(raw));
  if (JSON.stringify(record) !== raw || record.origin !== location.origin)
    throw Error("Invalid return record");
  return record;
}
export async function loadKey(phone: string) {
  const key = await keys(phone, "load");
  if (!key || key.extractable || key.type !== "private")
    throw Error("Missing signing key");
  return key;
}
export function forget(record: ReturnRecord) {
  try {
    if (savedPhone()?.ticket === record.ticket) sessionStorage.removeItem(slot);
  } catch {
    return;
  } finally {
    void keys(record.phone, "delete").catch(() => {});
  }
}
export async function prepareKey() {
  const pair = await signingKey();
  await keys(pair.publicKey, pair.key);
  await loadKey(pair.publicKey);
  return pair.publicKey;
}
export async function save(record: ReturnRecord, live: () => boolean) {
  if (record.origin !== location.origin) throw Error("Wrong origin");
  await verifier(record.mac);
  await loadKey(record.phone);
  const receipt = returnFrame({
    v: 1,
    t: "saved",
    id: record.id,
    generation: record.generation,
    digest: await digest(record),
  });
  if (!live()) throw Error("Channel closed");
  sessionStorage.setItem(slot, JSON.stringify(record));
  return receipt;
}
