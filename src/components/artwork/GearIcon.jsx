import React, { useMemo } from 'react';

// Generates a crisp gear ring SVG path centered at (0,0).
function buildGearRingPath({
  outerR,
  toothRootR,
  toothCount,
  toothFill = 0.5,
  innerR = 0,
  innerToothR = 0,
  innerToothCount = 0,
  innerToothFill = 0.48,
}) {
  const parts = [];

  // Outer contour (clockwise)
  const step = (Math.PI * 2) / toothCount;
  const halfTooth = step * toothFill * 0.5;
  const bevel = step * 0.04;
  for (let i = 0; i < toothCount; i++) {
    const a = i * step;
    const p1 = a - halfTooth - bevel;
    const p2 = a - halfTooth + bevel;
    const p3 = a + halfTooth - bevel;
    const p4 = a + halfTooth + bevel;
    const cmd = i === 0 ? 'M' : 'L';
    parts.push(`${cmd}${(Math.cos(p1) * toothRootR).toFixed(2)},${(Math.sin(p1) * toothRootR).toFixed(2)}`);
    parts.push(`L${(Math.cos(p2) * outerR).toFixed(2)},${(Math.sin(p2) * outerR).toFixed(2)}`);
    parts.push(`L${(Math.cos(p3) * outerR).toFixed(2)},${(Math.sin(p3) * outerR).toFixed(2)}`);
    parts.push(`L${(Math.cos(p4) * toothRootR).toFixed(2)},${(Math.sin(p4) * toothRootR).toFixed(2)}`);
  }
  parts.push('Z');

  // Inner cutout contour with inward-facing teeth (evenodd fill rule)
  if (innerR > 0 && innerToothCount > 0) {
    const iStep = (Math.PI * 2) / innerToothCount;
    const iHalf = iStep * innerToothFill * 0.5;
    const iBevel = iStep * 0.05;
    for (let i = 0; i < innerToothCount; i++) {
      const a = i * iStep;
      const p1 = a - iHalf - iBevel;
      const p2 = a - iHalf + iBevel;
      const p3 = a + iHalf - iBevel;
      const p4 = a + iHalf + iBevel;
      const cmd = i === 0 ? 'M' : 'L';
      parts.push(`${cmd}${(Math.cos(p1) * innerR).toFixed(2)},${(Math.sin(p1) * innerR).toFixed(2)}`);
      parts.push(`L${(Math.cos(p2) * innerToothR).toFixed(2)},${(Math.sin(p2) * innerToothR).toFixed(2)}`);
      parts.push(`L${(Math.cos(p3) * innerToothR).toFixed(2)},${(Math.sin(p3) * innerToothR).toFixed(2)}`);
      parts.push(`L${(Math.cos(p4) * innerR).toFixed(2)},${(Math.sin(p4) * innerR).toFixed(2)}`);
    }
    parts.push('Z');
  }

  return parts.join(' ');
}

// Editable SVG recreation of APK zahnrad.png:
// 40 outer teeth (r=72..66), 16 inner teeth (r=47..41), solid central hub (r=27).
export default function GearIcon({
  size = 56,
  color = '#050505',
  outerTeeth = 40,
  innerTeeth = 16,
  className = '',
}) {
  const ringPath = useMemo(
    () =>
      buildGearRingPath({
        outerR: 72,
        toothRootR: 66.5,
        toothCount: outerTeeth,
        toothFill: 0.46,
        innerR: 47,
        innerToothR: 41,
        innerToothCount: innerTeeth,
        innerToothFill: 0.44,
      }),
    [outerTeeth, innerTeeth],
  );

  return (
    <svg
      width={size}
      height={size}
      viewBox="-80 -80 160 160"
      className={className}
      aria-hidden="true"
    >
      <path d={ringPath} fill={color} fillRule="evenodd" />
      <circle cx="0" cy="0" r="27" fill={color} />
    </svg>
  );
}
