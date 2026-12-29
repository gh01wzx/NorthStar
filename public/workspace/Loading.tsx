// The outline of what is being read. It shows only when that takes longer than a moment, so nothing
// flashes on the way. Screen readers hear the label at once.
export function Loading({ label }: { label?: string }) {
  return <div className="loading">{label && <p role="status" className="sr-only">{label}</p>}<i /><i /><i /></div>;
}
