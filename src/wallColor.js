// Only shortcut a single, explicit request to match the uploaded wall color.
// Leave materials, compound instructions and other references to the model.
export function wantsWallColor(prompt) {
  const words = prompt.toLowerCase().replace(/[.,!?]/g, '').replace(/wall['’]s/g, 'wall').split(/\s+/);
  const filler = /^(please|can|you|this|that|the|selected|highlighted|be|to|as|of|it|is|in|on|from|s|same)$/;
  const intent = words.filter(word => !filler.test(word)).join(' ').trim()
    .replace(/^(make|match|change|set|restore|paint|repaint) /, '')
    .replace(/\b(original|reference|uploaded)( drawing| image| plan)?\b/, 'source')
    .replace(/colour/g, 'color');
  return /^(wall color|color wall)( match)? source( wall)?$/.test(intent) ||
    /^(wall( match)? source( wall)? color|source wall color)$/.test(intent);
}

function median(histogram, count) {
  let sum = 0;
  for (let i = 0; i < histogram.length; i++) {
    sum += histogram[i];
    if (sum > count / 2) return i;
  }
}

// Estimate a pair of matching flat fills. White paper, faint floor lines and
// black ink should never determine the paint color. Use the exact brush for
// sampling so a larger neighboring surface cannot win by filling the margin.
export function wallColors(base, drawing, { data: selection, width }) {
  const histograms = Array.from({ length: 6 }, () => new Uint32Array(256));
  let selected = 0, sampled = 0;
  for (let p = 0; p < selection.length; p += 4) {
    if (!selection[p]) continue;
    selected++;
    const r = drawing[p], g = drawing[p + 1], b = drawing[p + 2];
    const high = Math.max(r, g, b);
    if (Math.min(r, g, b) > 220 || high - Math.min(r, g, b) < 18) continue;
    sampled++;
    for (let c = 0; c < 3; c++) {
      histograms[c][base[p + c]]++;
      histograms[c + 3][drawing[p + c]]++;
    }
  }
  if (sampled < Math.max(32, selected * 0.15)) return null;
  const colors = histograms.map(h => median(h, sampled));
  const from = colors.slice(0, 3), to = colors.slice(3);
  const high = to.indexOf(Math.max(...to)), low = to.indexOf(Math.min(...to));
  if (to[high] - to[low] < 18 || Math.max(...from) < 50) return null;

  // Check both images at each location. Preserve lettering and foreground
  // objects even when they overlap the brush or share one of the two colors.
  const paint = i => from.every((v, c) => Math.abs(base[i * 4 + c] - v) <= 14);
  const matches = i => drawing[i * 4 + high] - drawing[i * 4 + low] >= 10 &&
    paint(i) && to.every((v, c) => Math.abs(drawing[i * 4 + c] - v) <= 52);
  const area = new Uint8Array(selection.length / 4);
  let count = 0;
  for (let i = 0; i < area.length; i++) {
    if (!selection[i * 4] || !matches(i)) continue;
    // A lone speck on a line or chair is insufficient evidence of a wall.
    if (!(i % width && matches(i - 1)) && !((i + 1) % width && matches(i + 1)) &&
        !matches(i - width) && !matches(i + width)) continue;
    area[i] = 255;
    count++;
  }
  if (count < sampled * 0.65) return null;
  return { area, matches, paint, delta: to.map((value, c) => value - from[c]) };
}
