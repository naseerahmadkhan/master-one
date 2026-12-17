import React, { useEffect, useState } from 'react';
import SplashScreen from './screens/SplashScreen.jsx';
import GameScreen from './screens/GameScreen.jsx';

const FADE_MS = 900;

export default function App() {
  const [phase, setPhase] = useState('splash'); // splash -> leavingSplash -> game -> leavingGame -> splash

  useEffect(() => {
    if (phase !== 'leavingSplash' && phase !== 'leavingGame') return undefined;
    const next = phase === 'leavingSplash' ? 'game' : 'splash';
    const t = setTimeout(() => setPhase(next), FADE_MS);
    return () => clearTimeout(t);
  }, [phase]);

  if (phase === 'splash' || phase === 'leavingSplash') {
    return <SplashScreen leaving={phase === 'leavingSplash'} onStart={() => setPhase('leavingSplash')} />;
  }
  return <GameScreen leaving={phase === 'leavingGame'} onExit={() => setPhase('leavingGame')} />;
}
