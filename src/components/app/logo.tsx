export function Logo({ className = "" }: { className?: string }) {
  return (
    <span className={`inline-flex items-center gap-2 font-semibold tracking-tight ${className}`}>
      <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true">
        <rect x="2" y="2" width="20" height="20" rx="5" className="fill-brand" />
        <circle cx="8" cy="9" r="2" fill="white" />
        <circle cx="16" cy="8" r="2" fill="white" opacity=".8" />
        <circle cx="12" cy="16" r="2.4" fill="white" />
        <path d="M8 9 L12 16 L16 8" stroke="white" strokeWidth="1.2" fill="none" opacity=".7" />
      </svg>
      Deep Cluster
    </span>
  );
}
