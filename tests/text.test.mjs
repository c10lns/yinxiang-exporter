import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizePlainText } from '../src/lib/text.js';

test('normalizePlainText removes blank lines and control chars', () => {
  const input = ' line1\r\n\r\n   \nline2\u0000\n\n';
  assert.equal(normalizePlainText(input), ' line1\nline2');
});
