import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { comparisonVersions } from './comparison';
import ZoomSlider from './ZoomSlider';
import './ImageComparison.css';

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

function centerOf(bounds) {
  return bounds
    ? { x: (bounds.left + bounds.right) / 2, y: (bounds.top + bounds.bottom) / 2 }
    : { x: 0.5, y: 0.5 };
}

// Keep the coordinate system fixed on the colorized image while swapping versions.
export default function ImageComparison({ slot, preview, revision, bounds = slot.editBounds, initialZoom = 1, outline }) {
  const [split, setSplit] = useState(false);
  // Reveal a new refinement without losing the current zoom, pan or divider.
  const [view, setView] = useState({ id: 'result', revision });
  const version = view.revision === revision ? view.id : 'result';
  const setVersion = id => setView({ id, revision });
  const [reference, setReference] = useState('drawing');
  const [ratio, setRatio] = useState(1);
  const [zoom, setZoom] = useState(initialZoom);
  const [pan, setPan] = useState(() => centerOf(bounds));
  const [divider, setDivider] = useState(50);
  const sheet = useRef(null);
  const drag = useRef(null);

  useEffect(() => {
    sheet.current.focus({ preventScroll: true });
  }, []);

  const { references, result } = comparisonVersions(slot, preview);
  const options = split ? references : [...references, result];
  const selected = split ? reference : version;
  const comparison = references.find(item => item.id === selected);

  function choose(id) {
    if (id !== 'result') setReference(id);
    if (!split) setVersion(id);
  }

  function setMode(isSplit) {
    setSplit(isSplit);
    if (!isSplit) setVersion('result');
  }

  function changeZoom(next) {
    if (zoom === 1 || next === 1) setPan(centerOf(bounds));
    setZoom(next);
  }

  function moveDivider(event) {
    const box = sheet.current.getBoundingClientRect();
    setDivider(clamp(Math.round((event.clientX - box.left) / box.width * 100), 0, 100));
  }

  function start(event) {
    if (event.button !== 0 || drag.current) return;
    const sliding = split && (zoom === 1 || event.target.closest('[role="slider"]'));
    if (!sliding && zoom === 1) return;
    const node = sheet.current;
    node.setPointerCapture(event.pointerId);
    const image = node.querySelector('img');
    drag.current = {
      id: event.pointerId, sliding, x: event.clientX, y: event.clientY, pan,
      dx: image.offsetWidth - node.clientWidth, dy: image.offsetHeight - node.clientHeight
    };
    if (sliding) moveDivider(event);
  }

  function move(event) {
    const start = drag.current;
    if (start?.id !== event.pointerId) return;
    if (start.sliding) return moveDivider(event);
    setPan({
      x: start.dx > 0 ? clamp(start.pan.x + (start.x - event.clientX) / start.dx, 0, 1) : start.pan.x,
      y: start.dy > 0 ? clamp(start.pan.y + (start.y - event.clientY) / start.dy, 0, 1) : start.pan.y
    });
  }

  function keyDown(event) {
    if (event.key !== ' ') return;
    event.preventDefault();
    if (event.repeat) return;
    setSplit(false);
    setVersion(!split && version === 'result' ? reference : 'result');
    sheet.current.focus({ preventScroll: true });
  }

  function dividerKey(event) {
    const step = event.shiftKey ? 10 : 1;
    const positions = {
      ArrowLeft: divider - step, ArrowRight: divider + step,
      ArrowDown: divider - step, ArrowUp: divider + step,
      Home: 0, End: 100
    };
    if (!Object.hasOwn(positions, event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    setDivider(clamp(positions[event.key], 0, 100));
  }

  return (
    <section className="image-comparison" aria-label="Compare images">
      <div className="comparison-tools" onClick={event => {
        // Leave keyboard activation on the buttons, but keep Space available after a mouse click.
        if (event.detail && event.target.closest('button')) sheet.current.focus({ preventScroll: true });
      }}>
        <div className="comparison-group modes" role="group" aria-label="View mode">
          <button type="button" aria-pressed={!split} onClick={() => setMode(false)}>
            <svg viewBox="0 0 20 20" aria-hidden="true"><rect x="2" y="3" width="16" height="14" rx="2.5" /></svg>
            Single
          </button>
          <button type="button" aria-pressed={split} onClick={() => setMode(true)}>
            <svg viewBox="0 0 20 20" aria-hidden="true">
              <path d="M7 3H4a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h3m6-14h3a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-3M10 1v18" />
            </svg>
            Split view
          </button>
        </div>
        {options.length === 1 ? (
          <div className="comparison-versions comparison-tip">Drag the divider to compare.</div>
        ) : (
          <div className="comparison-versions">
            {split && <span>Compare with</span>}
            <div className="comparison-group" role="group" aria-label={split ? 'Compare with' : 'Image version'}>
              {options.map(item => (
                <button type="button" key={item.id} aria-pressed={selected === item.id}
                  onClick={() => choose(item.id)} title={item.alt}>{item.label}</button>
              ))}
            </div>
          </div>
        )}
        <ZoomSlider zoom={zoom} onChange={changeZoom} />
      </div>
      <div className="compare-stage">
        <div className="comparison-sheet" ref={sheet} data-zoomed={zoom > 1} data-split={split}
          tabIndex={0} role="group" aria-label="Press Space to switch images" aria-keyshortcuts="Space" onKeyDown={keyDown}
          style={{
            '--ratio': ratio, '--zoom': zoom, '--split': divider + '%',
            '--pan-x': pan.x * 100 + '%', '--pan-y': pan.y * 100 + '%'
          }}
          onPointerDown={start} onPointerMove={move}
          onLostPointerCapture={event => { if (drag.current?.id === event.pointerId) drag.current = null; }}>
          <img src={result.src} alt={result.alt} draggable="false"
            aria-hidden={Boolean(comparison) && !split}
            onLoad={e => setRatio(e.currentTarget.naturalWidth / e.currentTarget.naturalHeight)} />
          {comparison && (
            <div className="comparison-reference">
              <img src={comparison.src} alt={comparison.alt} draggable="false" />
            </div>
          )}
          {outline && (
            <svg className="comparison-selection" viewBox={outline.viewBox} aria-hidden="true">
              <path d={outline.path} vectorEffect="non-scaling-stroke" stroke="#101722" strokeWidth="4" />
              <path d={outline.path} vectorEffect="non-scaling-stroke" stroke="#fff" strokeWidth="2.3" />
            </svg>
          )}
          {split && (
            <>
              <span className="comparison-tag left" hidden={divider < 28}>{comparison.label}</span>
              <span className="comparison-tag right" hidden={divider > 72}>{result.label}</span>
              <div className="comparison-divider" role="slider" tabIndex={0}
                aria-label={comparison.label + ' and ' + result.label + ' divider'}
                aria-valuemin={0} aria-valuemax={100} aria-valuenow={divider}
                aria-valuetext={divider + '% ' + comparison.label + ', ' + (100 - divider) + '% ' + result.label}
                onKeyDown={dividerKey}>
                <span>
                  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m8 8-4 4 4 4m8-8 4 4-4 4" /></svg>
                </span>
              </div>
            </>
          )}
        </div>
      </div>
    </section>
  );
}

export function ResultViewer({ slot, index, canNavigate, onNavigate, onClose, onEdit, onDownload }) {
  const dialog = useRef(null);

  useLayoutEffect(() => {
    const modal = dialog.current;
    modal.showModal();
    return () => modal.close();
  }, []);

  function keyDown(event) {
    if (!canNavigate || event.defaultPrevented || event.target.type === 'range') return;
    if (event.key === 'ArrowLeft') onNavigate(-1);
    if (event.key === 'ArrowRight') onNavigate(1);
  }

  function closeOnBackdrop(event) {
    if (event.target !== dialog.current) return;
    const { left, right, top, bottom } = dialog.current.getBoundingClientRect();
    if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) onClose();
  }

  return (
    <dialog className="image-dialog result-viewer" ref={dialog} aria-labelledby="compare-title"
      onCancel={onClose} onKeyDown={keyDown} onClick={closeOnBackdrop}>
      <header>
        <div className="result-navigation">
          {canNavigate && (
            <button aria-label="Previous result" onClick={() => onNavigate(-1)}>
              <svg viewBox="0 0 20 20" aria-hidden="true"><path d="m12 5-5 5 5 5" /></svg>
            </button>
          )}
          <h2 id="compare-title" aria-live="polite">Result {index + 1}</h2>
          {canNavigate && (
            <button aria-label="Next result" onClick={() => onNavigate(1)}>
              <svg viewBox="0 0 20 20" aria-hidden="true"><path d="m8 5 5 5-5 5" /></svg>
            </button>
          )}
        </div>
        <button aria-label="Close comparison" onClick={onClose}>✕</button>
      </header>
      <ImageComparison key={slot.id} slot={slot} />
      <footer>
        {onEdit && (
          <button onClick={onEdit}>
            <svg viewBox="0 0 20 20" aria-hidden="true"><path d="m3 13 10-10a2 2 0 0 1 3 3L6 16l-4 1 1-4Zm8-8 3 3"/></svg>
            Edit area
          </button>
        )}
        <button className="edit-primary" onClick={onDownload} title="Download the current colorized result">
          <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M10 2v10m-4-4 4 4 4-4M3 13v3a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-3" /></svg>
          Download
        </button>
      </footer>
    </dialog>
  );
}
