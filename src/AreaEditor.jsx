import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { applySelection, buildMask, prepareEditImages, tryWallColor } from './editImage';
import { editRequest } from './editSession';
import { selectionOutline } from './comparison';
import ImageComparison from './ImageComparison';
import ZoomSlider from './ZoomSlider';
import './AreaEditor.css';

const MAX_PREVIEWS = 6;
const EXAMPLE_PROMPTS = [
  'Make the carpet pattern match the original image.',
  'Make the selected cabinets light oak.'
];

function draw(ctx, stroke) {
  const { tool, size, points } = stroke;
  const [first] = points;
  ctx.globalCompositeOperation = tool === 'Erase' ? 'destination-out' : 'source-over';
  ctx.fillStyle = ctx.strokeStyle = '#008aed';
  ctx.beginPath();
  ctx.lineWidth = size;
  ctx.lineJoin = ctx.lineCap = 'round';
  ctx.moveTo(first.x, first.y);
  if (points.length === 1) {
    ctx.arc(first.x, first.y, size / 2, 0, Math.PI * 2);
    ctx.fill();
  } else {
    for (const p of points) ctx.lineTo(p.x, p.y);
    ctx.stroke();
  }
}

// Erasing is intentional. Keep these pixels out of the margin unless the user
// explicitly paints them back into the final highlight.
function erasedPixels(canvas, history) {
  const strokes = history.filter(stroke => stroke.tool === 'Erase');
  if (!strokes.length) return null;
  const exclusions = document.createElement('canvas');
  exclusions.width = canvas.width;
  exclusions.height = canvas.height;
  const ctx = exclusions.getContext('2d');
  for (const stroke of strokes) draw(ctx, { ...stroke, tool: 'Brush' });
  return ctx.getImageData(0, 0, canvas.width, canvas.height).data;
}

export default function AreaEditor({ slot, index, generate, onEditComplete, onSave, onClose }) {
  const dialog = useRef(null);
  const stage = useRef(null);
  const focalPoint = useRef({ x: 0.5, y: 0.5 });
  const source = useRef(null);
  const overlay = useRef(null);
  const cursor = useRef(null);
  const history = useRef([]);
  const active = useRef(null);
  const [ready, setReady] = useState(false);
  const [tool, setTool] = useState('Brush');
  const [size, setSize] = useState(60);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState(false);
  const [count, setCount] = useState(0);
  const [hasArea, setHasArea] = useState(false);
  const [prompt, setPrompt] = useState('');
  const [error, setError] = useState('');
  const [progress, setProgress] = useState('');
  const [followUp, setFollowUp] = useState('');
  const [reuseLast, setReuseLast] = useState(false);
  const [versions, setVersions] = useState([]);
  const [versionIndex, setVersionIndex] = useState(0);
  const preview = versions[versionIndex];
  const refining = Boolean(preview?.instructions);
  const instructions = refining ? followUp : prompt;
  const busy = Boolean(progress);
  const locked = busy || Boolean(preview);

  useEffect(() => {
    const modal = dialog.current;
    modal.showModal();
    return () => modal.close();
  }, []);

  useLayoutEffect(() => {
    const view = stage.current;
    view.scrollLeft = view.scrollWidth * focalPoint.current.x - view.clientWidth / 2;
    view.scrollTop = view.scrollHeight * focalPoint.current.y - view.clientHeight / 2;
  }, [zoom]);

  function changeZoom(next) {
    // Track the center of the visible area so zooming after a pan stays on that detail.
    const view = stage.current;
    focalPoint.current = {
      x: (view.scrollLeft + view.clientWidth / 2) / view.scrollWidth,
      y: (view.scrollTop + view.clientHeight / 2) / view.scrollHeight
    };
    if (next === 1) setPan(false);
    setZoom(next);
  }

  function initialize() {
    const { naturalWidth: width, naturalHeight: height } = source.current;
    overlay.current.width = width;
    overlay.current.height = height;
    overlay.current.parentElement.style.setProperty('--ratio', width / height);
    setReady(true);
  }

  function redraw() {
    const canvas = overlay.current;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    for (const stroke of history.current) draw(ctx, stroke);
  }

  function syncSelection() {
    const canvas = overlay.current;
    const last = history.current.at(-1);
    if (!last) setReuseLast(false);
    if (last?.tool === 'Erase') {
      const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
      let i = 3;
      while (i < data.length && data[i] < 128) i += 4;
      setHasArea(i < data.length);
    } else {
      setHasArea(Boolean(last));
    }
    setCount(history.current.length);
    setError('');
  }

  function reuseSelection() {
    history.current = [...slot.lastEdit.strokes];
    setReuseLast(true);
    redraw();
    syncSelection();
    dialog.current.querySelector('textarea').focus();
  }

  function selectVersion(index) {
    setError('');
    setVersionIndex(index);
  }

  function backToSelection() {
    setVersions([]);
    selectVersion(0);
    setFollowUp('');
  }

  function saveEdit() {
    const lastEdit = refining ? {
      strokes: history.current.slice(),
      instructions: preview.instructions
    } : null;
    onSave(preview.src, preview.bounds, lastEdit);
  }

  function undo(clear = false) {
    if (active.current) return;
    if (clear) history.current = [];
    else history.current.pop();
    redraw();
    syncSelection();
  }

  function point(event) {
    const canvas = overlay.current;
    const box = canvas.getBoundingClientRect();
    const x = event.clientX - box.left;
    const y = event.clientY - box.top;
    cursor.current.style.left = x + 'px';
    cursor.current.style.top = y + 'px';
    return { x: x * canvas.width / box.width, y: y * canvas.height / box.height };
  }

  function start(event) {
    if (!ready || locked || active.current || event.button !== 0) return;
    const canvas = overlay.current;
    canvas.setPointerCapture(event.pointerId);
    if (pan && zoom > 1) {
      active.current = { pointerId: event.pointerId, tool: 'Pan', x: event.clientX, y: event.clientY };
      return;
    }
    active.current = {
      pointerId: event.pointerId, tool,
      size: size * canvas.width / canvas.getBoundingClientRect().width,
      points: [point(event)]
    };
    draw(canvas.getContext('2d', { willReadFrequently: true }), active.current);
  }

  function move(event) {
    const p = point(event);
    const stroke = active.current;
    if (!stroke || stroke.pointerId !== event.pointerId) return;
    if (stroke.tool === 'Pan') {
      stage.current.scrollBy(stroke.x - event.clientX, stroke.y - event.clientY);
      stroke.x = event.clientX;
      stroke.y = event.clientY;
      return;
    }
    const last = stroke.points.at(-1);
    if (p.x === last.x && p.y === last.y) return;
    const ctx = overlay.current.getContext('2d');
    draw(ctx, { ...stroke, points: [last, p] });
    stroke.points.push(p);
  }

  function finish(event) {
    const stroke = active.current;
    if (stroke?.pointerId !== event.pointerId) return;
    if (stroke.tool === 'Pan') {
      active.current = null;
      return;
    }
    if (event.type === 'pointerup') {
      move(event);
      history.current.push(stroke);
    }
    active.current = null;
    redraw();
    syncSelection();
  }

  async function submit(event) {
    event.preventDefault();
    if (!ready || !hasArea || !instructions.trim() || busy || active.current || (preview && !refining)) return;
    setError('');
    setProgress(refining || reuseLast ? 'Refining…' : 'Editing…');
    try {
      // Keep the canvas and its source mounted for Back. Always refine the
      // chosen preview, even while the comparison is showing the drawing.
      let base = source.current;
      if (refining) {
        base = new Image();
        base.src = preview.src;
        await base.decode();
      }
      const previous = preview || (reuseLast ? slot.lastEdit : null);
      const request = editRequest(previous?.instructions || [], instructions.trim());
      const mask = buildMask(overlay.current, erasedPixels(overlay.current, history.current));
      const requestId = 'edit-' + crypto.randomUUID();
      let src = await tryWallColor(base, slot.drawingSrc, mask, instructions.trim());
      if (!src) {
        const images = await prepareEditImages(base, slot.drawingSrc, mask);
        const result = await generate({
          ...images, mask: mask.url, selectionGuide: mask.selectionGuide,
          prompt: request.prompt, requestId
        });
        src = await applySelection(base, result, mask);
      }
      const next = {
        src, bounds: mask.bounds, outline: preview?.outline ?? selectionOutline(mask.pixels),
        requestId, beforeSrc: base.src, instructions: request.instructions
      };
      // Retain alternate takes, including when refining an earlier version.
      const recent = [...versions, next].slice(-MAX_PREVIEWS);
      setVersions(recent);
      setVersionIndex(recent.length - 1);
      setFollowUp('');
      // Log the finished composite once, before the user can keep or discard it.
      onEditComplete?.({
        prompt: instructions.trim(), beforeSrc: next.beforeSrc, src: next.src,
        resultNumber: slot.id + 1, followUp: Boolean(previous)
      });
    } catch (err) {
      setError(err.message || 'Edit failed. Try again.');
    } finally {
      setProgress('');
    }
  }

  return (
    <dialog className="image-dialog area-editor" ref={dialog} aria-labelledby="edit-title"
      onCancel={e => { e.preventDefault(); if (!busy) onClose(); }}>
      <header>
        <div>
          <h2 id="edit-title">{preview ? 'Review edit' : 'Edit area'} · Result {index + 1}</h2>
          <p>{refining
            ? 'Each refinement uses up to one generation.'
            : reuseLast && !preview ? 'Refine the blue selection or adjust it with the brush. Each refinement uses up to one generation.'
            : preview ? 'Compare with the original drawing or the version before this edit.' : 'Brush over the area and describe the change.'}</p>
        </div>
        {versions.length > 1 && (
          <div className="edit-versions" role="group" aria-label="Edit versions">
            <button aria-label="Previous version" disabled={busy || versionIndex === 0}
              onClick={() => selectVersion(versionIndex - 1)}>‹</button>
            <span aria-live="polite" title={preview.instructions.at(-1)}>{versionIndex + 1} / {versions.length}</span>
            <button aria-label="Next version" disabled={busy || versionIndex === versions.length - 1}
              onClick={() => selectVersion(versionIndex + 1)}>›</button>
          </div>
        )}
        <button type="button" aria-label="Close editor" disabled={busy} onClick={onClose}>✕</button>
      </header>
      {preview ? (
        <ImageComparison slot={{ ...slot, src: preview.beforeSrc || slot.src }} preview={preview.src}
          revision={preview.requestId} bounds={preview.bounds} initialZoom={zoom}
          outline={preview.outline} />
      ) : (
        <div className="edit-toolbar">
          <div className="edit-group">
            {['Brush', 'Erase'].map(name => (
              <button key={name} disabled={busy} aria-pressed={name === tool && !pan}
                onClick={() => { setTool(name); setPan(false); }}>{name}</button>
            ))}
          </div>
          <label>Size
            <input type="range" min="3" max="100" value={size} disabled={busy || pan}
              onChange={e => setSize(Number(e.target.value))} />
          </label>
          <div className="edit-group">
            <button disabled={!count || busy} onClick={() => undo()}>Undo</button>
            <button disabled={!count || busy} onClick={() => undo(true)}>Clear</button>
          </div>
          <div className="edit-group edit-zoom">
            <button aria-label="Pan" title="Pan" disabled={locked || zoom === 1}
              aria-pressed={pan} onClick={() => setPan(!pan)}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ display: 'block' }}>
                <path d="M7 13V5a1.75 1.75 0 0 1 3.5 0v5m0-5V3.75a1.75 1.75 0 0 1 3.5 0V10m0-4.5a1.75 1.75 0 0 1 3.5 0V11" />
                <path d="M17.5 8a1.75 1.75 0 0 1 3.5 0v6a8 8 0 0 1-8 8c-3 0-5-1.5-6.5-3.5L3 13.8a2 2 0 0 1 3-2.6L7 13" />
              </svg>
            </button>
            <ZoomSlider zoom={zoom} onChange={changeZoom} />
          </div>
        </div>
      )}
      {/* Keep the drawing canvas mounted so Back restores the exact mask and viewport. */}
      <div className="edit-stage" ref={stage} hidden={Boolean(preview)}>
        <div className="edit-image" style={{ '--zoom': zoom }}>
          <img ref={source} onLoad={initialize} src={slot.src} draggable="false" alt="Result to edit" />
          <canvas ref={overlay} aria-label="Mark the area to edit"
            hidden={Boolean(preview)} style={{ pointerEvents: locked ? 'none' : 'auto', cursor: pan ? 'grab' : 'crosshair' }}
            onPointerDown={start} onPointerMove={move} onPointerUp={finish}
            onPointerCancel={finish} onLostPointerCapture={finish} />
          <span ref={cursor} className="edit-cursor" hidden={locked || pan}
            style={{ width: size, height: size }} />
        </div>
      </div>
      {!preview && !reuseLast && (
        <div className="edit-examples" role="group" aria-labelledby="example-prompts">
          <span id="example-prompts">Example prompts</span>
          <ul>
            {EXAMPLE_PROMPTS.map(example => <li key={example}>{example}</li>)}
          </ul>
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      {(!preview || refining) && (
        <form onSubmit={submit} className={refining ? 'edit-follow-up' : undefined}>
          {refining && (
            <label className="refine-scope" htmlFor="edit-instructions">
              <svg viewBox="0 0 20 20" aria-hidden="true">
                <rect x="2" y="2" width="16" height="16" rx="3" />
              </svg>
              Outlined area only
            </label>
          )}
          <textarea id="edit-instructions" rows={refining ? 1 : 2} aria-label={refining ? undefined : 'Edit instructions'}
            placeholder={refining || reuseLast ? 'e.g. Make it a little lighter' : 'Describe what you’d like to change…'}
            value={instructions} disabled={busy} maxLength={2000}
            onChange={e => (refining ? setFollowUp : setPrompt)(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !e.nativeEvent.isComposing) {
                e.preventDefault();
                e.currentTarget.form.requestSubmit();
              }
            }} />
          <button type="submit" className={refining ? 'edit-refine' : 'edit-primary'}
            aria-keyshortcuts="Meta+Enter Control+Enter" title="Submit with ⌘ Enter or Ctrl Enter"
            disabled={!ready || !hasArea || !instructions.trim() || busy} aria-live="polite">
            {busy && <span className="spinner" aria-hidden="true" />}
            {progress || (refining || reuseLast ? 'Refine area' : 'Apply edit')}
          </button>
        </form>
      )}
      {preview && (
        <footer>
          <button disabled={busy} onClick={backToSelection}>Back to selection</button>
          <button className="edit-primary" disabled={busy} onClick={saveEdit}>Save edit</button>
        </footer>
      )}
      {/* Keep the shortcut row in place so the canvas doesn't resize after a stroke. */}
      {slot.initialResultSrc && !preview && (
        <div className="edit-shortcuts">
          {slot.lastEdit && (
            <button disabled={!ready || busy || count > 0} onClick={reuseSelection}>Refine last edit</button>
          )}
          <button className="edit-reset" disabled={busy} onClick={() => {
            setError('');
            setVersions([{ src: slot.initialResultSrc, bounds: null }]);
          }}>Preview original result</button>
        </div>
      )}
    </dialog>
  );
}
