// Reads what a chat has written into its note file.

/** Less is no evidence and no reason. */
const ENOUGH = 12;
const NOTE = 500;

const clean = (text: string): string => text.replace(/^\ufeff/, '').replaceAll('\r\n', '\n');

/** missing: the lines of the card without evidence. */
export function verdictIn(note: string, lines: number): { missing: number[]; problems: string } {
  const text = clean(note),
    missing: number[] = [];
  for (let n = 1; n <= lines; n++) {
    const found = new RegExp(
      `(?:^|\\n)[^\\S\\n]*\\**Line ${n}\\b[^:\\n]*:([\\s\\S]*?)(?=\\n\\s*\\**(?:Line \\d+|Wrong, but not|Problems I found)|$)`,
      'i',
    ).exec(text);
    if ((found?.[1] ?? '').trim().length < ENOUGH) missing.push(n);
  }
  return { missing, problems: (/Problems I found[^:\n]*:([\s\S]*)$/i.exec(text)?.[1] ?? '').trim() };
}

/** What a reviewer has seen that belongs to another card. '' if there is nothing. */
export function elsewhereIn(note: string): string {
  const found = (/Wrong, but not because of this card[^:\n]*:([\s\S]*?)(?=\n\s*\**(?:Line \d+|Problems I found)|$)/i.exec(clean(note))?.[1] ?? '').trim();
  return found.length < ENOUGH || /^(?:none|nothing|no|n\/a)\b.{0,12}$/i.test(found) ? '' : found.slice(0, NOTE).toWellFormed();
}

/** '' if there is none. The empty lines of a form are none. */
export function reasonIn(note: string): string {
  const text = clean(note)
    .replace(/^[^\S\n]*(?:Line \d+[^:\n]*:[^\S\n]*$|Line \d+, what I ran and what I saw:|Wrong, but not because of this card:|Problems I found:)/gm, '')
    .trim();
  return text.length < ENOUGH ? '' : text;
}

/** The steps of a try about which nothing is written. */
export function stepsWithout(note: string, steps: number): number[] {
  const lines = clean(note)
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean),
    all = Array.from({ length: steps }, (_, n) => n + 1);
  const says = (line: string): boolean => !/NOT TRIED\W*$/i.test(line),
    numbered = new Map(
      lines.flatMap((line): [number, string][] => {
        const found = /^\W*(?:step\s*)?(\d+)\s*[.:),-]\s*(\S.*)$/i.exec(line);
        return found ? [[Number(found[1]), found[2]!]] : [];
      }),
    );
  if (numbered.size) return all.filter((n) => !says(numbered.get(n) ?? 'NOT TRIED'));
  return all.slice(lines.filter(says).length);
}

/** For the next chats. */
export function forOthers(note: string): string {
  const text = clean(note).trim();
  return text.length > 5 ? text.slice(0, NOTE).toWellFormed() : '';
}
