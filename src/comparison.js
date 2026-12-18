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
