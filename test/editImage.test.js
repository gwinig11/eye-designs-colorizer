import assert from 'node:assert/strict';
import { test } from 'node:test';
import { binarizeMask, connectedChanges, copySelectedPixels, expandSelection, matchDrawingColor, prepareEditImages } from '../src/editImage.js';

function maskRows(...rows) {
  const data = new Uint8ClampedArray(rows.join('').length * 4);
  for (const [i, value] of [...rows.join('')].entries()) {
    if (value === '#') data.fill(255, i * 4, i * 4 + 4);
  }
  return { data, width: rows[0].length, height: rows.length };
}

test('requires the original drawing on the client too', async () => {
  await assert.rejects(prepareEditImages({ src: 'result' }, undefined, {}), /original drawing/);
});

test('fills a small gap without wrapping across rows or reaching distant areas', () => {
  const pixels = maskRows('.....', '#.#..', '.....');
  const allowed = expandSelection(pixels.data, pixels.width, 1);
  assert.deepEqual([...allowed], [
    255, 0, 255, 0, 0,
    255, 255, 255, 255, 0,
    255, 0, 255, 0, 0
  ]);
  assert.equal(pixels.data[6 * 4], 0, 'the exact highlight must remain available');
});

test('stops at erased areas and honors later repainted pixels', () => {
  const pixels = maskRows('.#....#');
  const erased = maskRows('.##....');
  assert.deepEqual([...expandSelection(pixels.data, 7, 2, erased.data)], [255, 255, 0, 0, 255, 255, 255]);
  assert.equal(expandSelection(maskRows('###').data, 3, 1), null);
});

test('keeps an adjacent correction but excludes a separate change across a compression artifact', () => {
  const pixels = maskRows('.#......');
  const radius = 5;
  const allowed = expandSelection(pixels.data, pixels.width, radius);
  const original = new Uint8ClampedArray(pixels.data.length);
  const edited = maskRows('.###.##.').data;
  edited[4 * 4] = 3;
  const connected = connectedChanges(original, edited, { pixels, allowed, radius });
  assert.deepEqual([...connected], [0, 255, 255, 255, 0, 0, 0, 0]);
});

test('stops when a touching surface receives a different change', () => {
  const pixels = maskRows('#....');
  const radius = 4;
  const allowed = expandSelection(pixels.data, pixels.width, radius);
  const gray = values => new Uint8ClampedArray(values.flatMap(v => [v, v, v, 255]));
  const original = gray([178, 174, 180, 21, 24]);
  const edited = gray([92, 89, 100, 171, 176]);
  const connected = connectedChanges(original, edited, { pixels, allowed, radius });
  assert.deepEqual([...connected], [255, 255, 255, 0, 0]);
});

test('a changed background alone cannot seed an edit or bypass the margin or eraser', () => {
  const pixels = maskRows('..#....');
  const radius = 2;
  const allowed = expandSelection(pixels.data, pixels.width, radius, maskRows('.#.....').data);
  const mask = { pixels, allowed, radius };
  const original = new Uint8ClampedArray(pixels.data.length);
  assert.equal(connectedChanges(original, maskRows('##.####').data, mask), null);
  assert.equal(connectedChanges(original, maskRows('..#....').data, mask), null);
  const allChanged = connectedChanges(original, maskRows('#######').data, mask);
  assert.deepEqual([...allChanged], [0, 0, 255, 255, 255, 0, 0]);
});

test('includes the unchanged drawing even after the colorized result has been edited', async () => {
  const drawing = 'data:image/png;base64,AA==';
  const mask = { url: 'data:image/png;base64,AQ==', bounds: { left: 0, top: 0, right: 1, bottom: 1 } };
  for (const src of ['data:image/png;base64,Ag==', 'data:image/png;base64,Aw==']) {
    const images = await prepareEditImages({ src }, drawing, mask);
    assert.deepEqual(images, { image: src, originalImage: drawing });
  }
});

test('maps the final selected pixels to the original drawing using fractional bounds', () => {
  const data = new Uint8ClampedArray(8 * 4 * 4);
  data[3] = 127; // outside the mask after binarization
  data[4 * (1 * 8 + 6) + 3] = 128;
  data[4 * (2 * 8 + 7) + 3] = 255;
  assert.deepEqual(binarizeMask(data, 8), { left: 0.75, top: 0.25, right: 1, bottom: 0.75 });
});

test('converts selection opacity to a fully opaque binary PNG pixel buffer', () => {
  const data = new Uint8ClampedArray([0, 138, 237, 127, 0, 138, 237, 128]);
  binarizeMask(data);
  assert.deepEqual([...data], [0, 0, 0, 255, 255, 255, 255, 255]);
});

test('automatically finishes a missed spot across a patterned seam and keeps a connected edge', () => {
  const pixels = maskRows('.......', '.###...', '.#.#...', '.###...', '.......');
  const allowed = expandSelection(pixels.data, pixels.width, 1);
  const before = new Uint8ClampedArray(pixels.data.length);
  const after = maskRows('.......', '.####.#', '.###...', '.###...', '.......').data;
  const hole = (2 * pixels.width + 2) * 4;
  after[hole] = 30; // A strong change in the pattern would stop ordinary edge growth.
  copySelectedPixels(before, after, { pixels, allowed, radius: 1 });
  assert.equal(before[hole], 30);
  assert.equal(before[(pixels.width + 4) * 4], 255);
  assert.equal(before[(pixels.width + 6) * 4], 0);
  assert.equal(pixels.data[hole], 0);
});

test('leaves an intentional erasure and an open corner protected', () => {
  const pixels = maskRows('#####', '#.#.#', '###.#', '###.#', '###.#');
  const erased = maskRows('.....', '.#...', '.....', '.....', '.....');
  const allowed = expandSelection(pixels.data, pixels.width, 2, erased.data);
  const before = new Uint8ClampedArray(pixels.data.length);
  const after = maskRows('#####', '#####', '#####', '#####', '#####').data;
  for (let i = 0; i < after.length; i += 4) {
    if (!pixels.data[i]) after.fill(5, i, i + 3);
  }
  copySelectedPixels(before, after, { pixels, allowed, radius: 2 });
  assert.equal(before[(pixels.width + 1) * 4], 0);
  assert.equal(before[(pixels.width + 3) * 4], 0);
});

test('preserves every unselected pixel when no completion margin is available', () => {
  const original = new Uint8ClampedArray([1, 2, 3, 255, 4, 5, 6, 255, 7, 8, 9, 255]);
  const edited = new Uint8ClampedArray(12).fill(255);
  const mask = new Uint8ClampedArray([0, 0, 0, 255, 255, 255, 255, 255, 0, 0, 0, 255]);
  copySelectedPixels(original, edited, { pixels: { data: mask } });
  assert.deepEqual([...original], [1, 2, 3, 255, 255, 255, 255, 255, 7, 8, 9, 255]);
});

test('rejects an empty selection or a result that changes only the background', () => {
  const base = new Uint8ClampedArray(8).fill(255);
  const outsideOnly = new Uint8ClampedArray(base);
  outsideOnly[0] = 0;
  const mask = new Uint8ClampedArray([0, 0, 0, 255, 255, 255, 255, 255]);
  assert.throws(() => binarizeMask(new Uint8ClampedArray(8)), /Select an area/);
  assert.throws(() => copySelectedPixels(base, outsideOnly, { pixels: { data: mask } }), /No pixels changed/);
});

test('matches a tinted drawing without copying its white floor, chair, or lettering', () => {
  const pixels = maskRows(...Array(12).fill('##########..'));
  const erased = maskRows(...Array(12).fill('...........#'));
  const allowed = expandSelection(pixels.data, 12, 2, erased.data);
  const before = new Uint8ClampedArray(pixels.data.length);
  const drawing = new Uint8ClampedArray(before.length);
  const expected = new Uint8ClampedArray(before.length);
  for (let i = 0; i < 144; i++) {
    const x = i % 12;
    const wall = x >= 3 && i !== 77;
    const shade = i < 48 ? -3 : 0;
    const base = wall ? [119 + shade, 132 + shade, 120 + shade] :
      i === 77 ? [25, 25, 25] : x === 2 ? [131, 149, 138] : [202, 200, 190];
    before.set([...base, 255], i * 4);
    drawing.set(wall ? [162, 190, 199, 255] : [255, 255, 255, 255], i * 4);
    const color = wall && x !== 11 ? [162 + shade, 190 + shade, 199 + shade] : base;
    expected.set([...color, 255], i * 4);
  }
  const mask = { pixels, allowed, radius: 2 };
  const prompt = 'Make the wall be the same color as the original';
  const untouched = before.slice();
  for (const other of ['Make the wall a different color from the original', 'Match the carpet color to the original',
    'Match the wall color to the original and remove the sign', 'Do not match the wall color to the original']) {
    assert.equal(matchDrawingColor(before, drawing, mask, other), false);
  }
  assert.equal(matchDrawingColor(before, drawing.map(() => 255), mask, prompt), false);
  assert.deepEqual(before, untouched);
  for (const request of [prompt, 'Make this wall match the original color.', 'Restore the original wall color',
    'Please match the color of this wall to the uploaded drawing.']) {
    const result = before.slice();
    assert.equal(matchDrawingColor(result, drawing, mask, request), true, request);
    assert.deepEqual(result, expected);
    assert.throws(() => matchDrawingColor(result, drawing, mask, request), /already matches/);
  }
});

test('fills small hatch gaps without tinting isolated specks or an ambiguous selection', () => {
  const pixels = maskRows(...Array(10).fill('############'));
  const mask = { pixels };
  const prompt = 'Match the wall colour to the original drawing.';
  const base = new Uint8ClampedArray(pixels.data.length);
  const drawing = pixels.data.slice();
  for (let i = 0; i < 120; i++) {
    base.set([118, 130, 118, 255], i * 4);
    if (i % 12 < 8 || i === 59) drawing.set([162, 190, 199, 255], i * 4);
  }
  const mixed = drawing.slice();
  for (let i = 0; i < 60; i++) mixed.set([212, 120, 50, 255], i * 4);
  assert.equal(matchDrawingColor(base, mixed, mask, prompt), false);
  for (let y = 0; y < 10; y++) drawing.set([185, 185, 185, 255], (y * 12 + 10) * 4);
  drawing.fill(255, 52 * 4, 53 * 4);
  assert.equal(matchDrawingColor(base, drawing, mask, prompt), true);
  assert.deepEqual([...base.slice(52 * 4, 53 * 4)], [162, 190, 199, 255]);
  assert.deepEqual([...base.slice(58 * 4, 59 * 4)], [118, 130, 118, 255]);
  assert.deepEqual([...base.slice(59 * 4, 60 * 4)], [118, 130, 118, 255]);
});
