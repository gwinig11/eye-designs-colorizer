// Keep the original intent and the latest adjustments without replaying an
// ever-growing prompt or sending previous images back to the model.
export function editRequest(previous, instruction) {
  const context = previous.length > 3 ? [previous[0], ...previous.slice(-2)] : previous;
  const prompt = context.length
    ? [
        'Refine the same selected area of Image 1. It already shows the earlier edits.',
        'Use these earlier requests only for context. Do not repeat them.',
        JSON.stringify(context),
        'Apply only the latest request below. It takes precedence over earlier requests. Preserve all other details.',
        instruction
      ].join('\n')
    : instruction;
  return { prompt, instructions: [...context, instruction] };
}

// Only the kept selection belongs to the result. Discard it when restoring
// the first colorization, along with the old instructions and edit bounds.
export function savedEdit(slot, src, editBounds, lastEdit) {
  const initial = slot.initialResultSrc || slot.src;
  if (src === initial) return { src, editBounds: null, initialResultSrc: null, lastEdit: null };
  return { src, editBounds, initialResultSrc: initial, lastEdit };
}
