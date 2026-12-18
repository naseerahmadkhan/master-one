import React from 'react';
import WelcomeArtwork from '../components/artwork/WelcomeArtwork.jsx';

// Editable React/CSS version of APK splash screen (welcomeh.jpg), click/tap anywhere to start.
export default function SplashScreen({ onStart, leaving }) {
  return (
    <button
      type="button"
      className={'splash ' + (leaving ? 'fade-out' : 'fade-in')}
      onClick={onStart}
      aria-label="Start Master One"
    >
      <WelcomeArtwork />
    </button>
  );
}
