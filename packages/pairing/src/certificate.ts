export async function verify(pc: RTCPeerConnection, expected: string) {
  const transport = pc.sctp?.transport;
  if (!transport || transport.state !== "connected") return false;
  const cert = transport.getRemoteCertificates()[0];
  if (!cert) return false;
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", cert));
  return (
    Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0"))
      .join(":")
      .toUpperCase() === expected
  );
}
