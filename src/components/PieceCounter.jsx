import React from 'react';
import whitePieceImg from '../assets/weiss.png';
import blackPieceImg from '../assets/schwarz.png';

// Matches APK game.xml whitePieceLayout / blackPieceLayout:
// 80dp x 80dp FrameLayout with piece image and large centered count text.
export default function PieceCounter({ color, inHand }) {
  const isWhite = color === 'white';
  return (
    <div className="counter" aria-label={`${isWhite ? 'White' : 'Black'} pieces left to place: ${inHand}`}>
      <img
        src={isWhite ? whitePieceImg : blackPieceImg}
        alt=""
        className="counter-img"
        draggable="false"
      />
      <span className={'counter-count ' + (isWhite ? 'counter-dark' : 'counter-light')}>
        {inHand}
      </span>
    </div>
  );
}
