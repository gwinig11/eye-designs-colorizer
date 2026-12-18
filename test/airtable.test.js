import { test } from 'node:test';
import assert from 'node:assert/strict';
import handler from '../api/log-airtable.js';
import { logEditToAirtable, logImagesToAirtable } from '../src/airtable.js';

const batchId = 'rec1234567890abcd';
const editId = 'rec9876543210abcd';
const src = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const edit = { prompt: 'Make the wall blue.', src, resultNumber: 3, followUp: false };

// Run the browser logger through the real server handler with Airtable stubbed.
function mockAirtable(t, failUpload = false) {
  const oldKey = process.env.AIRTABLE_API_KEY;
  process.env.AIRTABLE_API_KEY = 'test-only';
  t.after(() => {
    if (oldKey === undefined) delete process.env.AIRTABLE_API_KEY;
    else process.env.AIRTABLE_API_KEY = oldKey;
  });
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const body = JSON.parse(init.body);
    if (url === '/api/log-airtable') {
      const res = {
        status(code) { this.code = code; return this; },
        json(value) { return Response.json(value, { status: this.code }); }
      };
      return handler({ method: init.method, body }, res);
    }
    const path = decodeURIComponent(new URL(url).pathname);
    calls.push({ path, body, method: init.method });
    if (path.endsWith('/uploadAttachment')) {
      return failUpload ? Response.json({}, { status: 503 }) : Response.json({ ok: true });
    }
    return Response.json({ records: [{ id: path.endsWith('/Image Edits') ? editId : batchId }] });
  });
  return calls;
}

test('logs the preview in a separate record linked to its batch, even while uploads are pending', async t => {
  const calls = mockAirtable(t);
  const batch = logImagesToAirtable({ originalImage: src, generatedImages: [src], style: 'Soft Neutral' });
  await logEditToAirtable(batch, edit);
  assert.equal(calls.length, 5);
  assert.ok(calls[0].path.endsWith('/Image Requests'));
  assert.ok(calls.slice(1, 3).every(c => c.path.endsWith('/' + batchId + '/Gallery/uploadAttachment')));
  assert.ok(calls[3].path.endsWith('/Image Edits'));
  const fields = calls[3].body.records[0].fields;
  assert.equal(fields.Prompt, edit.prompt);
  assert.equal(fields.Type, 'Edit');
  assert.equal(fields['Result Number'], 3);
  assert.ok(Number.isFinite(Date.parse(fields['Edited At'])));
  assert.deepEqual(fields['Image Request'], [batchId]);
  assert.ok(calls[4].path.endsWith('/' + editId + '/Result/uploadAttachment'));
  assert.equal(calls[4].body.file, src.split(',')[1]);
});

test('records a follow-up even when there is no complete batch', async t => {
  const calls = mockAirtable(t);
  await logEditToAirtable(null, { ...edit, followUp: true, prompt: 'Lighter, please.' });
  const fields = calls[0].body.records[0].fields;
  assert.equal(fields.Type, 'Follow-up');
  assert.equal(fields.Prompt, 'Lighter, please.');
  assert.equal(fields['Image Request'], undefined);
  assert.equal(calls.length, 2);
});

test('rejects malformed edit details before creating a record or fetching an external URL', async t => {
  const calls = mockAirtable(t);
  for (const overrides of [{ prompt: ' ' }, { resultNumber: 0 }, { src: 'https://example.com/file.png' }]) {
    await assert.rejects(logEditToAirtable(null, { ...edit, ...overrides }), /Invalid edit/);
  }
  await assert.rejects(logEditToAirtable('not-a-record', edit), /Invalid edit/);
  assert.equal(calls.length, 0);
});

test('an attachment failure leaves the prompt and original request intact', async t => {
  const calls = mockAirtable(t, true);
  await assert.rejects(logEditToAirtable(batchId, edit), /503/);
  assert.deepEqual(calls.map(call => call.method), ['POST', 'POST']);
});
