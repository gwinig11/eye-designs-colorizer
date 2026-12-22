import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import handler from '../api/generate.js';

const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
const image = 'data:image/png;base64,' + png;
const body = { prompt: 'Keep the floorplan intact.', image, requestId: 'variation-1' };
const originalKey = process.env.FAL_KEY;

beforeEach(() => {
  process.env.FAL_KEY = 'test-only-key';
});

afterEach(() => {
  if (originalKey === undefined) delete process.env.FAL_KEY;
  else process.env.FAL_KEY = originalKey;
});

async function invoke(payload, method = 'POST') {
  const headers = new Headers();
  const events = [];
  const res = {
    headers, events,
    status(code) { this.code = code; return this; },
    setHeader(name, value) { headers.set(name, value); },
    write(line) { events.push(JSON.parse(line)); },
    json(data) { this.data = data; },
    end() { this.ended = true; }
  };
  await handler({ method, body: payload }, res);
  return res;
}

// Exercise the real SDK's queue protocol without billing an account.
function mockQueue(t, result = { images: [{ url: image }] }) {
  const requests = [];
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    requests.push({ url: new URL(url), ...init });
    if (url.startsWith('https://v3b.fal.media/')) return new Response(Buffer.from(png, 'base64'));
    if (init.method === 'POST') return Response.json({ request_id: 'fal-request' });
    if (url.includes('/status')) return Response.json({ status: 'COMPLETED' });
    return Response.json(result);
  });
  return requests;
}

test('submits a single opaque PNG edit and returns the existing JSON format', async (t) => {
  const calls = mockQueue(t);
  const res = await invoke(body);
  assert.equal(res.code, 200);
  assert.equal(calls.length, 3);
  const [submit, status, result] = calls;
  assert.equal(submit.url.href, 'https://queue.fal.run/google/nano-banana-3/edit');
  assert.equal(new Headers(submit.headers).get('authorization'), 'Key test-only-key');
  assert.equal(new Headers(submit.headers).get('x-fal-store-io'), null);
  assert.equal(status.url.pathname, '/google/nano-banana-3/requests/fal-request/status');
  assert.equal(result.url.pathname, '/google/nano-banana-3/requests/fal-request');
  const input = JSON.parse(submit.body);
  assert.deepEqual(input.image_urls, [image]);
  assert.equal(input.prompt, body.prompt);
  assert.equal(input.aspect_ratio, 'auto');
  assert.equal(input.thinking_level, 'high');
  assert.equal(input.resolution, '2K');
  assert.equal(input.output_format, 'png');
  assert.equal(input.num_images, 1);
  assert.equal(input.limit_generations, true);
  assert.equal(input.background, 'opaque');
  assert.equal(input.sync_mode, false);
  assert.equal(res.data.image, png);
  assert.equal(res.data.requestId, body.requestId);
  assert.equal(res.data.responseId, 'fal-request');
  assert.equal(res.events.length, 0);
});

test('streams the final Aspen PNG and orders the source before both material references', async (t) => {
  const calls = mockQueue(t);
  const res = await invoke({ ...body, styleId: 'aspen-quick-ship', stream: true });
  assert.equal(res.code, 200);
  const input = JSON.parse(calls[0].body);
  assert.match(input.system_prompt, /Image 1 only/);
  assert.equal(input.thinking_level, 'high');
  assert.equal(input.image_urls.length, 3);
  assert.equal(input.image_urls[0], image);
  for (const [i, name] of ['showroom.png', 'display-detail.png'].entries()) {
    const bytes = await readFile('public/style-references/aspen/' + name);
    assert.ok(input.image_urls[i + 1] === 'data:image/png;base64,' + bytes.toString('base64'));
  }
  assert.match(res.headers.get('content-type'), /application\/x-ndjson/);
  assert.deepEqual(res.events.map(e => e.type), ['started', 'completed']);
  assert.equal(res.events[1].image, png);
  assert.equal(res.events[1].responseId, 'fal-request');
  assert.equal(res.ended, true);
});

test('rejects missing credentials, invalid sources and wrong methods before billing', async (t) => {
  const calls = mockQueue(t);
  assert.equal((await invoke(body, 'GET')).code, 405);
  assert.equal((await invoke({ ...body, prompt: ' ' })).code, 400);
  assert.equal((await invoke({ ...body, image: 'https://example.org/plan.png' })).code, 400);
  delete process.env.FAL_KEY;
  assert.equal((await invoke(body)).code, 500);
  assert.equal(calls.length, 0);
});

test('fails cleanly when the result has no PNG', async (t) => {
  mockQueue(t, { images: [] });
  const res = await invoke({ ...body, stream: true });
  assert.deepEqual(res.events.map(e => e.type), ['started', 'error']);
  assert.equal(res.events[1].status, 502);
  assert.equal(res.events[1].image, undefined);
  assert.equal(res.ended, true);
});

test('reports billing failures without exposing raw provider data or retrying', async (t) => {
  const fetchMock = t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ detail: 'Balance exhausted. Private data.' }, { status: 403 })
  );
  const res = await invoke(body);
  assert.equal(res.code, 402);
  assert.match(res.data.error, /credits/);
  assert.doesNotMatch(JSON.stringify(res.data), /Private data|test-only-key/);
  assert.equal(fetchMock.mock.callCount(), 1);
});

test('stops an edit without its original drawing before billing, even with a style selected', async t => {
  const calls = mockQueue(t);
  const res = await invoke({ ...body, mask: image, styleId: 'aspen-quick-ship', stream: true });
  assert.equal(res.code, 400);
  assert.match(res.data.error, /original drawing/);
  assert.equal(calls.length, 0);
});

test('requires an exact match to the drawing even when the user only requests a color', async t => {
  const calls = mockQueue(t);
  const originalImage = 'data:image/jpeg;base64,/9j/2Q==';
  const prompt = 'Make the carpet gray.';
  const res = await invoke({
    ...body, prompt, originalImage, mask: image, styleId: 'aspen-quick-ship', stream: true
  });
  assert.equal(res.code, 200);
  assert.equal(calls.filter(call => call.method === 'POST').length, 1);
  const input = JSON.parse(calls[0].body);
  assert.deepEqual(input.image_urls, [image, originalImage]);
  assert.equal(input.mask_url, image);
  assert.equal(input.prompt, prompt);
  assert.match(input.system_prompt, /masked area of Image 1/);
  assert.match(input.system_prompt, /Always preserve the original linework in Image 1/);
  assert.match(input.system_prompt, /Match the surrounding rendering style in Image 1/);
  assert.match(input.system_prompt, /Always inspect Image 2, the original drawing/);
  assert.match(input.system_prompt, /visible hue/);
  assert.match(input.system_prompt, /Never paste/);
  assert.doesNotMatch(input.system_prompt, /black-and-white drawing/);
  assert.match(input.system_prompt, /Match these details exactly/);
  assert.match(input.system_prompt, /tile size, spacing and hatch direction/);
  assert.doesNotMatch(input.system_prompt, /location guide|Image 3/);
  assert.doesNotMatch(input.system_prompt, /Aspen|material\/color samples/);
  assert.equal(input.thinking_level, 'medium');
  assert.equal(input.resolution, '2K');
  assert.equal(input.output_format, 'png');
  assert.equal(input.num_images, 1);
  assert.equal(res.events.at(-1).image, png);
});

test('includes a selection close-up after the full drawing in the same edit request', async t => {
  const calls = mockQueue(t);
  const originalImage = 'data:image/png;base64,AA==';
  const drawingDetail = 'data:image/png;base64,AQ==';
  const res = await invoke({ ...body, originalImage, drawingDetail, mask: image });
  assert.equal(res.code, 200);
  assert.equal(calls.filter(call => call.method === 'POST').length, 1);
  const input = JSON.parse(calls[0].body);
  assert.deepEqual(input.image_urls, [image, originalImage, drawingDetail]);
  assert.equal(input.mask_url, image);
  assert.ok(input.prompt.startsWith(body.prompt));
  assert.match(input.system_prompt, /Always inspect Image 3, a close-up/);
  assert.doesNotMatch(input.system_prompt, /location guide/);
});

test('separates the exact highlight from the wider mask with or without a detail image', async t => {
  const calls = mockQueue(t);
  const originalImage = 'data:image/png;base64,AA==';
  const selectionGuide = image;
  const mask = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=';
  for (const drawingDetail of [undefined, 'data:image/png;base64,AQ==']) {
    const res = await invoke({ ...body, mask, originalImage, selectionGuide, drawingDetail });
    assert.equal(res.code, 200);
    const input = JSON.parse(calls.findLast(call => call.method === 'POST').body);
    assert.deepEqual(input.image_urls, [image, originalImage, drawingDetail, selectionGuide].filter(Boolean));
    assert.equal(input.mask_url, mask);
    assert.equal(input.thinking_level, 'medium');
    assert.match(input.system_prompt, /White marks the user's exact highlight/);
    assert.match(input.system_prompt, /missed gaps and edges of that same object or surface/);
    assert.match(input.system_prompt, /Leave neighboring objects/);
    assert.equal(input.system_prompt.includes('close-up'), Boolean(drawingDetail));
    assert.equal(input.prompt.includes('Image 3'), Boolean(drawingDetail));
  }
  assert.equal(calls.filter(call => call.method === 'POST').length, 2);
});

test('rejects invalid or misaligned selection guides before billing', async t => {
  const calls = mockQueue(t);
  const larger = Buffer.from(png, 'base64');
  larger.writeUInt32BE(2, 20);
  for (const selectionGuide of [null, '', 'https://example.org/guide.png', 'data:image/jpeg;base64,AQ==',
    'data:image/png;base64,' + larger.toString('base64')]) {
    const res = await invoke({ ...body, mask: image, originalImage: image, selectionGuide });
    assert.equal(res.code, 400);
  }
  assert.equal((await invoke({ ...body, selectionGuide: image })).code, 400);
  assert.equal(calls.length, 0);
});

test('rejects invalid drawing references before sending to fal', async t => {
  const calls = mockQueue(t);
  for (const originalImage of [null, '', {}, 'https://example.org/drawing.png', 'data:text/plain;base64,QQ==']) {
    assert.equal((await invoke({ ...body, mask: image, originalImage })).code, 400);
  }
  assert.equal((await invoke({ ...body, originalImage: image })).code, 400);
  assert.equal((await invoke({ ...body, mask: image, drawingDetail: image })).code, 400);
  assert.equal((await invoke({
    ...body, mask: image, originalImage: image, drawingDetail: 'https://example.org/detail.png'
  })).code, 400);
  assert.equal(calls.length, 0);
});

test('rejects invalid or mismatched masks without falling back to an unmasked request', async t => {
  const calls = mockQueue(t);
  const mismatched = Buffer.from(png, 'base64');
  mismatched.writeUInt32BE(2, 16);
  for (const mask of [null, '', 'https://example.org/mask.png', 'data:image/png;base64,iVBORw0KGgoA',
    'data:image/png;base64,' + mismatched.toString('base64')]) {
    const res = await invoke({ ...body, mask, originalImage: image, stream: true });
    assert.equal(res.code, 400);
  }
  assert.equal(calls.length, 0);
});

test('downloads hosted Fal PNGs without forwarding credentials for both generation and edits', async t => {
  const url = 'https://v3b.fal.media/files/b/example/test.png';
  const calls = mockQueue(t, { images: [{ url }] });
  for (const payload of [body, { ...body, mask: image, originalImage: image }]) {
    const res = await invoke(payload);
    assert.equal(res.data.image, png);
    const [submit, , , download] = calls.splice(0);
    assert.equal(JSON.parse(submit.body).sync_mode, false);
    assert.equal(new Headers(submit.headers).has('x-fal-store-io'), false);
    assert.equal(download.url.href, url);
    assert.equal(new Headers(download.headers).has('authorization'), false);
    assert.equal(download.redirect, 'error');
  }
});

test('does not fetch untrusted result URLs', async t => {
  const calls = mockQueue(t, { images: [{ url: 'https://v3b.fal.media.example.org/files/test.png' }] });
  assert.equal((await invoke(body)).code, 502);
  assert.equal(calls.length, 3);
});
