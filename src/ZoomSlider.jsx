import './ZoomSlider.css';

const MIN_ZOOM = 1;
const MAX_ZOOM = 4;

export default function ZoomSlider({ zoom, onChange }) {
  const fill = (zoom - MIN_ZOOM) / (MAX_ZOOM - MIN_ZOOM);
  return (
    <div className="zoom-slider">
      <svg viewBox="0 0 20 20" aria-hidden="true">
        <circle cx="8.5" cy="8.5" r="5.75" />
        <path d="m13 13 4.5 4.5" />
      </svg>
      <input
        type="range" aria-label="Zoom" aria-valuetext={zoom + '×'}
        min={MIN_ZOOM} max={MAX_ZOOM} step="0.01" value={zoom}
        style={{ '--filled': fill * 100 + '%' }}
        onChange={event => onChange(event.currentTarget.valueAsNumber)}
        onDoubleClick={() => onChange(MIN_ZOOM)}
        title="Drag to zoom. Double-click to fit."
      />
      <span aria-hidden="true">{zoom}×</span>
    </div>
  );
}
