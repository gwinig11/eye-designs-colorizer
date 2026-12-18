import { wallColors, wantsWallColor } from './wallColor.js';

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

// Grow one pixel at a time from all marked regions. Both the request and the
// returned edit use the same distance limit, with no wrapping between rows.
function grow(area, width, radius, canInclude) {
  const queue = new Uint32Array(area.length);
  let head = 0, tail = 0;
  for (let i = 0; i < area.length; i++) {
    if (area[i]) queue[tail++] = i;
  }
  const initial = tail;
  function visit(i, from) {
    if (area[i] || !canInclude(i, from)) return;
    area[i] = 255;
    queue[tail++] = i;
  }
  for (let step = 0; step < radius && head < tail; step++) {
    const end = tail;
    while (head < end) {
      const i = queue[head++];
      if (i % width) visit(i - 1, i);
      if ((i + 1) % width) visit(i + 1, i);
      if (i >= width) visit(i - width, i);
      if (i + width < area.length) visit(i + width, i);
    }
  }
  return tail > initial;
}

export function expandSelection(mask, width, radius, erased) {
  const area = new Uint8Array(mask.length / 4);
  for (let i = 0; i < area.length; i++) area[i] = mask[i * 4];
  const added = grow(area, width, radius, i => !erased || erased[i * 4 + 3] < 128);
  return added ? area : null;
}

export function buildMask(overlay, erased) {
  const { width, height } = overlay;
  const pixels = overlay.getContext('2d').getImageData(0, 0, width, height);
  const bounds = binarizeMask(pixels.data, width);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  ctx.putImageData(pixels, 0, 0);
  const selectionGuide = canvas.toDataURL('image/png');

  // Give a rough highlight some tolerance, but keep the margin small for fine work.
  const span = Math.max((bounds.right - bounds.left) * width, (bounds.bottom - bounds.top) * height);
  const radius = Math.round(Math.min(Math.min(width, height) * 0.035, Math.max(6, span / 4)));
  const allowed = expandSelection(pixels.data, width, radius, erased);
  if (!allowed) return { pixels, bounds, url: selectionGuide };

  const expanded = ctx.createImageData(width, height);
  for (let i = 0; i < allowed.length; i++) {
    const p = i * 4;
    expanded.data[p] = expanded.data[p + 1] = expanded.data[p + 2] = allowed[i];
    expanded.data[p + 3] = 255;
  }
  ctx.putImageData(expanded, 0, 0);
  return { pixels, bounds, allowed, radius, selectionGuide, url: canvas.toDataURL('image/png') };
}

// Give small lettering and linework enough pixels to read without losing the full drawing.
function drawingDetail(drawing, { left, top, right, bottom }, marginX, marginY) {
  const { naturalWidth: width, naturalHeight: height } = drawing;
  const padX = Math.max((right - left) * 0.15, 0.01, marginX);
  const padY = Math.max((bottom - top) * 0.15, 0.01, marginY);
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

export async function prepareEditImages(source, drawingSrc, { url, bounds, selectionGuide = '', radius = 0 }) {
  if (!drawingSrc) throw new Error('This edit needs the original drawing for this result.');
  // Leave room for the JSON and prompt under Vercel's request limit.
  const budget = 4_400_000 - url.length - selectionGuide.length;
  const smallArea = bounds.right - bounds.left < 0.5 && bounds.bottom - bounds.top < 0.5;
  let images = { image: source.src, originalImage: drawingSrc };
  const needsCompression = source.src.length + drawingSrc.length > budget;
  if (!smallArea && !needsCompression) return images;

  const drawing = new Image();
  drawing.src = drawingSrc;
  await drawing.decode();
  if (needsCompression) images = fitImages(source, drawing, budget);
  if (smallArea) {
    // Include any missed edges in the close-up, even for a long, narrow stroke.
    const detail = drawingDetail(drawing, bounds, radius / source.naturalWidth, radius / source.naturalHeight);
    // The full drawing takes priority over the optional close-up.
    if (images.image.length + images.originalImage.length + detail.length <= budget) {
      images.drawingDetail = detail;
    }
  }
  return images;
}

// A tiny hole surrounded by brush strokes can contain a seam or pattern
// that looks different from its neighbors. Trust the model there. Flood from
// outside the margin, the page boundary and erased areas to exclude open space.
function findMissedSpots(pixels, allowed) {
  const { data, width } = pixels;
  const open = new Uint8Array(allowed.length);
  for (let i = 0; i < allowed.length; i++) {
    if (data[i * 4] || !allowed[i]) continue;
    if (i % width === 0 || (i + 1) % width === 0 ||
        !allowed[i - 1] || !allowed[i + 1] || !allowed[i - width] || !allowed[i + width]) {
      open[i] = 255;
    }
  }
  grow(open, width, Infinity, i => allowed[i] && !data[i * 4]);
  for (let i = 0; i < allowed.length; i++) {
    open[i] = allowed[i] && !data[i * 4] && !open[i] ? 255 : 0;
  }
  return open;
}

// An exterior change must connect to a real change inside the user's highlight.
// Ignore compression noise and stop when the color change abruptly switches
// (for example, from darkening a carpet to lightening a neighboring chair).
export function connectedChanges(original, edited, { pixels, allowed, radius }) {
  if (!allowed) return null;
  const changed = new Uint8Array(allowed.length);
  function continuesEdit(i, from = i) {
    if (!allowed[i]) return false;
    let magnitude = 0;
    for (let channel = 0; channel < 3; channel++) {
      const p = i * 4 + channel, prev = from * 4 + channel;
      const delta = edited[p] - original[p];
      const previousDelta = edited[prev] - original[prev];
      if (Math.abs(delta - previousDelta) > 64) return false;
      magnitude = Math.max(magnitude, Math.abs(delta));
    }
    return magnitude >= 12;
  }
  for (let i = 0; i < allowed.length; i++) {
    if (pixels.data[i * 4] && continuesEdit(i)) changed[i] = 255;
  }
  const added = grow(changed, pixels.width, radius, continuesEdit);
  return added ? changed : null;
}

export function matchDrawingColor(base, drawing, { pixels, allowed, radius }, prompt) {
  if (!wantsWallColor(prompt)) return false;
  const match = wallColors(base, drawing, pixels);
  if (!match) return false;
  const { area, matches, paint, delta } = match;
  if (delta.every(v => Math.abs(v) < 2)) throw new Error('The wall already matches the original color.');
  if (allowed) grow(area, pixels.width, radius, i => allowed[i] && matches(i));
  // Bridge hairline gaps in the hatching only on the same paint within the brush.
  const { width } = pixels;
  grow(area, width, 1, i => pixels.data[i * 4] && paint(i) && (
    (i % width && (i + 1) % width && area[i - 1] && area[i + 1]) ||
    (area[i - width] && area[i + width])
  ));
  // Shift the existing color so shading and fine texture survive.
  for (let i = 0; i < area.length; i++) {
    if (!area[i]) continue;
    for (let c = 0; c < 3; c++) base[i * 4 + c] += delta[c];
  }
  return true;
}

export async function tryWallColor(source, drawingSrc, mask, prompt) {
  if (!drawingSrc || !wantsWallColor(prompt)) return null;
  const { width, height } = mask.pixels;
  const drawing = new Image();
  drawing.src = drawingSrc;
  await drawing.decode();
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(source, 0, 0);
  const base = ctx.getImageData(0, 0, width, height);
  // Sample the apparent fill of fine CAD hatching rather than individual ink lines.
  const scale = Math.min(1, 600 / Math.min(width, height));
  const w = Math.round(width * scale), h = Math.round(height * scale);
  ctx.fillStyle = 'white';
  ctx.fillRect(0, 0, w, h);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(drawing, 0, 0, w, h);
  if (scale < 1) ctx.drawImage(canvas, 0, 0, w, h, 0, 0, width, height);
  const reference = ctx.getImageData(0, 0, width, height);
  if (!matchDrawingColor(base.data, reference.data, mask, prompt)) return null;
  ctx.putImageData(base, 0, 0);
  return canvas.toDataURL('image/png');
}

export async function applySelection(source, generatedUrl, mask) {
  const generated = new Image();
  generated.src = generatedUrl;
  await generated.decode();
  const { width, height } = mask.pixels;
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
  copySelectedPixels(original.data, edited.data, mask);
  ctx.putImageData(original, 0, 0);
  return canvas.toDataURL('image/png');
}

// Enforce the selection locally even if the model modifies the whole frame.
export function copySelectedPixels(original, edited, mask) {
  const connected = connectedChanges(original, edited, mask);
  const gaps = mask.allowed && findMissedSpots(mask.pixels, mask.allowed);
  const base = new Uint32Array(original.buffer, original.byteOffset, original.length / 4);
  const next = new Uint32Array(edited.buffer, edited.byteOffset, edited.length / 4);
  let changed = false;
  for (let i = 0; i < base.length; i++) {
    if ((mask.pixels.data[i * 4] || connected?.[i] || gaps?.[i]) && base[i] !== next[i]) {
      base[i] = next[i];
      changed = true;
    }
  }
  if (!changed) throw new Error('No pixels changed. Try a larger selection or a more specific prompt.');
}
