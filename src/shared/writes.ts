// How this PC writes numbers, dates and lists. A planner has to know that, or a file for a spreadsheet does not open as it should.
import { execFile } from 'node:child_process';

export interface Habits {
  decimal: string;
  thousand: string;
  /** dd/MM/yyyy */
  date: string;
  list: string;
}

export function inWords({ decimal, thousand, date, list }: Habits, year = new Date().getFullYear()): string {
  const day = date.replace(/d+|M+|y+/g, (part) => {
    if (part[0] === 'y') return part.length > 2 ? String(year) : String(year).slice(-2);
    if (part[0] === 'd') return part.length > 2 ? new Date(year, 11, 25).toLocaleDateString('en', { weekday: 'short' }) : '25';
    return part.length > 2 ? 'Dec' : '12';
  });
  return `Your user's PC writes 1${thousand}234${decimal}50 and ${day} and separates lists with ${list}`;
}

/** On Windows the settings of the account, elsewhere those of its language. */
export async function habits(): Promise<Habits> {
  const usual = ofLanguage();
  if (process.platform !== 'win32') return usual;
  const text = await new Promise<string>((done) => {
    execFile('reg', ['query', 'HKCU\\Control Panel\\International'], { windowsHide: true }, (error, out) => done(error ? '' : out));
  });
  const value = (name: string, otherwise: string): string => new RegExp(`^\\s*${name}\\s+REG_SZ {4}(.*?)\\r?$`, 'm').exec(text)?.[1] || otherwise;
  return {
    decimal: value('sDecimal', usual.decimal),
    thousand: value('sThousand', usual.thousand),
    date: value('sShortDate', usual.date),
    list: value('sList', usual.list),
  };
}

export function ofLanguage(language?: string): Habits {
  const number = new Intl.NumberFormat(language, { useGrouping: 'always' } as Intl.NumberFormatOptions).formatToParts(12345.5),
    part = (type: string): string => number.find((entry) => entry.type === type)?.value ?? '',
    decimal = part('decimal') || '.';
  const date = new Intl.DateTimeFormat(language).formatToParts(new Date(2026, 11, 25)).map(({ type, value }) => {
    if (type === 'year') return 'yyyy';
    return type === 'day' ? 'dd' : type === 'month' ? 'MM' : value;
  });
  return { decimal, thousand: part('group'), date: date.join(''), list: decimal === ',' ? ';' : ',' };
}
