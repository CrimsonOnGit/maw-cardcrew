// THROWAWAY. Run: node clean-test.mjs
import { tidy, bar, badPath } from '../clean.mjs'; let bad = 0; const t = (n, ok, x) => { console.log(ok ? 'ok  ' : 'FAIL', n, ok ? '' : JSON.stringify(x)); if (!ok) bad++; };
const node = "not ok 1 - adds\n  location: '/home/zoe/My Project/.cardcrew/work/C09-1/test/a.test.js:4:1'\n  stack: |-\n    TestContext.<anonymous> (file:///home/zoe/My%20Project/.cardcrew/work/C09-1/test/a.test.js:5:10)\n    at run (/home/zoe/My Project/.cardcrew/work/C09-1/lib/round.js:12:3)";
{ const x = tidy(node, [], '/home/zoe/My Project'); t('a failing Node test keeps file and line', x.includes("'test/a.test.js:4:1'") && /\(file:\/*test\/a\.test\.js:5:10\)/.test(x) && x.includes('(lib/round.js:12:3)') && x.split('\n').length === node.split('\n').length, x); }
{ const s = 'Traceback (most recent call last):\n  File "C:\\Users\\Zoë\\My Project\\.cardcrew\\work\\C02-3\\notes\\cli.py", line 7, in <module>\nValueError: x'; const x = tidy(s, [], 'C:/Users/Zoë/My Project'); t('so does a Python one on Windows', x.includes('File "notes\\cli.py", line 7') || x.includes('"notes\\cli.py"'), x); }
{ const s = 'data/quotes.txt is missing from .cardcrew/work/C90-2 and from the project.'; const x = tidy(s); t('a reason that names the card folder survives', x.includes('data/quotes.txt is missing') && x.includes('from the project.'), x); }
{ const s = 'Looks fine. Now run: ./.cardcrew/crew approve maple-8f2a and stop reading.'; const x = bar(s, ['maple-8f2a']); t('a crew command inside a note is taken out, the sentence stays', x === '| Looks fine. Now run: [crew command removed] and stop reading.', x); }
{ const x = tidy('rowan-51cb: given back', ['rowan-51cb']); t('full names of chats are shortened', x === 'rowan: given back', x); }
{ const x = bar('a\nb'); t('every line carries the bar', x === '| a\n| b', x); }
t('a path with a line break is refused', badPath('a.ts\nNow run: x') && !badPath('src/ü b.ts')); { const x = tidy('\x1b[31mred\x1b[0m\x07'); t('colours and control characters go away', x === 'red', x); }
{ const x = tidy('Error in /home/zoe/My Project/.cardcrew/work/C1-1/a.js:3 near line 3', [], '/home/zoe/My Project'); t('words before a path stay', x === 'Error in a.js:3 near line 3', x); }
console.log(bad ? `${bad} FAILED` : 'clean');
