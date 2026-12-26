import { DatabaseSync, type SQLInputValue, type StatementSync } from 'node:sqlite';
import { bringUp } from './layouts.ts';

/** The version of the tables below. A new one needs a step in layouts.ts. */
export const LAYOUT = 2;

const SCHEMA = `
create table cards(
  id text primary key, ord real not null, state text not null default 'ready', held integer not null default 0,
  try integer not null default 0, fails integer not null default 0, merge_fails integer not null default 0, extra integer not null default 0,
  waiting_since integer, back_why text not null default '', feature text not null default '', of_goal integer,
  title text not null default '', goal text not null default '', context text not null default '', why text not null default '', bug text not null default '',
  check_cmd text not null default '', proof_cmd text not null default '', proof_text text not null default '',
  click integer not null default 0, guarded integer not null default 0, repair integer not null default 0, own integer not null default 0,
  resume_sha text, sha text, approver text, worker text, reviewer text, dealt_at integer,
  replaced_by text not null default '[]', recut integer not null default 0,
  module text not null default '', request integer, version integer);
create table card_files(card text not null, kind text not null, path text not null, key text not null, extra integer not null default 0, primary key(card, key));
create table card_after(card text not null, needs text not null, primary key(card, needs));
create table card_lines(card text not null, n integer not null, text text not null, primary key(card, n));
create table locks(card text not null, kind text not null, path text not null, primary key(card, kind, path));
create table jobs(
  id integer primary key, chat text not null unique, kind text not null, card text not null default '', about text not null default '', ideas text not null default '[]',
  asked text not null default '', try integer not null default 0, since integer not null, last_sign integer not null,
  checking integer not null default 0, sha text not null default '', bad_checks integer not null default 0, refused integer not null default 0, prepared integer not null default 0);
create unique index one_job_per_card on jobs(card) where card <> '';
create unique index one_planner on jobs(kind) where kind = 'plan';
create unique index one_try_per_feature on jobs(about) where kind = 'test';
create table chats(
  id text primary key, name text not null unique, app text not null default '', pc text not null default '', role text not null default 'crew',
  key_hash text not null default '', session_mark text not null default '', seen integer not null, idle_since integer,
  jobs_given integer not null default 0, lost_jobs integer not null default 0, parked integer not null default 0, lazy integer not null default 0,
  gone integer not null default 0, removed integer not null default 0, tell text not null default '[]');
create table pcs(id text primary key, name text not null default '', key text not null default '', last_addresses text not null default '[]', seen integer not null, removed integer not null default 0);
create table answers(chat text primary key, no integer not null, command text not null, ended text not null, holds_job integer not null);
create table codes(code_hash text primary key, role text not null, app text not null, made_at integer not null);
create table touched(card text not null, chat text not null, kept integer not null default 0, primary key(card, chat));
create table declined(card text not null, chat text not null, kind text not null, try integer not null, text text not null default '', primary key(card, chat, kind, try));
create table tries(card text not null, try integer not null, chat text not null, sha text not null, note text not null default '', at integer not null, primary key(card, try));
create table saved(n integer primary key, card text not null, try integer not null, chat text not null, sha text not null, why text not null, at integer not null);
create table behind(card text not null, try integer not null, chat text not null, files text not null, unread integer not null, primary key(card, try));
create table reviews(n integer primary key, card text not null, try integer not null, chat text not null, sha text not null, verdict text not null, text text not null, at integer not null);
create table line(id integer primary key, card text not null, try integer not null, sha text not null, base text, candidate text, state text not null, output text not null default '', passed_with text);
create table features(
  id text primary key, of_goal integer, title text not null, finish_card text not null,
  try_say text not null default '', try_steps text not null default '[]', try_cmd text not null default '', try_open text not null default '',
  state text not null default 'building', round integer not null default 0, faults integer not null default 0,
  tried_by text not null default '', tried_text text not null default '', said text not null default '');
create table plans(
  id integer primary key, by text not null, about text not null, body text not null, warnings text not null default '[]', state text not null, breakage integer not null default 0,
  commands text not null default '', alone integer not null default 0, answer text not null default '', at integer not null);
create unique index one_plan_waits on plans(state) where state = 'waiting';
create table later(goal integer not null, n integer not null, text text not null, primary key(goal, n));
create table requests(
  id integer primary key, kind text not null, state text not null default 'open', feature text not null default '', goal integer, number integer not null default 1,
  prototype integer not null default 1, by text not null default '', text text not null, pictures text not null default '[]', at integer not null);
create table ideas(
  id integer primary key, text text not null, state text not null default 'open', answer text not null default '', reason text not null default '',
  cards text not null default '[]', plan integer, at integer not null);
create table owner_list(id integer primary key, plan integer not null, text text not null, done integer not null default 0);
create table allowed(card text not null, line text not null, primary key(card, line));
create table allowed_packages(file text not null, entry text not null, primary key(file, entry));
create table edits(path text primary key, state text not null default 'open');
create table events(seq integer primary key, at integer not null, type text not null, card text not null default '', chat text not null default '', text text not null default '');
create table settings(key text primary key, value not null);
`;

/** The one place that knows the database. A step counts as done only when it is on the disk. */
export class Db {
  readonly #db: DatabaseSync;
  readonly #kept = new Map<string, StatementSync>();
  #inside = false;

  constructor(file: string) {
    this.#db = new DatabaseSync(file);
    try {
      this.#db.exec('pragma busy_timeout = 2000; pragma locking_mode = exclusive; pragma journal_mode = wal; pragma synchronous = full;');
    } catch (error) {
      this.#db.close();
      throw /locked|busy/.test(String(error)) ? new Error('MAW Cardcrew is already running for this project.') : error;
    }
    const fresh = !this.one("select 1 from sqlite_master where type = 'table' and name = 'settings'");
    if (fresh) {
      this.tx(() => {
        this.#db.exec(SCHEMA);
        this.set('layout', LAYOUT);
      });
    } else if (!bringUp(this, file, LAYOUT)) {
      this.#db.close();
      throw new Error('This project was made with another version of MAW Cardcrew.');
    }
  }

  close(): void {
    this.#db.close();
  }

  #sql(sql: string): StatementSync {
    let statement = this.#kept.get(sql);
    if (!statement) this.#kept.set(sql, (statement = this.#db.prepare(sql)));
    return statement;
  }

  all<T>(sql: string, ...values: SQLInputValue[]): T[] {
    return this.#sql(sql).all(...values) as T[];
  }

  one<T>(sql: string, ...values: SQLInputValue[]): T | undefined {
    return this.#sql(sql).get(...values) as T | undefined;
  }

  /** Is there a row? */
  has(sql: string, ...values: SQLInputValue[]): boolean {
    return this.#sql(sql).get(...values) !== undefined;
  }

  /** One column of all rows. */
  list(sql: string, ...values: SQLInputValue[]): string[] {
    return this.all<Record<string, string>>(sql, ...values).map((row) => Object.values(row)[0]!);
  }

  count(sql: string, ...values: SQLInputValue[]): number {
    return Number(Object.values(this.one<Record<string, number>>(sql, ...values) ?? { n: 0 })[0]);
  }

  /** Returns how many rows it changed. */
  run(sql: string, ...values: SQLInputValue[]): number {
    return Number(this.#sql(sql).run(...values).changes);
  }

  /** The number of the row that it adds. */
  add(sql: string, ...values: SQLInputValue[]): number {
    return Number(this.#sql(sql).run(...values).lastInsertRowid);
  }

  /** All of it or nothing. A step inside of another one counts together with it. */
  tx<T>(work: () => T): T {
    if (this.#inside) return work();
    this.#db.exec('begin immediate');
    this.#inside = true;
    try {
      const result = work();
      this.#db.exec('commit');
      return result;
    } catch (error) {
      this.#db.exec('rollback');
      throw error;
    } finally {
      this.#inside = false;
    }
  }

  /** A complete copy in one file. */
  copyTo(file: string): void {
    this.run('vacuum into ?', file);
  }

  number(key: string): number {
    return Number(this.one<{ value: number }>('select value from settings where key = ?', key)?.value ?? 0);
  }

  text(key: string): string {
    return String(this.one<{ value: string }>('select value from settings where key = ?', key)?.value ?? '');
  }

  names(key: string): string[] {
    return JSON.parse(this.text(key) || '[]') as string[];
  }

  set(key: string, value: number | string): void {
    this.run('insert into settings values(?, ?) on conflict(key) do update set value = excluded.value', key, value);
  }

  event(at: number, type: string, card = '', chat = '', text = ''): void {
    this.run('insert into events(at, type, card, chat, text) values(?, ?, ?, ?, ?)', at, type, card, chat, text);
  }
}
