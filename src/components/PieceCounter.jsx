import React from 'react';
import StonePiece from './artwork/StonePiece.jsx';

// Editable component version of APK whitePieceLayout / blackPieceLayout.
export default function PieceCounter({ color, inHand }) {
  const isWhite = color === 'white';
  return (
    <div className="counter" aria-label={`${isWhite ? 'White' : 'Black'} pieces left to place: ${inHand}`}>
      <StonePiece color={isWhite ? 'white' : 'black'} size={76} className="counter-img" />
      <span className={'counter-count ' + (isWhite ? 'counter-dark' : 'counter-light')}>
        {inHand}
      </span>
    </div>
  );
}
