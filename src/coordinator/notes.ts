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

/** The evidence for the last lines of a review, one text for each. */
export function lastLines(note: string, count: number): string[] {
  const all = [...clean(note).matchAll(/(?:^|\n)[^\S\n]*\**Line (\d+)\b[^:\n]*:([\s\S]*?)(?=\n\s*\**(?:Line \d+|Wrong, but not|Problems I found)|$)/gi)];
  return count ? all.slice(-count).map((found) => found[2]!.trim()) : [];
}

/** What a reviewer has seen that belongs to another card. '' if there is nothing. */
export function elsewhereIn(note: string): string {
  const found = (/Wrong, but not because of this card[^:\n]*:([\s\S]*?)(?=\n\s*\**(?:Line \d+|Problems I found)|$)/i.exec(clean(note))?.[1] ?? '').trim();
  return found.length < ENOUGH || /^(?:none|nothing|no|n\/a)\b.{0,12}$/i.test(found) ? '' : found.slice(0, NOTE).toWellFormed();
}

/** '' if there is none. The empty lines of a form are none. */
export function reasonIn(note: string): string {
  const text = clean(note)
    .replace(
      /^[^\S\n]*(?:Line \d+[^:\n]*:[^\S\n]*$|Line \d+, what I ran and what I saw:|What I tried myself, and what I saw:|For the next chats:|Wrong, but not because of this card:|Problems I found:)/gm,
      '',
    )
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

const TRIED = /(?:^|\n)[^\S\n]*\**What I tried myself[^:\n]*:([\s\S]*?)(?=\n\s*\**For the next chats|$)/i;
/** What a chat has done with its own work, the way the user of it would. '' if there is nothing. */
export function triedIn(note: string): string {
  const text = (TRIED.exec(clean(note))?.[1] ?? '').trim();
  return text.length < ENOUGH ? '' : text;
}

/** For the next chats. */
export function forOthers(note: string): string {
  const text = clean(note)
    .replace(TRIED, '')
    .replace(/^[^\S\n]*\**For the next chats[^:\n]*:\**/im, '')
    .trim();
  return text.length > 5 ? text.slice(0, NOTE).toWellFormed() : '';
}
