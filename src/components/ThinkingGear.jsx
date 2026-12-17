import React from 'react';
import gearImg from '../assets/zahnrad.png';

// Matches APK game.xml thinkingGearView (60dp x 60dp zahnrad.png) with res/anim/rotation.xml (5000ms linear infinite).
export default function ThinkingGear({ active }) {
  return (
    <img
      src={gearImg}
      alt=""
      aria-hidden="true"
      draggable="false"
      className={'gear' + (active ? ' gear-on' : '')}
    />
  );
}
