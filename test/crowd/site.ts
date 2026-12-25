// The whole of MAW Cardcrew with a real project, for a test that kills it. Only the chats' folders are left out: their files are made as commits.
import path from 'node:path';
import { Coordinator } from '../../src/coordinator/coordinator.ts';
import { addCard } from '../../src/coordinator/rules/cards.ts';
import { Project } from '../repo.ts';
import { place } from './place.ts';

const [base = '', root = '', port = '', cards = '', check = ''] = process.argv.slice(2),
  state = path.join(base, 'state');
const at = new Project(path.join(state, 'places'), root, path.join(state, 'vault.git'));
/** It ends with an error at the first mistake inside. */
const site = await Coordinator.start({
  root,
  branch: 'main',
  state,
  port: Number(port),
  waits: () => 2,
  pauseMs: 20,
  side: (vault) =>
    place(state, async ({ what, try: round }) => {
      const { start } = await vault.startCommit(what, round);
      return at.commit({ [`feat/${what}.js`]: `exports.run = () => {}; // ${what}\n` }, start);
    }),
  log: (error) => {
    console.error(error);
    process.exit(1);
  },
});
const { engine } = site;
if (!engine.db.count('select count(*) from cards')) {
  engine.useCommands({ setup: '', check, start: '' }, Math.floor(Date.now() / 1000));
  engine.db.tx(() => {
    for (let n = 0; n < Number(cards); n++)
      addCard(engine.db, {
        id: `C${n}`,
        title: `Card ${n}`,
        ord: n,
        check_cmd: check,
        change: [`feat/C${n}.js`],
        rely_on: [],
        after: n % 4 === 3 ? [`C${n - 1}`] : [],
      });
  });
  engine.tick(Math.floor(Date.now() / 1000));
}
console.log(JSON.stringify({ project: site.project, code: site.codes.line('crew', 'test', Math.floor(Date.now() / 1000)).code }));
