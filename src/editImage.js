// The translucent overlay is for display only. Submit a strictly black/white mask.
export function binarizeMask(data) {
  let selected = 0;
  for (let i = 0; i < data.length; i += 4) {
    const value = data[i + 3] >= 128 ? 255 : 0;
    data[i] = data[i + 1] = data[i + 2] = value;
    data[i + 3] = 255;
    if (value) selected++;
  }
  if (!selected) throw new Error('Select an area before applying an edit.');
}

export function buildMask(overlay) {
  const { width, height } = overlay;
  const pixels = overlay.getContext('2d').getImageData(0, 0, width, height);
  binarizeMask(pixels.data);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  canvas.getContext('2d').putImageData(pixels, 0, 0);
  return { pixels, url: canvas.toDataURL('image/png') };
}

// Large 2K PNGs can exceed the hosting request limit after base64 encoding.
// Only compress the model input. Keep the original for the final composite.
export function prepareEditSource(source, mask) {
  const fits = url => url.length + mask.length < 4_400_000;
  if (fits(source.src)) return source.src;
  const canvas = document.createElement('canvas');
  canvas.width = source.naturalWidth;
  canvas.height = source.naturalHeight;
  canvas.getContext('2d').drawImage(source, 0, 0);
  for (const quality of [0.97, 0.90, 0.78, 0.6]) {
    const url = canvas.toDataURL('image/jpeg', quality);
    if (fits(url)) return url;
  }
  throw new Error('This image and selection are too large. Try a simpler selection.');
}

export async function applySelection(source, generatedUrl, mask) {
  const generated = new Image();
  generated.src = generatedUrl;
  await generated.decode();
  const { width, height } = mask;
  if (generated.naturalWidth !== width || generated.naturalHeight !== height) {
    throw new Error('The edit changed the image size. Your result is unchanged. Try again.');
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(source, 0, 0);
  const original = ctx.getImageData(0, 0, width, height);
  ctx.drawImage(generated, 0, 0);
  const edited = ctx.getImageData(0, 0, width, height);
  copySelectedPixels(original.data, edited.data, mask.data);
  ctx.putImageData(original, 0, 0);
  return canvas.toDataURL('image/png');
}

// Enforce the selection locally even if the model modifies the whole frame.
export function copySelectedPixels(original, edited, mask) {
  const base = new Uint32Array(original.buffer, original.byteOffset, original.length / 4);
  const next = new Uint32Array(edited.buffer, edited.byteOffset, edited.length / 4);
  let changed = false;
  for (let i = 0; i < base.length; i++) {
    if (mask[i * 4] === 255 && base[i] !== next[i]) {
      base[i] = next[i];
      changed = true;
    }
  }
  if (!changed) throw new Error('No pixels changed. Try a larger selection or a more specific prompt.');
}
