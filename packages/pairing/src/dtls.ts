export function fingerprint(sdp: string) {
  if (/\r(?!\n)|(?<!\r)\n/.test(sdp)) return;
  const lines = sdp.split("\r\n");
  const fingerprints = lines.filter((line) => /^a=fingerprint:/i.test(line));
  const media = lines.filter((line) => line.startsWith("m="));
  if (
    media.length !== 1 ||
    !/^m=application \d+ UDP\/DTLS\/SCTP webrtc-datachannel$/.test(media[0]!) ||
    fingerprints.length !== 1 ||
    sdp.includes("\0")
  )
    return;
  return /^a=fingerprint:sha-256 ((?:[a-f0-9]{2}:){31}[a-f0-9]{2})$/i
    .exec(fingerprints[0]!)?.[1]
    ?.toUpperCase();
}

export function matches(expected: string, algorithm: string, value: string) {
  return algorithm.toLowerCase() === "sha-256" && value.toUpperCase() === expected;
}

export function loopbackSdp(sdp: string) {
  return sdp
    .split("\r\n")
    .filter(
      (line) => !line.startsWith("a=candidate:") || line.split(" ")[4] === "127.0.0.1",
    )
    .join("\r\n");
}
