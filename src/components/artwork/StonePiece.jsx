import React, { useId } from 'react';

// Shared SVG <defs> for glossy 3D stone beads (replaces weiss.png and schwarz.png).
// Render once inside the board <svg> so all 18 pieces share fast GPU-friendly gradients.
export function StonePieceDefs({ idPrefix = 'stone' }) {
  return (
    <defs>
      {/* White glossy stone radial body */}
      <radialGradient id={`${idPrefix}-white-body`} cx="45%" cy="38%" r="58%">
        <stop offset="0%" stopColor="#ffffff" />
        <stop offset="55%" stopColor="#ededed" />
        <stop offset="82%" stopColor="#d2d2d2" />
        <stop offset="100%" stopColor="#a8a8a8" />
      </radialGradient>

      {/* Black glossy stone radial body */}
      <radialGradient id={`${idPrefix}-black-body`} cx="46%" cy="34%" r="60%">
        <stop offset="0%" stopColor="#464646" />
        <stop offset="40%" stopColor="#202020" />
        <stop offset="78%" stopColor="#0f0f0f" />
        <stop offset="100%" stopColor="#222222" />
      </radialGradient>

      {/* Upper dome specular highlight */}
      <linearGradient id={`${idPrefix}-white-spec`} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor="#ffffff" stopOpacity="0.98" />
        <stop offset="55%" stopColor="#ffffff" stopOpacity="0.45" />
        <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
      </linearGradient>

      <linearGradient id={`${idPrefix}-black-spec`} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor="#ffffff" stopOpacity="0.92" />
        <stop offset="45%" stopColor="#d0d0d0" stopOpacity="0.35" />
        <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
      </linearGradient>

      {/* Soft grounded drop shadow matching APK PNGs */}
      <radialGradient id={`${idPrefix}-shadow`} cx="50%" cy="50%" r="50%">
        <stop offset="0%" stopColor="#000000" stopOpacity="0.52" />
        <stop offset="55%" stopColor="#000000" stopOpacity="0.22" />
        <stop offset="100%" stopColor="#000000" stopOpacity="0" />
      </radialGradient>

      <radialGradient id={`${idPrefix}-shadow-light`} cx="50%" cy="50%" r="50%">
        <stop offset="0%" stopColor="#000000" stopOpacity="0.34" />
        <stop offset="58%" stopColor="#000000" stopOpacity="0.14" />
        <stop offset="100%" stopColor="#000000" stopOpacity="0" />
      </radialGradient>
    </defs>
  );
}

// Reusable SVG <g> centered at (cx, cy) with visible bead radius `r`.
// Use directly inside Board.jsx <svg> for zero-flicker 60fps animation.
export function StonePieceGroup({
  color = 'white',
  cx = 0,
  cy = 0,
  r = 4.65,
  idPrefix = 'stone',
  opacity = 1,
  className = '',
  groupRef,
}) {
  const isWhite = color === 'white';
  return (
    <g
      ref={groupRef}
      transform={`translate(${cx}, ${cy})`}
      opacity={opacity}
      className={className}
      aria-hidden="true"
    >
      {/* Offset soft shadow below the stone */}
      <ellipse
        cx={r * 0.08}
        cy={r * 0.36}
        rx={r * 1.18}
        ry={r * 1.02}
        fill={`url(#${idPrefix}-${isWhite ? 'shadow-light' : 'shadow'})`}
      />
      {/* Main glossy dome */}
      <circle
        cx={0}
        cy={0}
        r={r}
        fill={`url(#${idPrefix}-${isWhite ? 'white-body' : 'black-body'})`}
        stroke={isWhite ? '#c6c6c6' : '#181818'}
        strokeWidth={r * 0.05}
      />
      {/* Inner rim sheen */}
      <circle
        cx={0}
        cy={0}
        r={r * 0.91}
        fill="none"
        stroke={isWhite ? 'rgba(255,255,255,0.65)' : 'rgba(255,255,255,0.08)'}
        strokeWidth={r * 0.05}
      />
      {/* Top specular highlight arc */}
      <ellipse
        cx={0}
        cy={-r * 0.34}
        rx={r * 0.68}
        ry={r * 0.42}
        fill={`url(#${idPrefix}-${isWhite ? 'white-spec' : 'black-spec'})`}
      />
    </g>
  );
}

// Standalone HTML-friendly React component (for PieceCounter, previews, etc.).
export default function StonePiece({
  color = 'white',
  size = 76,
  className = '',
}) {
  const uid = useId().replace(/:/g, '');
  return (
    <svg
      width={size}
      height={size}
      viewBox="-14 -12 28 28"
      className={className}
      aria-hidden="true"
    >
      <StonePieceDefs idPrefix={`sp-${uid}`} />
      <StonePieceGroup color={color} cx={0} cy={-0.5} r={8.6} idPrefix={`sp-${uid}`} />
    </svg>
  );
}
