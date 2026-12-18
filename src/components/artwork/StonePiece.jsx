import React, { useId } from 'react';

// Shared SVG <defs> recreating the original APK glossy 3D enamel/glass stones
// (weiss.png and schwarz.png) with:
//   - crisp curved rim-hugging specular crescent near the top edge
//   - subtle lower internal reflection / bounce glow
//   - bevelled outer rim so white stones read crisply on the white board
//   - soft grounded ambient shadow matching the PNG alpha profiles
export function StonePieceDefs({ idPrefix = 'stone' }) {
  return (
    <defs>
      {/* ===== WHITE STONE (weiss.png) ===== */}
      <radialGradient id={`${idPrefix}-white-body`} cx="50%" cy="56%" r="54%" fx="50%" fy="58%">
        <stop offset="0%" stopColor="#efefef" />
        <stop offset="52%" stopColor="#e8e8e8" />
        <stop offset="76%" stopColor="#dcdcdc" />
        <stop offset="90%" stopColor="#c4c4c4" />
        <stop offset="100%" stopColor="#a0a0a0" />
      </radialGradient>

      {/* Subtle cool outer bevel shadow on white dome */}
      <radialGradient id={`${idPrefix}-white-rim`} cx="50%" cy="46%" r="52%">
        <stop offset="0%" stopColor="#ffffff" stopOpacity="0" />
        <stop offset="74%" stopColor="#d0d0d0" stopOpacity="0.06" />
        <stop offset="89%" stopColor="#9d9d9d" stopOpacity="0.42" />
        <stop offset="100%" stopColor="#7a7a7a" stopOpacity="0.58" />
      </radialGradient>

      {/* Soft lower internal bounce on white dome */}
      <radialGradient id={`${idPrefix}-white-bounce`} cx="50%" cy="66%" r="36%">
        <stop offset="0%" stopColor="#ffffff" stopOpacity="0.48" />
        <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
      </radialGradient>

      {/* Sharp top crescent highlight for white stone */}
      <linearGradient id={`${idPrefix}-white-crescent`} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor="#ffffff" stopOpacity="1" />
        <stop offset="42%" stopColor="#ffffff" stopOpacity="0.92" />
        <stop offset="78%" stopColor="#ffffff" stopOpacity="0.22" />
        <stop offset="100%" stopColor="#ffffff" stopOpacity="0" />
      </linearGradient>

      {/* ===== BLACK STONE (schwarz.png) ===== */}
      <radialGradient id={`${idPrefix}-black-body`} cx="50%" cy="54%" r="56%" fx="50%" fy="58%">
        <stop offset="0%" stopColor="#212121" />
        <stop offset="46%" stopColor="#141414" />
        <stop offset="78%" stopColor="#0e0e0e" />
        <stop offset="93%" stopColor="#181818" />
        <stop offset="100%" stopColor="#2a2a2a" />
      </radialGradient>

      {/* Outer glossy rim contour on black dome */}
      <radialGradient id={`${idPrefix}-black-rim`} cx="50%" cy="48%" r="51%">
        <stop offset="0%" stopColor="#000000" stopOpacity="0" />
        <stop offset="76%" stopColor="#000000" stopOpacity="0" />
        <stop offset="90%" stopColor="#3c3c3c" stopOpacity="0.34" />
        <stop offset="100%" stopColor="#080808" stopOpacity="0.88" />
      </radialGradient>

      {/* Subtle internal glass bounce (matches measured lum~29 at lower center of schwarz.png) */}
      <radialGradient id={`${idPrefix}-black-bounce`} cx="50%" cy="66%" r="38%">
        <stop offset="0%" stopColor="#525252" stopOpacity="0.24" />
        <stop offset="65%" stopColor="#303030" stopOpacity="0.1" />
        <stop offset="100%" stopColor="#000000" stopOpacity="0" />
      </radialGradient>

      {/* Crisp glassy upper crescent highlight (matches measured lum 153->43 drop in schwarz.png) */}
      <linearGradient id={`${idPrefix}-black-crescent`} x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stopColor="#ffffff" stopOpacity="0.96" />
        <stop offset="32%" stopColor="#dcdcdc" stopOpacity="0.82" />
        <stop offset="66%" stopColor="#888888" stopOpacity="0.28" />
        <stop offset="100%" stopColor="#303030" stopOpacity="0" />
      </linearGradient>

      {/* Side rim highlight tint for extra 3D depth on black stone */}
      <linearGradient id={`${idPrefix}-black-side`} x1="0" y1="0" x2="1" y2="0">
        <stop offset="0%" stopColor="#ffffff" stopOpacity="0.16" />
        <stop offset="18%" stopColor="#ffffff" stopOpacity="0" />
        <stop offset="82%" stopColor="#ffffff" stopOpacity="0" />
        <stop offset="100%" stopColor="#ffffff" stopOpacity="0.16" />
      </linearGradient>

      {/* ===== GROUNDED DROP SHADOWS ===== */}
      <radialGradient id={`${idPrefix}-shadow-white`} cx="50%" cy="50%" r="50%">
        <stop offset="0%" stopColor="#5e5e5e" stopOpacity="0.52" />
        <stop offset="46%" stopColor="#7a7a7a" stopOpacity="0.3" />
        <stop offset="76%" stopColor="#999999" stopOpacity="0.12" />
        <stop offset="100%" stopColor="#000000" stopOpacity="0" />
      </radialGradient>

      <radialGradient id={`${idPrefix}-shadow-black`} cx="50%" cy="50%" r="50%">
        <stop offset="0%" stopColor="#000000" stopOpacity="0.72" />
        <stop offset="42%" stopColor="#000000" stopOpacity="0.46" />
        <stop offset="72%" stopColor="#000000" stopOpacity="0.18" />
        <stop offset="100%" stopColor="#000000" stopOpacity="0" />
      </radialGradient>

      {/* Soft blur filter for the top glossy crescent reflection */}
      <filter id={`${idPrefix}-soft`} x="-20%" y="-20%" width="140%" height="140%">
        <feGaussianBlur stdDeviation="0.22" />
      </filter>
    </defs>
  );
}

// Reusable SVG <g> centered at (cx, cy) with visible bead radius `r`.
export function StonePieceGroup({
  color = 'white',
  cx = 0,
  cy = 0,
  r = 4.6,
  idPrefix = 'stone',
  opacity = 1,
  className = '',
  groupRef,
}) {
  const isWhite = color === 'white';
  // Curved upper glossy reflection hugging the dome rim (distinctive APK look).
  const crescentPath = `
    M ${-r * 0.7} ${-r * 0.14}
    C ${-r * 0.68} ${-r * 0.62}, ${-r * 0.36} ${-r * 0.87}, 0 ${-r * 0.87}
    C ${r * 0.36} ${-r * 0.87}, ${r * 0.68} ${-r * 0.62}, ${r * 0.7} ${-r * 0.14}
    C ${r * 0.5} ${-r * 0.44}, ${r * 0.24} ${-r * 0.52}, 0 ${-r * 0.52}
    C ${-r * 0.24} ${-r * 0.52}, ${-r * 0.5} ${-r * 0.44}, ${-r * 0.7} ${-r * 0.14}
    Z
  `;

  return (
    <g
      ref={groupRef}
      transform={`translate(${cx}, ${cy})`}
      opacity={opacity}
      className={className}
      aria-hidden="true"
    >
      {/* Grounded ambient shadow below the dome */}
      <ellipse
        cx={0}
        cy={r * 0.42}
        rx={r * 1.18}
        ry={r * 1.04}
        fill={`url(#${idPrefix}-shadow-${isWhite ? 'white' : 'black'})`}
      />

      {/* Secondary tighter contact shadow right underneath */}
      <ellipse
        cx={0}
        cy={r * 0.78}
        rx={r * 0.78}
        ry={r * 0.38}
        fill={isWhite ? 'rgba(85,85,85,0.28)' : 'rgba(0,0,0,0.48)'}
      />

      {/* Main glossy dome body */}
      <circle
        cx={0}
        cy={0}
        r={r}
        fill={`url(#${idPrefix}-${isWhite ? 'white' : 'black'}-body)`}
      />

      {/* Subtle internal glass bounce light in the lower center */}
      <circle
        cx={0}
        cy={0}
        r={r * 0.98}
        fill={`url(#${idPrefix}-${isWhite ? 'white' : 'black'}-bounce)`}
      />

      {/* Bevelled rim shading */}
      <circle
        cx={0}
        cy={0}
        r={r}
        fill={`url(#${idPrefix}-${isWhite ? 'white' : 'black'}-rim)`}
        stroke={isWhite ? 'rgba(130,130,130,0.55)' : 'rgba(10,10,10,0.92)'}
        strokeWidth={r * 0.035}
      />

      {/* Subtle side sheen on black stone */}
      {!isWhite && (
        <circle
          cx={0}
          cy={0}
          r={r * 0.93}
          fill={`url(#${idPrefix}-black-side)`}
        />
      )}

      {/* Crisp upper rim-hugging crescent specular highlight */}
      <path
        d={crescentPath}
        fill={`url(#${idPrefix}-${isWhite ? 'white' : 'black'}-crescent)`}
        filter={`url(#${idPrefix}-soft)`}
      />

      {/* Tiny crisp inner top-center glint */}
      <ellipse
        cx={0}
        cy={-r * 0.68}
        rx={r * 0.34}
        ry={r * 0.14}
        fill={isWhite ? 'rgba(255,255,255,0.95)' : 'rgba(255,255,255,0.62)'}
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
      <StonePieceGroup color={color} cx={0} cy={-0.6} r={8.6} idPrefix={`sp-${uid}`} />
    </svg>
  );
}
