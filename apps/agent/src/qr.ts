import encodeQR from "qr";

const beside = [
  "Scan this with your phone.",
  "",
  "It works once, for five minutes.",
  "Keep it private. Whoever opens",
  "it first can ask to get in.",
  "",
  "Next, your phone shows four",
  "digits. Type them here.",
  "",
  "Press Ctrl+C here to stop.",
];

const withReturn = [
  ...beside,
  "",
  "If supported, a dropped phone",
  "can come back within a minute",
  "with new digits. Wrong digits",
  "on return stop the shell.",
];

const linkLabel = "Or open this private link:";

const reset = "\x1b[0m";

type Display = Pick<NodeJS.WriteStream, "columns" | "rows" | "hasColors">;

export function invitationText(link: string, display: Display, allowReturn = false) {
  const notes = allowReturn ? withReturn : beside;
  const plain = [
    "Open this on your phone.",
    ...notes.slice(1),
    "",
    "Open this private link:",
    link,
    "",
  ].join("\n");
  const { columns, rows } = display;
  if (
    !columns ||
    !rows ||
    process.env.NO_COLOR ||
    process.env.NODE_DISABLE_COLORS ||
    process.env.TERM === "dumb" ||
    !display.hasColors(8)
  )
    return plain;

  let matrix: boolean[][];
  try {
    matrix = encodeQR(link, "raw", { border: 4, ecc: "low" });
  } catch {
    return plain;
  }
  const width = matrix.length;
  const height = Math.ceil(width / 2);
  if (width > columns || height >= rows) return plain;

  const linkRows = Math.ceil(link.length / columns);
  if (
    notes.length > height - 2 ||
    notes.some((line) => width + 2 + line.length > columns)
  )
    return plain;
  const wrap = height + linkRows > rows;
  if (wrap && width + 2 + link.length > (rows - height + 1) * columns) return plain;

  const colours = display.hasColors(256) ? "\x1b[0;38;5;16;48;5;231m" : "\x1b[0;30;47m";
  const lines: string[] = [];
  for (let y = 0; y < width; y += 2) {
    const lower = matrix[y + 1];
    const cells = matrix[y]!.map((top, x) =>
      top ? (lower?.[x] ? "█" : "▀") : lower?.[x] ? "▄" : " ",
    );
    const note = y / 2 === height - 2 ? linkLabel : notes[y / 2];
    lines.push(colours + cells.join("") + reset + (note ? "  " + note : ""));
  }

  const newline = height + linkRows < rows ? "\n" : "";
  return lines.join("\n") + (wrap ? "  " : "\n") + link + newline;
}
