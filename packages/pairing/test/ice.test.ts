import { expect, it } from "vitest";
import { iceSdp } from "../src/ice.ts";

function host(address: string) {
  return `a=candidate:123 1 UDP 2122260223 ${address} 50100 typ host\r\n`;
}

const local = host("127.0.0.1");
const external = host("1.1.1.1");
const mapped = external.replace(
  "typ host",
  "typ srflx raddr 192.168.1.2 rport 50300 generation 0",
);

it("keeps only loopback in local offers and refuses other addresses in local answers", () => {
  expect(iceSdp(external + local + host("phone.local"), false, "offer")).toBe(local);
  expect(iceSdp(local, false, "answer")).toBe(local);
  expect(iceSdp(local + external, false, "answer")).toBeUndefined();
});

it("keeps UDP alongside a TCP active host on loopback except in strict answers", () => {
  const tcp = "a=candidate:1 1 TCP 1518280447 127.0.0.1 9 typ host tcptype active\r\n";
  for (const mixed of [tcp + local, local + tcp]) {
    expect(iceSdp(mixed, false, "local")).toBe(local);
    expect(iceSdp(mixed, false, "offer")).toBe(local);
    expect(iceSdp(mixed, false, "answer")).toBeUndefined();
  }
});

it("removes private address metadata, mDNS and TCP before sending hosted SDP", () => {
  const raw =
    "o=- 1 2 IN IP4 192.168.1.2\r\nc=IN IP4 192.168.1.2\r\n" +
    host("phone.local") +
    host("192.168.1.2") +
    external.replace("UDP", "tcp") +
    mapped;
  const expected =
    "o=- 1 2 IN IP4 0.0.0.0\r\nc=IN IP4 0.0.0.0\r\n" +
    external.replace("typ host", "typ srflx raddr 0.0.0.0 rport 0");
  expect(iceSdp(raw, true, "local")).toBe(expected);
  expect(iceSdp(expected, true, "offer")).toBe(expected);
  expect(iceSdp(expected, true, "answer")).toBe(expected);
  expect(iceSdp(local, true, "local")).toBeUndefined();
  expect(iceSdp(host("2606:4700:4700::1111"), true, "offer")).toBe(
    host("2606:4700:4700::1111"),
  );
});

it("rejects non-public destinations without resolving hostnames", () => {
  for (const address of [
    "127.0.0.1",
    "0.0.0.0",
    "10.0.0.2",
    "100.64.0.1",
    "169.254.169.254",
    "172.16.0.3",
    "192.168.1.1",
    "192.0.0.9",
    "192.0.2.1",
    "192.31.196.1",
    "192.52.193.1",
    "192.88.99.2",
    "192.175.48.1",
    "198.18.0.1",
    "198.19.255.255",
    "198.51.100.42",
    "203.0.113.1",
    "240.0.0.1",
    "255.255.255.255",
    "64:ff9b::1",
    "100:0:0:1::1",
    "2001::1",
    "2001:2::1",
    "2001:01ff:ffff::1",
    "2001:db8::1",
    "2001:0DB8:ffff::1",
    "2620:004f:8000::1",
    "3fff::1",
    "3FFF:0fff:ffff::1",
    "5f00::1",
    "224.0.0.1",
    "256.0.0.1",
    "0177.0.0.1",
    "::",
    "::1",
    "fc00::2",
    "fe80::1",
    "::ffff:127.0.0.1",
    "2002:7f00:1::",
    "ff02::1",
    "phone.local",
    "phone.example.test",
  ]) {
    expect(iceSdp(external + host(address), true, "local")).toBe(external);
    expect(iceSdp(external + host(address), true, "offer")).toBeUndefined();
    expect(iceSdp(external + host(address), true, "answer")).toBeUndefined();
  }
});

it("allows unicast addresses outside the reserved IPv6 prefixes", () => {
  for (const address of [
    "2001:200::1",
    "2001:db9::1",
    "2620:4f:8001::1",
    "3fff:1000::1",
  ]) {
    expect(iceSdp(host(address), true, "answer")).toBe(host(address));
  }
});

it("bounds both received descriptions before filtering and refuses unsupported ICE", () => {
  for (const source of ["offer", "answer"] as const) {
    expect(iceSdp(external.repeat(32), true, source)).toBe(external.repeat(32));
    expect(iceSdp(external.repeat(33), true, source)).toBeUndefined();
    expect(iceSdp(local.repeat(33), false, source)).toBeUndefined();
    for (const bad of [
      external.replace("UDP", "tcp"),
      external.replace("UDP", "sctp"),
      external.replace("host", "relay"),
      external.replace("host", "prflx"),
      external.replace("50100", "65536"),
      external.replace("50100", "0"),
      external.replace(" 1 UDP", " 2 UDP"),
      external.replace("2122260223", "9999999999"),
      external.replace("candidate", "Candidate"),
      external.replace("a=", " a="),
      external.replace("candidate", "remote-candidates"),
      external.replace("UDP", "UDP\t"),
      external.replace("host", "host x " + "z".repeat(512)),
    ])
      expect(iceSdp(external + bad, true, source)).toBeUndefined();
  }
});
