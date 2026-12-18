import React from 'react';
import { RING_MARGIN } from '../../engine/board.js';

// Editable SVG recreation of the original APK board (brettsw.jpg).
// Uses the exact normalized ring margins from engine/board.js so pieces always snap dead-center.
export default function BoardArtwork({
  viewBoxSize = 100,
  boardColor = '#ffffff',
  lineColor = '#050505',
  strokeWidth = 1.25,
  cornerRadius = 1.25,
  margins = RING_MARGIN,
}) {
  const outer = margins[0] * viewBoxSize;
  const inner = margins[2] * viewBoxSize;
  const mid = viewBoxSize / 2;

  return (
    <g className="board-artwork" aria-hidden="true">
      <rect x="0" y="0" width={viewBoxSize} height={viewBoxSize} fill={boardColor} />

      {margins.map((m, r) => {
        const pos = m * viewBoxSize;
        const size = (1 - 2 * m) * viewBoxSize;
        return (
          <rect
            key={'ring-' + r}
            x={pos}
            y={pos}
            width={size}
            height={size}
            rx={cornerRadius}
            ry={cornerRadius}
            fill="none"
            stroke={lineColor}
            strokeWidth={strokeWidth}
            strokeLinejoin="round"
          />
        );
      })}

      {/* Four radial crossbar lines connecting outer, middle, and inner rings */}
      <line x1={mid} y1={outer} x2={mid} y2={inner} stroke={lineColor} strokeWidth={strokeWidth} strokeLinecap="round" />
      <line x1={mid} y1={viewBoxSize - inner} x2={mid} y2={viewBoxSize - outer} stroke={lineColor} strokeWidth={strokeWidth} strokeLinecap="round" />
      <line x1={outer} y1={mid} x2={inner} y2={mid} stroke={lineColor} strokeWidth={strokeWidth} strokeLinecap="round" />
      <line x1={viewBoxSize - inner} y1={mid} x2={viewBoxSize - outer} y2={mid} stroke={lineColor} strokeWidth={strokeWidth} strokeLinecap="round" />
    </g>
  );
}
