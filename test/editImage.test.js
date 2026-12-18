import assert from 'node:assert/strict';
import { test } from 'node:test';
import { binarizeMask, copySelectedPixels, prepareEditImages } from '../src/editImage.js';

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

test('preserves every unselected pixel even when the entire model response changes', () => {
  const original = new Uint8ClampedArray([1, 2, 3, 255, 4, 5, 6, 255, 7, 8, 9, 255]);
  const edited = new Uint8ClampedArray(12).fill(255);
  const mask = new Uint8ClampedArray([0, 0, 0, 255, 255, 255, 255, 255, 0, 0, 0, 255]);
  copySelectedPixels(original, edited, mask);
  assert.deepEqual([...original], [1, 2, 3, 255, 255, 255, 255, 255, 7, 8, 9, 255]);
});

test('rejects an empty selection or a result that changes only the background', () => {
  const base = new Uint8ClampedArray(8).fill(255);
  const outsideOnly = new Uint8ClampedArray(base);
  outsideOnly[0] = 0;
  const mask = new Uint8ClampedArray([0, 0, 0, 255, 255, 255, 255, 255]);
  assert.throws(() => binarizeMask(new Uint8ClampedArray(8)), /Select an area/);
  assert.throws(() => copySelectedPixels(base, outsideOnly, mask), /No pixels changed/);
});
