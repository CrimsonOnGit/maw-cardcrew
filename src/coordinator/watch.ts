// Once a minute: which chats on this PC still work, and which have fallen silent. Their work is saved before their job goes back.
import type { Vault } from '../shared/vault.ts';
import type { Side } from './desk.ts';
import type { Engine } from './engine.ts';

interface Parts {
  engine: Engine;
  vault: Vault;
  side: Side;
  now: () => number;
}

/** Only for chats on this PC. Another PC reports for its own. */
export async function lookAfterChats({ engine, vault, side, now }: Parts): Promise<void> {
  if (!side.ages || !side.saved) return;
  for (const { chat, what, try: round, age } of side.ages()) engine.sign(chat, what, round, age, now());
  const save = async (card: string, round: number): Promise<string | null> => {
    const sha = (await side.saved!(card, round))?.sha ?? null;
    if (sha) await vault.keep(card, round, sha);
    return sha;
  };
  const here = (chat: string): boolean => engine.db.has("select 1 from chats where id = ? and pc = ''", chat);
  for (const { chat, kind, card, about, try: round } of engine.overdue(now()).filter((job) => here(job.chat)))
    engine.reclaim(chat, card || about, round, kind === 'work' ? await save(card, round) : null, now());
  for (const { card, try: round, chat } of engine.inTheWay())
    if (!chat || here(chat)) engine.clearWay(card, round, chat ? await save(card, round) : null, now());
}
