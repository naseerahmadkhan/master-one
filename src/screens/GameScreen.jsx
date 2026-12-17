import React, { useEffect, useState } from 'react';
import Board from '../components/Board.jsx';
import PieceCounter from '../components/PieceCounter.jsx';
import ThinkingGear from '../components/ThinkingGear.jsx';
import LevelDialog from '../components/LevelDialog.jsx';
import AboutDialog from '../components/AboutDialog.jsx';
import useMorrisGame from '../game/useMorrisGame.js';
import { WHITE, BLACK } from '../engine/board.js';

export default function GameScreen({ onExit, leaving }) {
  const { game, board, targets, removable, actions } = useMorrisGame();
  const [levelOpen, setLevelOpen] = useState(false);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [toast, setToast] = useState('');

  useEffect(() => {
    if (!game.notice) return undefined;
    setToast(game.notice.text);
    const t = setTimeout(() => setToast(''), 2200);
    return () => clearTimeout(t);
  }, [game.notice]);

  const s = game.state;

  // Layout matches APK res/layout/game.xml:
  // Left column: thinkingGearView, whitePieceLayout, blackPieceLayout
  // Center: square boardFrameLayout (brettsw.jpg)
  // Right column: New Game, Level, About, Exit
  return (
    <main className={'game ' + (leaving ? 'fade-out' : 'fade-in')}>
      <aside className="side side-left">
        <ThinkingGear active={game.thinking} />
        <PieceCounter color="white" inHand={s.hand[WHITE]} />
        <PieceCounter color="black" inHand={s.hand[BLACK]} />
      </aside>

      <Board
        board={board}
        selected={game.pending ? game.pending.from : game.selected}
        targets={targets}
        removable={removable}
        lastMove={game.lastMove}
        moveId={game.moveId}
        onPressPoint={actions.pressPoint}
      />

      <aside className="side side-right">
        <div className="menu">
          <button type="button" className="btn" onClick={actions.newGame}>New Game</button>
          <button type="button" className="btn" onClick={() => setLevelOpen(true)}>Level</button>
          <button type="button" className="btn" onClick={() => setAboutOpen(true)}>About</button>
          <button type="button" className="btn" onClick={onExit}>Exit</button>
        </div>
      </aside>

      {toast !== '' && (
        <div className="toast" role="status" aria-live="polite">
          {toast}
        </div>
      )}

      <LevelDialog
        visible={levelOpen}
        currentIndex={game.levelIndex}
        onClose={() => setLevelOpen(false)}
        onConfirm={(i) => {
          setLevelOpen(false);
          actions.setLevel(i);
        }}
      />
      <AboutDialog visible={aboutOpen} onClose={() => setAboutOpen(false)} />
    </main>
  );
}
