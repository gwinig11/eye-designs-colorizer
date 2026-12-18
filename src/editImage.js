// The translucent overlay is for display only. Submit a strictly black/white mask.
export function binarizeMask(data, width = data.length / 4) {
  const height = data.length / 4 / width;
  let left = width, top = height, right = 0, bottom = 0;
  for (let i = 0; i < data.length; i += 4) {
    const value = data[i + 3] >= 128 ? 255 : 0;
    data[i] = data[i + 1] = data[i + 2] = value;
    data[i + 3] = 255;
    if (!value) continue;
    const x = (i / 4) % width;
    const y = Math.floor(i / 4 / width);
    left = Math.min(left, x);
    top = Math.min(top, y);
    right = Math.max(right, x + 1);
    bottom = Math.max(bottom, y + 1);
  }
  if (!right) throw new Error('Select an area before applying an edit.');
  // The original drawing and the generated result can have different resolutions.
  return { left: left / width, top: top / height, right: right / width, bottom: bottom / height };
}

export function buildMask(overlay) {
  const { width, height } = overlay;
  const pixels = overlay.getContext('2d').getImageData(0, 0, width, height);
  const bounds = binarizeMask(pixels.data, width);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  canvas.getContext('2d').putImageData(pixels, 0, 0);
  return { pixels, bounds, url: canvas.toDataURL('image/png') };
}

// Give small lettering and linework enough pixels to read without losing the full drawing.
function drawingDetail(drawing, { left, top, right, bottom }) {
  const { naturalWidth: width, naturalHeight: height } = drawing;
  const padX = Math.max((right - left) * 0.15, 0.01);
  const padY = Math.max((bottom - top) * 0.15, 0.01);
  const x = Math.max(0, Math.floor((left - padX) * width));
  const y = Math.max(0, Math.floor((top - padY) * height));
  const w = Math.min(width, Math.ceil((right + padX) * width)) - x;
  const h = Math.min(height, Math.ceil((bottom + padY) * height)) - y;
  const scale = 576 / Math.max(w, h);
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(w * scale));
  canvas.height = Math.max(1, Math.round(h * scale));
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = 'white';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(drawing, x, y, w, h, 0, 0, canvas.width, canvas.height);
  const png = canvas.toDataURL('image/png');
  return png.length < 200_000 ? png : canvas.toDataURL('image/jpeg', 0.9);
}

// The reference can be smaller than the result, but must retain the full drawing.
function fitDrawing(drawing, budget) {
  if (drawing.src.length <= budget) return drawing.src;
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

// Only compress copies sent to the model. The base image must stay aligned with the full-size mask.
function fitImages(source, drawing, budget) {
  const canvas = document.createElement('canvas');
  canvas.width = source.naturalWidth;
  canvas.height = source.naturalHeight;
  canvas.getContext('2d').drawImage(source, 0, 0);

  // Preserve fine text on the drawing by trying a high-quality JPEG of the result first.
  const jpeg = canvas.toDataURL('image/jpeg', 0.97);
  const drawingBudget = Math.max(budget / 3, budget - Math.min(source.src.length, jpeg.length));
  const originalImage = fitDrawing(drawing, drawingBudget);
  const fits = url => url.length + originalImage.length <= budget;
  if (fits(source.src)) return { image: source.src, originalImage };
  if (fits(jpeg)) return { image: jpeg, originalImage };
  for (const quality of [0.90, 0.78, 0.6]) {
    const image = canvas.toDataURL('image/jpeg', quality);
    if (fits(image)) return { image, originalImage };
  }
  throw new Error('This image and selection are too large. Try a simpler selection.');
}

export async function prepareEditImages(source, drawingSrc, { url, bounds }) {
  // Leave room for the JSON and prompt under Vercel's request limit.
  const budget = 4_400_000 - url.length;
  const smallArea = bounds.right - bounds.left < 0.5 && bounds.bottom - bounds.top < 0.5;
  let images = { image: source.src, originalImage: drawingSrc };
  const needsCompression = source.src.length + drawingSrc.length > budget;
  if (!smallArea && !needsCompression) return images;

  const drawing = new Image();
  drawing.src = drawingSrc;
  await drawing.decode();
  if (needsCompression) images = fitImages(source, drawing, budget);
  if (smallArea) {
    const detail = drawingDetail(drawing, bounds);
    // The full drawing takes priority over the optional close-up.
    if (images.image.length + images.originalImage.length + detail.length <= budget) {
      images.drawingDetail = detail;
    }
  }
  return images;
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
