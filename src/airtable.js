const createAirtableUploadQueue = (originalImage, generatedImages) => (
  generatedImages.flatMap((generatedImage, idx) => [
    {
      source: originalImage,
      filename: `original-upload-${idx + 1}.png`
    },
    {
      source: generatedImage,
      filename: `colorized-result-${idx + 1}.png`
    }
  ])
);

const postAirtableLogAction = async (payload) => {
  const response = await fetch('/api/log-airtable', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(payload)
  });

  const body = await response.json().catch(() => null);

  if (!response.ok) {
    throw new Error(body?.error || `Airtable logging failed with status ${response.status}`);
  }

  return body;
};

export const logImagesToAirtable = async ({
  originalImage,
  generatedImages,
  style,
  specialInstructions,
  requestStartTime,
  requestCompletionTime
}) => {
  const { recordId } = await postAirtableLogAction({
    action: 'create',
    style,
    specialInstructions,
    requestStartTime,
    requestCompletionTime
  });
  const uploadQueue = createAirtableUploadQueue(originalImage, generatedImages);

  try {
    for (const attachment of uploadQueue) {
      await postAirtableLogAction({
        action: 'upload',
        recordId,
        ...attachment
      });
    }
  } catch (err) {
    await postAirtableLogAction({
      action: 'delete',
      recordId
    }).catch((deleteErr) => {
      console.error("Failed to delete incomplete Airtable record:", deleteErr);
    });

    throw err;
  }

  return recordId;
};

// Leave room for JSON and the prompt under the hosting request limit.
// Only compress the monitoring copy. The preview and download stay lossless.
async function monitoringImage(src) {
  if (typeof src !== 'string' || !/^data:image\/(png|jpeg);base64,/.test(src)) {
    throw new Error('Invalid edit image.');
  }
  if (src.length <= 4_300_000) return src;
  const image = new Image();
  image.src = src;
  await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  canvas.getContext('2d').drawImage(image, 0, 0);
  for (const quality of [0.97, 0.9, 0.8, 0.65]) {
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
