import { test } from 'node:test';
import assert from 'node:assert/strict';
import { comparisonVersions, selectionOutline } from '../src/comparison.js';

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

function outline(...rows) {
  const data = Uint8ClampedArray.from([...rows.join('')].flatMap(c => [c === '#' ? 255 : 0, 0, 0, 255]));
  return selectionOutline({ data, width: rows[0].length, height: rows.length });
}

test('the outline follows an irregular brush up to the image edges', () => {
  assert.deepEqual(outline('###', '#..'), {
    viewBox: '0 0 3 2', path: 'M0 0L3 0L3 1L1 1L1 2L0 2Z'
  });
});

test('erased holes and separate marks have their own closed outlines', () => {
  const { path } = outline('###..', '#.#.#', '###..');
  assert.equal(path.split('Z').length - 1, 3);
  assert.match(path, /M2 1L1 1L1 2L2 2Z/);
  assert.match(path, /M4 1L5 1L5 2L4 2Z/);
});

test('diagonally touching marks retain both perimeters', () => {
  const { path } = outline('#.', '.#');
  assert.equal(path.match(/[ML]/g).length, 8);
  assert.equal(outline('..').path, '');
});
