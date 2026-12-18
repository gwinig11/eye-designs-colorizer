import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { applySelection, buildMask, prepareEditImages } from './editImage';
import ImageComparison from './ImageComparison';
import ZoomSlider from './ZoomSlider';
import './AreaEditor.css';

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

export default function AreaEditor({ slot, index, generate, onSave, onClose }) {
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
  const [preview, setPreview] = useState(null);
  const previewSrc = preview?.highlightOnly ? preview.exact : preview?.src;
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
    if (!hasArea || !prompt.trim() || locked || active.current) return;
    setError('');
    setProgress('Editing…');
    try {
      const mask = buildMask(overlay.current, erasedPixels(overlay.current, history.current));
      const images = await prepareEditImages(source.current, slot.drawingSrc, mask);
      const result = await generate({
        ...images, mask: mask.url, selectionGuide: mask.selectionGuide,
        prompt: prompt.trim(), requestId: 'edit-' + crypto.randomUUID()
      }, status => setProgress(status === 'queued' ? 'Queued…' : 'Editing…'));
      const imagesToReview = await applySelection(source.current, result, mask);
      setPreview({ ...imagesToReview, bounds: mask.bounds });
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
          <p>{preview ? 'Compare with the original drawing or the version before this edit.' : 'Highlight the area and describe the change. Edits follow the original drawing and can fill small gaps.'}</p>
        </div>
        <button type="button" aria-label="Close editor" disabled={busy} onClick={onClose}>✕</button>
      </header>
      {preview ? (
        <ImageComparison slot={slot} preview={previewSrc} bounds={preview.bounds} initialZoom={zoom} />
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
            <button disabled={locked || zoom === 1} aria-pressed={pan} onClick={() => setPan(!pan)}>Pan</button>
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
      {error && <p role="alert">{error}</p>}
      {preview ? (
        <footer>
          <button onClick={() => setPreview(null)}>Back to selection</button>
          {preview.exact && (
            <label className="edit-edges">
              <input type="checkbox" checked={!preview.highlightOnly}
                onChange={e => setPreview({ ...preview, highlightOnly: !e.target.checked })} />
              Include nearby changes
            </label>
          )}
          <button className="edit-primary" onClick={() => onSave(previewSrc, preview.bounds)}>Keep edit</button>
        </footer>
      ) : (
        <form onSubmit={submit}>
          <textarea rows="2" aria-label="Edit instructions" placeholder="Describe the change, e.g. Make the selected cabinets light oak"
            value={prompt} disabled={busy} maxLength={2000} onChange={e => setPrompt(e.target.value)} />
          <button className="edit-primary" disabled={!ready || !hasArea || !prompt.trim() || busy}
            aria-live="polite">
            {busy && <span className="spinner" aria-hidden="true" />}
            {progress || 'Apply edit'}
          </button>
        </form>
      )}
      {slot.initialResultSrc && !locked && (
        <button className="edit-reset" onClick={() => setPreview({ src: slot.initialResultSrc, bounds: null })}>
          Preview original result
        </button>
      )}
    </dialog>
  );
}
