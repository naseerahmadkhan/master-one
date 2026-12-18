import React from 'react';
import GearIcon from './artwork/GearIcon.jsx';

// Editable SVG version of APK thinkingGearView (zahnrad.png), spinning 360deg over 5000ms.
export default function ThinkingGear({ active }) {
  return <GearIcon size={56} className={'gear' + (active ? ' gear-on' : '')} />;
}
