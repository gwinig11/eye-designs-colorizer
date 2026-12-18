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

// The reference can be smaller than the result, but must retain the full drawing.
async function fitDrawing(url, budget) {
  if (url.length <= budget) return url;
  const drawing = new Image();
  drawing.src = url;
  await drawing.decode();
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  const longest = Math.max(drawing.naturalWidth, drawing.naturalHeight);
  for (let edge = Math.min(3072, longest); edge >= 512; edge *= 0.75) {
    const scale = edge / longest;
    canvas.width = Math.max(1, Math.round(drawing.naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(drawing.naturalHeight * scale));
    ctx.fillStyle = 'white';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(drawing, 0, 0, canvas.width, canvas.height);
    const jpeg = canvas.toDataURL('image/jpeg', 0.92);
    if (jpeg.length <= budget) return jpeg;
  }
  throw new Error('The drawing and selection are too large. Try a simpler selection.');
}

// Leave room for the JSON and prompt under Vercel's request limit. Only compress
// copies sent to the model. The base image must stay aligned with the full-size mask.
export async function prepareEditImages(source, drawingSrc, mask) {
  const budget = 4_400_000 - mask.length;
  if (source.src.length + drawingSrc.length <= budget) {
    return { image: source.src, originalImage: drawingSrc };
  }
  const canvas = document.createElement('canvas');
  canvas.width = source.naturalWidth;
  canvas.height = source.naturalHeight;
  canvas.getContext('2d').drawImage(source, 0, 0);

  // Preserve fine text on the drawing by trying a high-quality JPEG of the result first.
  const jpeg = canvas.toDataURL('image/jpeg', 0.97);
  const drawingBudget = Math.max(budget / 3, budget - Math.min(source.src.length, jpeg.length));
  const originalImage = await fitDrawing(drawingSrc, drawingBudget);
  const fits = url => url.length + originalImage.length <= budget;
  if (fits(source.src)) return { image: source.src, originalImage };
  if (fits(jpeg)) return { image: jpeg, originalImage };
  for (const quality of [0.90, 0.78, 0.6]) {
    const image = canvas.toDataURL('image/jpeg', quality);
    if (fits(image)) return { image, originalImage };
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
