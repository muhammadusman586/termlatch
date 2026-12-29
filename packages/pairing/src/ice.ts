const maxCandidates = 32;
const candidate =
  /^a=candidate:([a-zA-Z0-9+/]{1,32}) 1 (udp|tcp) ([1-9]\d{0,9}) ([a-zA-Z0-9.:-]{1,253}) ([1-9]\d{0,4}) typ (host|srflx)((?: [a-z0-9-]+ [!-~]+)*)$/i;

function publicAddress(address: string) {
  if (address.includes(":")) {
    if (!/^[23][\da-f]{3}:/i.test(address) || !URL.canParse("http://[" + address + "]"))
      return false;
    return !/^(?:2001:0*:|2002:)/i.test(address);
  }
  if (!/^(?:0|[1-9]\d{0,2})(?:\.(?:0|[1-9]\d{0,2})){3}$/.test(address)) return false;
  const octets = address.split(".").map(Number);
  const a = octets[0]!,
    b = octets[1]!;
  return (
    octets.every((n) => n <= 255) &&
    a > 0 &&
    a < 224 &&
    a !== 10 &&
    a !== 127 &&
    !(a === 100 && b >= 64 && b <= 127) &&
    !(a === 169 && b === 254) &&
    !(a === 172 && b >= 16 && b <= 31) &&
    !(a === 192 && (b === 168 || (b === 0 && octets[2] === 0))) &&
    !(a === 198 && (b === 18 || b === 19))
  );
}

export function iceSdp(
  sdp: string,
  hosted: boolean,
  source: "local" | "offer" | "answer",
) {
  let count = 0;
  let kept = 0;
  const lines: string[] = [];
  for (const line of sdp.split("\r\n")) {
    if (/[^ -~]/.test(line) || /^\s*a\s*=\s*remote-candidates/i.test(line)) return;
    if (!/^\s*a\s*=\s*candidate/i.test(line)) {
      if (hosted && line.startsWith("c=")) lines.push("c=IN IP4 0.0.0.0");
      else if (hosted && line.startsWith("o="))
        lines.push(line.replace(/ IN IP[46] \S+$/, " IN IP4 0.0.0.0"));
      else lines.push(line);
      continue;
    }
    if (++count > maxCandidates || line.length > 512 || !line.startsWith("a=candidate:"))
      return;
    const parsed = candidate.exec(line);
    if (!parsed || Number(parsed[3]) > 0x7fffffff || Number(parsed[5]) > 65535) return;
    const [, foundation, protocol, priority, address, port, type] = parsed;
    if (!hosted) {
      if (protocol!.toLowerCase() === "tcp" && source !== "answer") continue;
      if (address !== "127.0.0.1") {
        if (source === "answer") return;
        continue;
      }
      if (protocol!.toLowerCase() !== "udp" || type !== "host") return;
      lines.push(line);
      continue;
    }
    if (protocol!.toLowerCase() !== "udp") {
      if (source === "local") continue;
      return;
    }
    if (!publicAddress(address!)) {
      if (source === "local") continue;
      return;
    }
    if (type !== "host" && type !== "srflx") return;
    const related = type === "srflx" ? " raddr 0.0.0.0 rport 0" : "";
    lines.push(
      `a=candidate:${foundation} 1 UDP ${priority} ${address} ${port} typ ${type}${related}`,
    );
    kept++;
  }
  if (hosted && !kept) return;
  return lines.join("\r\n");
}
