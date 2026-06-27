import assert from 'node:assert/strict';
import test from 'node:test';
import { parseTotalCountFromDomText, noteKeyFromTitle } from '../src/lib/selectors.js';

test('parseTotalCountFromDomText parses count with comma', () => {
  assert.equal(parseTotalCountFromDomText('共 3,234 条'), 3234);
});

test('parseTotalCountFromDomText parses zero', () => {
  assert.equal(parseTotalCountFromDomText('0'), 0);
});

test('noteKeyFromTitle normalizes whitespace and fallback title', () => {
  assert.equal(noteKeyFromTitle('  my title ', 12, 100), 'my title|||12|||100');
  assert.equal(noteKeyFromTitle('', 0, 0), 'untitled|||0|||0');
});
