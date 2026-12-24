// WhatsApp formatting used by the live preview and the editor toolbar.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatTokens, toggleFormat } from '../message-template.js';

test('bold, italic, strike and monospace like WhatsApp', () => {
  assert.deepEqual(formatTokens('Hi *Asha*, _see_ ~old~ ```code```!'), [
    'Hi ', { type: 'bold', children: ['Asha'] }, ', ', { type: 'italic', children: ['see'] }, ' ',
    { type: 'strike', children: ['old'] }, ' ', { type: 'mono', children: ['code'] }, '!',
  ]);
});

test('nesting works; markers inside words, with spaces inside, or unclosed stay as text', () => {
  assert.deepEqual(formatTokens('*_both_*'), [{ type: 'bold', children: [{ type: 'italic', children: ['both'] }] }]);
  assert.deepEqual(formatTokens('2*3*4'), ['2*3*4']);
  assert.deepEqual(formatTokens('* not bold *'), ['* not bold *']);
  assert.deepEqual(formatTokens('price *50'), ['price *50']);
  assert.deepEqual(formatTokens('snake_case_name'), ['snake_case_name']);
  assert.deepEqual(formatTokens('*नमस्ते* दोस्त'), [{ type: 'bold', children: ['नमस्ते'] }, ' दोस्त']);
});

test('toolbar wraps the selection, or unwraps it if already formatted', () => {
  assert.deepEqual(toggleFormat('Hello Asha', 6, 10, '*'), { value: 'Hello *Asha*', start: 7, end: 11 });
  assert.deepEqual(toggleFormat('Hello *Asha*', 6, 12, '*'), { value: 'Hello Asha', start: 6, end: 10 });
  assert.deepEqual(toggleFormat('Hi ', 3, 3, '_'), { value: 'Hi __', start: 4, end: 4 });
});
