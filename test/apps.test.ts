// What is known about the apps in which chats run.
import { equal } from 'node:assert/strict';
import { test } from 'node:test';
import { waits } from '../src/shared/apps.ts';

test('a command waits as long as its app allows, and never more than four minutes', () => {
  equal(waits('Freebuff'), 240);
  equal(waits('Claude Code'), 100);
  equal(waits('Codex'), 18);
  equal(waits('something new'), 18);
  equal(waits('constructor'), 18);
  equal(waits(''), 18);
  equal(waits('Freebuff', true), 18, 'its last wait was ended early');
});
