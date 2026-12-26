import assert from 'node:assert/strict';
import test from 'node:test';
import { slug } from './slug.js';

test('lowercases text and removes punctuation', () => {
  assert.equal(slug('Hello, World!'), 'hello-world');
});

test('replaces runs of whitespace with one hyphen', () => {
  assert.equal(slug('  Multiple\t spaces\n here  '), 'multiple-spaces-here');
});

test('removes Unicode punctuation', () => {
  assert.equal(slug('Café—東京！'), 'café東京');
});
