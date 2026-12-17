import React, { useLayoutEffect, useRef, useState } from 'react';
import { POINT_POSITIONS, WHITE, EMPTY } from '../engine/board.js';
import boardImg from '../assets/brettsw.jpg';
import whitePieceImg from '../assets/weiss.png';
import blackPieceImg from '../assets/schwarz.png';

const V = 100; // SVG coordinate space
const PIECE_SIZE = 15.6; // image box size so the glossy bead core (~60%) sits cleanly on lines
const BEAD_CX = 0.481; // measured solid center X inside weiss.png / schwarz.png
const BEAD_CY = 0.476; // measured solid center Y inside weiss.png / schwarz.png
const MOVE_MS = 550;
const FADE_OUT_MS = 800;
const P = POINT_POSITIONS.map((p) => ({ x: p.x * V, y: p.y * V }));

function pieceSrc(color) {
  return color === WHITE ? whitePieceImg : blackPieceImg;
}

function easeInOut(t) {
  return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
}

export default function Board({ board, selected, targets, removable, lastMove, moveId, onPressPoint }) {
  const [fly, setFly] = useState(null); // { color, from, to, moveId }
  const [ghost, setGhost] = useState(null); // captured piece fading out
  const previous = useRef(board);
  const doneMoveId = useRef(-1);
  const flyElRef = useRef(null);

  // Detect synchronously during render whether the latest move still needs to animate,
  // so the destination piece NEVER flashes at `to` for a single frame before sliding.
  const willAnimate = Boolean(
    lastMove && lastMove.animate && lastMove.from >= 0 && doneMoveId.current !== moveId,
  );
  const hiddenDest = fly ? fly.to : willAnimate ? lastMove.to : -1;

  useLayoutEffect(() => {
    const before = previous.current;
    previous.current = board;
    if (!lastMove) {
      setFly(null);
      setGhost(null);
      doneMoveId.current = -1;
      return undefined;
    }

    let ghostTimer;
    if (lastMove.remove >= 0 && before[lastMove.remove]) {
      setGhost({ i: lastMove.remove, color: before[lastMove.remove] });
      ghostTimer = setTimeout(() => setGhost(null), FADE_OUT_MS + 50);
    }

    if (!lastMove.animate || lastMove.from < 0 || doneMoveId.current === moveId) {
      return () => clearTimeout(ghostTimer);
    }

    const fromIdx = lastMove.from;
    const toIdx = lastMove.to;
    const color = board[toIdx];
    const ms = lastMove.ms || MOVE_MS;
    const a = P[fromIdx];
    const b = P[toIdx];

    // Mount the flying piece at the exact start position before paint.
    setFly({ color, from: fromIdx, to: toIdx, moveId });

    const start = performance.now();
    let raf = 0;

    const tick = (now) => {
      const p = Math.min(1, (now - start) / ms);
      const e = easeInOut(p);
      const x = a.x + (b.x - a.x) * e - PIECE_SIZE * BEAD_CX;
      const y = a.y + (b.y - a.y) * e - PIECE_SIZE * BEAD_CY;
      if (flyElRef.current) {
        flyElRef.current.setAttribute('x', String(x));
        flyElRef.current.setAttribute('y', String(y));
      }
      if (p < 1) {
        raf = requestAnimationFrame(tick);
      } else {
        doneMoveId.current = moveId;
        setFly(null);
      }
    };
    raf = requestAnimationFrame(tick);

    return () => {
      clearTimeout(ghostTimer);
      cancelAnimationFrame(raf);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [moveId]);

  const handleKeyDown = (e, i) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onPressPoint(i);
    }
  };

  return (
    <div className="board-frame">
      <svg className="board" viewBox={`0 0 ${V} ${V}`} role="group" aria-label="Game board">
        <image href={boardImg} x="0" y="0" width={V} height={V} preserveAspectRatio="xMidYMid meet" />

        {board.map((color, i) => {
          if (color === EMPTY) return null;
          // Keep the destination node mounted (opacity 0 while sliding) so switching off `fly`
          // doesn't re-create the <image> element or trigger a decode flash.
          const isHidden = i === hiddenDest;
          const isPlaced = !isHidden && lastMove && lastMove.from < 0 && lastMove.to === i;
          return (
            <image
              key={'piece' + i}
              href={pieceSrc(color)}
              x={P[i].x - PIECE_SIZE * BEAD_CX}
              y={P[i].y - PIECE_SIZE * BEAD_CY}
              width={PIECE_SIZE}
              height={PIECE_SIZE}
              opacity={isHidden ? 0 : 1}
              className={'piece-img' + (isPlaced ? ' piece-new' : '')}
            />
          );
        })}

        {ghost && (
          <image
            href={pieceSrc(ghost.color)}
            x={P[ghost.i].x - PIECE_SIZE * BEAD_CX}
            y={P[ghost.i].y - PIECE_SIZE * BEAD_CY}
            width={PIECE_SIZE}
            height={PIECE_SIZE}
            className="piece-img piece-out"
          />
        )}

        {fly && (
          <image
            ref={flyElRef}
            href={pieceSrc(fly.color)}
            x={P[fly.from].x - PIECE_SIZE * BEAD_CX}
            y={P[fly.from].y - PIECE_SIZE * BEAD_CY}
            width={PIECE_SIZE}
            height={PIECE_SIZE}
            className="piece-img"
          />
        )}

        {P.map((p, i) => (
          <g key={'hit' + i}>
            {selected === i && <circle cx={p.x} cy={p.y} r={5.4} className="ring ring-selected" />}
            {removable.includes(i) && <circle cx={p.x} cy={p.y} r={5.4} className="ring ring-remove" />}
            {targets.includes(i) && <circle cx={p.x} cy={p.y} r={1.8} className="target" />}
            <circle
              cx={p.x}
              cy={p.y}
              r={5.9}
              className="hit"
              role="button"
              tabIndex={0}
              aria-label={'Point ' + (i + 1)}
              onClick={() => onPressPoint(i)}
              onKeyDown={(e) => handleKeyDown(e, i)}
            />
          </g>
        ))}
      </svg>
    </div>
  );
}
