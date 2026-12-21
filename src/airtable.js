const postAirtableLogAction = async (payload) => {
  const response = await fetch('/api/log-airtable', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json'
    },
    keepalive: payload.action === 'create' || payload.action === 'finish',
    body: JSON.stringify(payload)
  });

  const body = await response.json().catch(() => null);

  if (!response.ok) {
    throw new Error(body?.error || `Airtable logging failed with status ${response.status}`);
  }

  return body;
};

// Save the row independently of generation and attachment failures. Each batch
// owns its queue so a new request cannot redirect an earlier upload.
export function startImageRequest({ originalImage, style, specialInstructions, requestStartTime }) {
  const created = postAirtableLogAction({
    action: 'create', style, specialInstructions, requestStartTime
  }).catch(error => {
    console.error('Failed to create Airtable request:', error);
    return null;
  });
  let uploads = Promise.resolve();
  function enqueue(image, name) {
    uploads = uploads.then(async () => {
      const record = await created;
      if (!record) return;
      const source = await monitoringImage(image, true);
      const ext = source.startsWith('data:image/jpeg;') ? 'jpg' :
        source.startsWith('data:image/webp;') ? 'webp' : 'png';
      await postAirtableLogAction({
        action: 'upload', recordId: record.recordId, source, filename: name + '.' + ext
      });
    }).catch(error => console.error('Failed to upload Airtable attachment:', name, error));
  }
  enqueue(originalImage, 'original-upload');
  return {
    recordId: created.then(record => record?.recordId ?? null),
    addResult(image, number) { enqueue(image, 'colorized-result-' + number); },
    async finish() {
      const requestCompletionTime = new Date().toISOString();
      const record = await created;
      if (!record) return;
      await uploads;
      await postAirtableLogAction({ action: 'finish', ...record, requestCompletionTime })
        .catch(error => console.error('Failed to save Airtable completion time:', error));
    }
  };
}

// Leave room for JSON and the prompt under the hosting request limit.
// Only compress the monitoring copy. The preview and download stay lossless.
async function monitoringImage(src, gallery = false) {
  if (typeof src !== 'string' || !(/^data:image\/(png|jpeg);base64,/.test(src) ||
      (gallery && src.startsWith('data:image/webp;base64,')))) {
    throw new Error('Invalid edit image.');
  }
  if (src.length <= (gallery ? 500_000 : 4_300_000)) return src;
  const image = new Image();
  image.src = src;
  await image.decode();
  const canvas = document.createElement('canvas');
  const scale = gallery ? Math.min(1, 2048 / Math.max(image.naturalWidth, image.naturalHeight)) : 1;
  canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = 'white';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
  for (const quality of gallery ? [0.9, 0.8, 0.65] : [0.97, 0.9, 0.8, 0.65]) {
    const jpeg = canvas.toDataURL('image/jpeg', quality);
    if (jpeg.length <= 4_300_000) return jpeg;
  }
  throw new Error('The monitoring image is too large.');
}

export async function logEditToAirtable(batchRecord, { prompt, beforeSrc, src, resultNumber, followUp }) {
  // The original batch may still be uploading while the first edit finishes.
  const [batchId, before, after] = await Promise.all([
    batchRecord, monitoringImage(beforeSrc), monitoringImage(src)
  ]);
  const { recordId, uploadKey } = await postAirtableLogAction({
    action: 'createEdit', batchId, prompt, resultNumber, followUp
  });
  // Each full-size image gets its own request and the same edit record.
  await Promise.all([
    postAirtableLogAction({ action: 'editImage', recordId, uploadKey, side: 'before', source: before }),
    postAirtableLogAction({ action: 'editImage', recordId, uploadKey, side: 'after', source: after })
  ]);
  return recordId;
}
