export function BrandMark({ className = "size-7" }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" aria-hidden="true" className={`shrink-0 text-ring ${className}`}>
      <path
        fill="currentColor"
        fillRule="evenodd"
        d="M14 2h21l23 23v29a8 8 0 0 1-8 8H14a8 8 0 0 1-8-8V10a8 8 0 0 1 8-8ZM42 2h14a2 2 0 0 1 2 2v14ZM19.3 15.5h14.4a1.3 1.3 0 0 1 1.3 1.3v2.9a1.3 1.3 0 0 1-1.3 1.3H19.3a1.3 1.3 0 0 1-1.3-1.3v-2.9a1.3 1.3 0 0 1 1.3-1.3ZM18 41.16l10.11-7.48 5.91 3.55 2.02-.04L46 30.67v-4.54l-11.04 7.23-5.98-3.59-2.11.1L18 36.44ZM18.9 46.4h26.2a.9.9 0 0 1 .9.9v1.8a.9.9 0 0 1-.9.9H18.9a.9.9 0 0 1-.9-.9v-1.8a.9.9 0 0 1 .9-.9Z"
      />
    </svg>
  );
}
