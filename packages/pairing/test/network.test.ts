import { expect, it } from "vitest";
import { macNetwork, pageNetwork } from "../src/network.ts";

const local = "http://127.0.0.1:51321";
const site = "https://phone.example.test";

it("keeps loopback as the only default and pins one HTTPS origin when enabled", () => {
  expect(macNetwork(local)).toEqual({
    hosted: false,
    signal: "ws://127.0.0.1:51321/signal",
  });
  expect(() => macNetwork(site)).toThrow();
  expect(() => macNetwork(local, site)).toThrow();
  expect(() => macNetwork(site + ":444", site)).toThrow();
  expect(() => macNetwork(site + ".elsewhere.test", site)).toThrow();
  expect(macNetwork(site, site)).toEqual({
    hosted: true,
    signal: "wss://phone.example.test/signal",
  });
  expect(pageNetwork(site + ":8443").signal).toBe("wss://phone.example.test:8443/signal");
});

it("rejects noncanonical origins on both sides even if configured", () => {
  for (const value of [
    "",
    "http://phone.example.test",
    "http://localhost:3000",
    "http://127.1:3000",
    "https://*.example.test",
    "https://x@y.example.test",
    "https://u:p@phone.example.test",
    "https://127.0.0.1",
    "https://phone.example.test.",
    "https://PHONE.example.test",
    site + "/",
    site + "/signal",
    site + "?x",
    site + "#",
    site + ":443",
    site + ":0",
    site + ":99999",
    site + "\n",
  ]) {
    expect(() => macNetwork(value, value)).toThrow();
    expect(() => pageNetwork(value)).toThrow();
  }
});
