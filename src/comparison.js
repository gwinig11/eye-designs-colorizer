// The drawing, first colorization and most recent result can be three different images.
export function comparisonVersions(slot, preview) {
  const restoring = Boolean(preview) && preview === slot.initialResultSrc;
  const references = [
    { id: 'drawing', label: 'Original', src: slot.drawingSrc, alt: 'Original uploaded floorplan' }
  ];
  if (slot.initialResultSrc && !restoring) {
    references.push({ id: 'initial', label: 'Unedited', src: slot.initialResultSrc, alt: 'First colorized result before any edits' });
  }
  if (preview) {
    references.push({ id: 'before', label: 'Before', src: slot.src, alt: 'Colorized result before this edit' });
  }
  const result = {
    id: 'result',
    label: preview ? (restoring ? 'Restored' : 'After') : (slot.initialResultSrc ? 'Edited' : 'Result'),
    src: preview || slot.src,
    alt: preview ? 'Edited preview' : 'Current colorized result'
  };
  return { references, result };
}

// Walk the exposed pixel edges clockwise. Using the brush mask preserves
// disconnected strokes and erased holes without outlining the edit margin.
export function selectionOutline({ data, width, height }) {
  const stride = width + 1;
  const edges = new Map();
  function add(from, to) {
    // Two boundaries can meet at a corner.
    if (edges.has(from)) edges.get(from).push(to);
    else edges.set(from, [to]);
  }
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = (y * width + x) * 4;
      if (!data[p]) continue;
      const v = y * stride + x;
      if (!y || !data[p - 4 * width]) add(v, v + 1);
      if (x === width - 1 || !data[p + 4]) add(v + 1, v + 1 + stride);
      if (y === height - 1 || !data[p + 4 * width]) add(v + 1 + stride, v + stride);
      if (!x || !data[p - 4]) add(v + stride, v);
    }
  }

  let path = '';
  for (const [start, outgoing] of edges) {
    while (outgoing.length) {
      let current = start;
      let direction = 0;
      do {
        const next = edges.get(current).pop();
        // Only write corners, so long straight sides stay compact.
        if (next - current !== direction) {
          path += (current === start ? 'M' : 'L') + current % stride + ' ' + Math.floor(current / stride);
        }
        direction = next - current;
        current = next;
      } while (current !== start);
      path += 'Z';
    }
  }
  return { path, viewBox: `0 0 ${width} ${height}` };
}
