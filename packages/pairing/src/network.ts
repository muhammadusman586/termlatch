export const STUN_SERVER = "stun:stun.cloudflare.com:3478";

export function pageNetwork(origin: string) {
  const local = /^http:\/\/127\.0\.0\.1:\d+$/.test(origin);
  if (!URL.canParse(origin)) throw Error("Invalid pairing origin");
  const url = new URL(origin);
  if (url.origin !== origin || url.port === "0") throw Error("Invalid pairing origin");
  if (!local) {
    const labels = url.hostname.split(".");
    if (
      url.protocol !== "https:" ||
      url.hostname.length > 253 ||
      labels.length < 2 ||
      !labels.every((label) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)) ||
      /^\d+$/.test(labels.at(-1)!)
    )
      throw Error("Invalid hosted origin");
  }
  return {
    hosted: !local,
    signal: (local ? "ws://" : "wss://") + url.host + "/signal",
  };
}

export function macNetwork(origin: string, pinned?: string) {
  const network = pageNetwork(origin);
  if (network.hosted ? origin !== pinned : pinned !== undefined)
    throw Error("Pairing origin not allowed");
  return network;
}
