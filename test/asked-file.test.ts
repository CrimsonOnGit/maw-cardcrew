// The file that a chat asks for, in all the ways to write it.
import { equal } from 'node:assert/strict';
import { test } from 'node:test';
import { askedFile } from '../src/coordinator/asked-file.ts';

const root = 'C:\\Users\\Max\\My Project';
const at = (path: string): string => askedFile(path, { root, folder: '.cardcrew/work/C09-1', files: ['lib/a.js', 'Docs/Guide.md', 'src/x/y.js'] });

test('with the folder in front or without, with either slash', () => {
  for (const way of [
    'lib/a.js',
    './lib/a.js',
    'lib\\a.js',
    '.cardcrew/work/C09-1/lib/a.js',
    './.cardcrew/work/C09-1/lib/a.js',
    '.cardcrew\\work\\C09-1\\lib\\a.js',
    'C:\\Users\\Max\\My Project\\lib\\a.js',
    'c:/users/max/my project/lib/a.js',
    'C:/Users/Max/My Project/.cardcrew/work/C09-1/lib/a.js',
    '  lib/a.js ',
  ])
    equal(at(way), 'lib/a.js', way);
});
test('a known name is spelled as it is, and a folder is written as one', () => {
  equal(at('docs/guide.md'), 'Docs/Guide.md');
  equal(at('docs/new.md'), 'Docs/new.md');
  equal(at('src'), 'src/');
  equal(at('SRC/x/'), 'src/x/');
});
test('what leads out of the project stays as it is', () => {
  equal(at('../other/a.js'), '../other/a.js');
  equal(at('D:\\a.js'), 'D:/a.js');
  equal(at(''), '');
});
