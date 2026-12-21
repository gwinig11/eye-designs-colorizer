import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PDFDocument, decodePDFRawStream } from 'pdf-lib';
import { createResultPdf } from '../src/resultPdf.js';

test('a square result is centered without stretching on one landscape Letter page', async () => {
  const pixel = Uint8Array.from(atob(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
  ), c => c.charCodeAt(0));
  const pdf = await PDFDocument.load(await createResultPdf(pixel));
  assert.equal(pdf.getPageCount(), 1);
  const [page] = pdf.getPages();
  assert.deepEqual(page.getSize(), { width: 792, height: 612 });

  const stream = page.node.Contents().lookup(0);
  const commands = new TextDecoder().decode(decodePDFRawStream(stream).decode());
  assert.match(commands, /1 0 0 1 90 0 cm/);
  assert.match(commands, /612 0 0 612 0 0 cm/);
  assert.match(commands, /\/Image-\S+ Do/);
});
