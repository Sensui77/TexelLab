export function PixelMark({ size = 31 }: { size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 32 32" fill="currentColor" aria-hidden="true" shapeRendering="crispEdges">
    <path d="M12 1h8v2h4v2h4v2h4v8h-4V9h-4V7h-4V5h-8v2H8v2H4v6H0V7h4V5h4V3h4z" />
    <path d="M0 12h4v3h4v2h4v2h4v-6h-4v-2H8V9h4V7h8v2h4v2h-4v2h-4v6h4v-2h4v-2h4v-3h4v13h-4v2h-4v2h-4v2h-8v-2H8v-2H4v-2H0zm4 7v4h4v2h4v2h2v-5h-2v-1H8v-2zm24 0h-4v2h-4v1h-2v5h2v-2h4v-2h4z" />
  </svg>
}

export function Brand({ onClick }: { onClick: () => void }) {
  return <button className="brand" onClick={onClick} aria-label="TexelLab, abrir o laboratório">
    <span className="brand-mark"><PixelMark /></span><span>Texel<span className="brand-lab">Lab</span></span>
  </button>
}