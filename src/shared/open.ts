// What the main PC and the PC of a chat tell each other about a job. On the main PC both sides are in the same program.
import type { Trouble } from './hand-in.ts';

export type JobKind = 'work' | 'review' | 'plan' | 'test';

/** What has to lie ready before a chat reads its answer. n: the how manieth job of this chat it is, because a card or a request can come back. */
export type Open = { n: number } & (
  | {
      kind: 'work';
      card: string;
      try: number;
      /** The commit that the folder is made from, and the `main` below it. */
      start: string;
      main: string;
      /** Saved work that did not fit. It gets a folder of its own. */
      aside: string | null;
      /** What a hand-in needs to know, see HandIn. */
      files: string[];
      message: string;
      when: number;
      protected: string[];
      lines: string[];
      /** The lines to fill in. */
      form?: string;
      /** Names of pictures that belong to a report. */
      pictures?: string[];
    }
  | {
      kind: 'review';
      card: string;
      try: number;
      sha: string;
      /** The lines to fill in. */
      form: string;
      /** The whole change, if the answer shows only a part of it. */
      diff?: string;
    }
  | { kind: 'test'; feature: string; try: number; sha: string }
  | {
      kind: 'plan';
      about: string;
      /** What the plan file holds at the beginning. */
      file: string;
      pictures: string[];
    }
);

/** The job that a chat has in front of it. sha: the commit of a review or of a try. */
export interface JobRef {
  n?: number;
  kind: JobKind;
  what: string;
  try: number;
  sha?: string;
}

/** What the PC of a chat knows before a command is carried out: its folders and notes lie there. */
export interface Given {
  job?: JobRef;
  /** Its files as a commit in the vault. null: nothing has changed. */
  sha?: string | null;
  /** Changed files that are not on the card, those that git ignores, and what stands in the way of a hand-in. */
  left?: string[];
  ignored?: string[];
  trouble?: Trouble[];
  /** Files of the card that are not in that commit, because of the trouble with them. */
  skipped?: string[];
  /** Git could not read the files, and this is what it says. */
  unreadable?: string;
  /** Files of the card that changed in the project folder instead. */
  inRoot?: string[];
  /** Files of the project that a reviewer has changed. */
  touched?: string[];
  /** What it has written into its note file. */
  text?: string;
  /** Its plan file. */
  plan?: string;
  /** The file that it asks for. */
  path?: string;
}

/** What the PC of a chat needs of an answer. */
export interface Prepared {
  open?: Open;
  text?: string;
  /** The chat has no job any more. */
  idle?: boolean;
}
