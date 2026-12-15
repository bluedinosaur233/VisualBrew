/** Read-only conveniences for old free-text notes. Never rewrite the source lines. */
export function parseTimestampChips(raw: string) {
  return splitTimestampNotes(raw).chips;
}

export function splitTimestampNotes(raw: string) {
  const untimed: string[] = [];
  const chips: Array<{ code: string; start_ms: number; end_ms: number | null; note: string }> = [];
  const time = String.raw`(?<![\d:])\d{1,3}:[0-5]\d(?::[0-5]\d)?(?:\.\d{1,3})?(?![\d:]|\.\d)`;
  const pattern = new RegExp(`(${time})(?:[\x60\\s]*[-~–—～至到][\x60\\s]*(${time}))?`);
  const toMs = (value: string) => Math.round(
    value.split(':').reduce((seconds, part) => seconds * 60 + Number(part), 0) * 1000
  );
  for (const line of raw.split(/\r?\n/)) {
    const match = pattern.exec(line);
    if (!match) {
      untimed.push(line);
      continue;
    }
    const start = toMs(match[1]);
    const end = match[2] ? toMs(match[2]) : null;
    if (end !== null && end <= start) {
      untimed.push(line);
      continue;
    }
    const note = line.replace(match[0], ' ')
      .replace(/^\s*(?:[-*+•]|\d+[.)、])\s*/, '')
      .replace(/^[\s`:：\-–—·|>]+/, '').replace(/[\s`]+$/, '').trim();
    chips.push({ code: match[0].replace(/`/g, ''), start_ms: start, end_ms: end, note });
  }
  return { chips, untimed: untimed.join('\n') };
}
