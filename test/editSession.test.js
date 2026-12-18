import { test } from 'node:test';
import assert from 'node:assert/strict';
import { editRequest, savedEdit } from '../src/editSession.js';

test('a standalone edit sends just the requested prompt', () => {
  const first = editRequest([], 'Make the carpet gray.');
  assert.equal(first.prompt, 'Make the carpet gray.');
  assert.deepEqual(first.instructions, [first.prompt]);
});

test('a follow-up uses the chosen branch and keeps the newest instruction separate', () => {
  const first = editRequest([], 'Make the carpet gray.');
  const darker = editRequest(first.instructions, 'Darker.');
  const lighter = editRequest(first.instructions, 'Lighter.');
  assert.match(lighter.prompt, /Make the carpet gray/);
  assert.match(lighter.prompt, /Lighter\.$/);
  assert.doesNotMatch(lighter.prompt, /Darker/);
  assert.deepEqual(darker.instructions, [first.prompt, 'Darker.']);
  assert.deepEqual(first.instructions, [first.prompt]);
});

test('long sessions retain the first target and recent adjustments without stacking prompt wrappers', () => {
  let current = editRequest([], 'Change the frame display.');
  for (let i = 1; i <= 12; i++) current = editRequest(current.instructions, 'Adjustment ' + i);
  assert.deepEqual(current.instructions, ['Change the frame display.', 'Adjustment 10', 'Adjustment 11', 'Adjustment 12']);
  assert.equal(current.prompt.match(/Refine the same/g).length, 1);
});

test('kept edits remember their area and context until the initial result is restored', () => {
  const slot = { src: 'first', drawingSrc: 'drawing' };
  const lastEdit = { strokes: [{ tool: 'Brush' }, { tool: 'Erase' }], instructions: ['Gray'] };
  const first = { ...slot, ...savedEdit(slot, 'gray', { left: 0.1 }, lastEdit) };
  assert.equal(first.lastEdit, lastEdit);
  const refined = { ...first, ...savedEdit(first, 'silver', first.editBounds, { ...lastEdit, instructions: ['Gray', 'Lighter'] }) };
  assert.equal(refined.initialResultSrc, slot.src);
  assert.equal(refined.drawingSrc, slot.drawingSrc);
  assert.deepEqual(refined.lastEdit.instructions, ['Gray', 'Lighter']);
  assert.deepEqual(savedEdit(refined, 'first', null, null), {
    src: 'first', initialResultSrc: null, editBounds: null, lastEdit: null
  });
});
