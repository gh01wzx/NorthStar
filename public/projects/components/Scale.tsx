const STOPS = [0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100];

// A share in steps of ten, dragged or clicked.
export function Scale({ label, value, onChange }: { label: string; value: number; onChange(value: number): void }) {
  return <div className="scale">
    <input type="range" min={0} max={100} step={10} value={value} aria-label={label} aria-valuetext={value + '%'} style={{ '--at': value + '%' } as React.CSSProperties} onChange={event => onChange(Number(event.target.value))} />
    <div className="scale-stops" aria-hidden="true">{STOPS.map(stop => <button key={stop} type="button" tabIndex={-1} data-on={stop === value} onClick={() => onChange(stop)}>{stop}</button>)}</div>
  </div>;
}
