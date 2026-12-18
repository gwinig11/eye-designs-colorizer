import { test } from 'node:test';
import assert from 'node:assert/strict';
import { comparisonVersions } from '../src/comparison.js';

const first = { drawingSrc: 'uploaded drawing', src: 'colorization' };
const edited = { ...first, initialResultSrc: first.src, src: 'saved edit' };

test('the original is always the drawing that produced the result', () => {
  const { references, result } = comparisonVersions(first);
  assert.deepEqual(references.map(item => item.src), [first.drawingSrc]);
  assert.equal(result.src, first.src);
  const review = comparisonVersions(first, 'new edit');
  assert.deepEqual(review.references.map(item => item.src), [first.drawingSrc, first.src]);
  assert.equal(review.result.src, 'new edit');
});

test('saved and pending edits can be compared with the drawing and the unedited colorization', () => {
  const saved = comparisonVersions(edited);
  assert.deepEqual(saved.references.map(item => item.src), [first.drawingSrc, first.src]);
  assert.equal(saved.result.src, edited.src);
  const review = comparisonVersions(edited, 'second edit');
  assert.deepEqual(review.references.map(item => [item.id, item.src]), [
    ['drawing', first.drawingSrc], ['initial', first.src], ['before', edited.src]
  ]);
  assert.equal(review.result.src, 'second edit');
});

test('restoring the first colorization shows each version only once', () => {
  const { references, result } = comparisonVersions(edited, edited.initialResultSrc);
  assert.deepEqual(references.map(item => item.src), [first.drawingSrc, edited.src]);
  assert.equal(result.src, first.src);
  assert.equal(result.label, 'Restored');
});
