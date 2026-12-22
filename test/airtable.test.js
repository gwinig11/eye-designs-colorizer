import { test } from 'node:test';
import assert from 'node:assert/strict';
import handler from '../api/log-airtable.js';
import { logEditToAirtable, startImageRequest } from '../src/airtable.js';

const batchId = 'rec1234567890abcd';
const editId = 'rec9876543210abcd';
const src = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const beforeSrc = 'data:image/jpeg;base64,/9j/2Q==';
const edit = { prompt: 'Make the wall blue.', beforeSrc, src, resultNumber: 3, followUp: false };
const post = body => fetch('/api/log-airtable', { method: 'POST', body: JSON.stringify(body) });

// Run the browser logger through the real server handler with Airtable stubbed.
function mockAirtable(t, failUpload = false, intercept) {
  const oldKey = process.env.AIRTABLE_API_KEY;
  process.env.AIRTABLE_API_KEY = 'test-only';
  t.after(() => {
    if (oldKey === undefined) delete process.env.AIRTABLE_API_KEY;
    else process.env.AIRTABLE_API_KEY = oldKey;
  });
  const calls = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    const body = init.body && JSON.parse(init.body);
    if (url === '/api/log-airtable') {
      const res = {
        status(code) { this.code = code; return this; },
        json(value) { return Response.json(value, { status: this.code }); }
      };
      return handler({ method: init.method, body }, res);
    }
    const path = decodeURIComponent(new URL(url).pathname);
    calls.push({ path, body, method: init.method });
    const response = intercept?.(path, init);
    if (response) return response;
    if (path.endsWith('/uploadAttachment')) {
      return failUpload ? Response.json({}, { status: 503 }) : Response.json({ ok: true });
    }
    return Response.json({ records: [{ id: path.endsWith('/Image Edits') ? editId : batchId }] });
  });
  return calls;
}

test('logs the preview in a separate record linked to its batch', async t => {
  const calls = mockAirtable(t);
  const request = startImageRequest({ originalImage: src, style: 'Soft Neutral' });
  request.addResult(src, 1);
  const batch = request.getRecordId();
  await request.finish();
  await logEditToAirtable(batch, edit);
  assert.equal(calls.length, 7);
  assert.equal(calls.splice(3, 1)[0].method, 'PATCH');
  assert.ok(calls[0].path.endsWith('/Image Requests'));
  assert.ok(calls.slice(1, 3).every(c => c.path.endsWith('/' + batchId + '/Gallery/uploadAttachment')));
  assert.ok(calls[3].path.endsWith('/Image Edits'));
  const fields = calls[3].body.records[0].fields;
  assert.equal(fields.Prompt, edit.prompt);
  assert.equal(fields.Type, 'Edit');
  assert.equal(fields['Result Number'], 3);
  assert.ok(Number.isFinite(Date.parse(fields['Edited At'])));
  assert.deepEqual(fields['Image Request'], [batchId]);
  assert.ok(calls[4].path.endsWith('/' + editId + '/fldWwhRnCgO2bVZ0e/uploadAttachment'));
  assert.equal(calls[4].body.file, beforeSrc.split(',')[1]);
  assert.equal(calls[4].body.filename, 'before.jpg');
  assert.ok(calls[5].path.endsWith('/' + editId + '/fldWMhjU2vCPH5C1s/uploadAttachment'));
  assert.equal(calls[5].body.file, src.split(',')[1]);
  assert.equal(calls[5].body.filename, 'after.png');
});

test('links a follow-up to the original request', async t => {
  const calls = mockAirtable(t);
  await logEditToAirtable(batchId, { ...edit, beforeSrc: src, src: beforeSrc, followUp: true, prompt: 'Lighter, please.' });
  const fields = calls[0].body.records[0].fields;
  assert.equal(fields.Type, 'Follow-up');
  assert.equal(fields.Prompt, 'Lighter, please.');
  assert.deepEqual(fields['Image Request'], [batchId]);
  assert.equal(calls.length, 3);
  assert.equal(calls[1].body.file, src.split(',')[1]);
  assert.equal(calls[2].body.file, beforeSrc.split(',')[1]);
});

test('rejects malformed edit details before creating a record or fetching an external URL', async t => {
  const calls = mockAirtable(t);
  for (const overrides of [{ prompt: ' ' }, { resultNumber: 0 }]) {
    await assert.rejects(logEditToAirtable(batchId, { ...edit, ...overrides }), /Invalid edit/);
  }
  await assert.rejects(logEditToAirtable(null, edit), /Missing original/);
  assert.equal((await post({ ...edit, action: 'createEdit' })).status, 400);
  await assert.rejects(logEditToAirtable('not-a-record', edit), /Invalid edit/);
  assert.equal(calls.length, 0);
});

test('an attachment failure leaves the prompt and original request intact', async t => {
  const calls = mockAirtable(t, true);
  await assert.rejects(logEditToAirtable(batchId, edit), /503/);
  assert.deepEqual(calls.map(call => call.method), ['POST', 'POST', 'POST']);
});

test('limits uploads to the new edit row and the two image fields', async t => {
  const calls = mockAirtable(t);
  const { uploadKey, recordId } = await (await post({ ...edit, batchId, action: 'createEdit' })).json();
  const data = { action: 'editImage', recordId, uploadKey, side: 'before', source: src };
  assert.equal((await post({ ...data, recordId: batchId })).status, 403);
  assert.equal((await post({ ...data, uploadKey: 'invalid' })).status, 403);
  assert.equal((await post({ ...data, side: 'Gallery' })).status, 400);
  assert.equal((await post({ ...data, source: 'https://example.com/image.png' })).status, 400);
  assert.equal(calls.length, 1);
});

test('a previous client can still log the returned image after the field rename', async t => {
  const calls = mockAirtable(t);
  const res = await post({ action: 'edit', prompt: edit.prompt, followUp: true, resultNumber: 1, source: src });
  assert.equal(res.status, 200);
  assert.equal(calls.length, 2);
  assert.ok(calls[1].path.endsWith('/fldWMhjU2vCPH5C1s/uploadAttachment'));
});

test('creates the request immediately and keeps three results when a fourth times out', async t => {
  const calls = mockAirtable(t);
  const request = startImageRequest({ originalImage: src, requestStartTime: '2026-12-21T15:57:37Z' });
  assert.equal(await request.getRecordId(), batchId);
  assert.equal(calls[0].body.records[0].fields['Request Completion Time'], undefined);
  for (const i of [2, 1, 3]) request.addResult(src, i);
  await request.finish();
  assert.deepEqual(calls.filter(c => c.body.filename).map(c => c.body.filename),
    ['original-upload.png', 'colorized-result-2.png', 'colorized-result-1.png', 'colorized-result-3.png']);
  const patch = calls.find(c => c.method === 'PATCH');
  assert.ok(patch.path.endsWith('/Image Requests/' + batchId));
  assert.ok(Date.parse(patch.body.fields['Request Completion Time']));
});

test('failed gallery uploads preserve the row, later attempts and edit link', async t => {
  const calls = mockAirtable(t, true);
  const request = startImageRequest({ originalImage: src });
  request.addResult(src, 1);
  await request.finish();
  assert.equal(await request.getRecordId(), batchId);
  assert.equal(calls.filter(c => c.path.endsWith('/uploadAttachment')).length, 2);
  assert.ok(!calls.some(c => c.method === 'DELETE'));
  await assert.rejects(logEditToAirtable(request.getRecordId(), edit), /503/);
  assert.deepEqual(calls.find(c => c.path.endsWith('/Image Edits')).body.records[0].fields['Image Request'], [batchId]);
});

test('old clients cannot delete incomplete rows or change arbitrary completion times', async t => {
  const calls = mockAirtable(t);
  for (const action of ['delete', 'finish']) {
    assert.ok(!(await post({action, recordId: batchId})).ok);
  }
  assert.equal(calls.length, 0);
});

test('saves the linked row and uploads the other side even if one image cannot be prepared', async t => {
  const calls = mockAirtable(t);
  await assert.rejects(logEditToAirtable(batchId, { ...edit, beforeSrc: 'https://example.com/file.png' }), /Invalid edit/);
  assert.deepEqual(calls[0].body.records[0].fields['Image Request'], [batchId]);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].body.filename, 'after.png');
});

test('recovers a lost create response once for concurrent edits without duplicating the request', async t => {
  const requestStartTime = '2026-12-21T15:57:37.123Z';
  const calls = mockAirtable(t, false, (path, init) => {
    if (!path.endsWith('/Image Requests')) return;
    if (init.method === 'POST') throw new Error('Response lost');
    return Response.json({ records: [
      { id: editId, fields: { 'Request Start Time': '2026-12-21T15:57:37.999Z' } },
      { id: batchId, fields: { 'Request Start Time': requestStartTime } }
    ] });
  });
  const request = startImageRequest({ originalImage: src, requestStartTime });
  await assert.rejects(request.getRecordId(), /lost/);
  await Promise.all([false, true].map(followUp => logEditToAirtable(request.getRecordId(), { ...edit, followUp })));
  assert.equal(calls.filter(c => c.path.endsWith('/Image Requests')).length, 2);
  const edits = calls.filter(c => c.path.endsWith('/Image Edits'));
  assert.equal(edits.length, 2);
  for (const call of edits) assert.deepEqual(call.body.records[0].fields['Image Request'], [batchId]);
});

test('recreates a missing parent before logging an edit after a failed initial save', async t => {
  let attempts = 0;
  const calls = mockAirtable(t, false, (path, init) => {
    if (!path.endsWith('/Image Requests')) return;
    if (init.method === 'POST' && ++attempts === 1) return Response.json({}, { status: 503 });
    if (!init.method) return Response.json({ records: [] });
  });
  const request = startImageRequest({ originalImage: src, requestStartTime: '2026-12-21T15:57:37.123Z' });
  await assert.rejects(request.getRecordId(), /503/);
  await logEditToAirtable(request.getRecordId(), edit);
  assert.equal(attempts, 2);
  assert.deepEqual(calls[2].body, calls[0].body);
  assert.deepEqual(calls[3].body.records[0].fields['Image Request'], [batchId]);
});
