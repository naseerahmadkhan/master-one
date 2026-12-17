import React from 'react';
import welcomeImg from '../assets/welcomeh.jpg';

// Matches APK res/layout/main.xml: full-screen welcomeh.jpg, tap/click anywhere to start.
export default function SplashScreen({ onStart, leaving }) {
  return (
    <button
      type="button"
      className={'splash ' + (leaving ? 'fade-out' : 'fade-in')}
      onClick={onStart}
      aria-label="Start Master One"
    >
      <img src={welcomeImg} alt="Master One for Android" className="splash-img" draggable="false" />
    </button>
  );
}
