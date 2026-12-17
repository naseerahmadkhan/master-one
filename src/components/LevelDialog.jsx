import React, { useEffect, useState } from 'react';
import Dialog, { DialogButton } from './Dialog.jsx';
import { LEVELS } from '../config.js';
import { ratingFromNodes } from '../engine/rating.js';

// Matches APK Level dialog from GameActivity.smali:
// Title: "Level", options: Beginner / Intermediate / Master, button: "LET'S ROCK!"
export default function LevelDialog({ visible, currentIndex, onConfirm, onClose }) {
  const [choice, setChoice] = useState(currentIndex);
  useEffect(() => {
    if (visible) setChoice(currentIndex);
  }, [visible, currentIndex]);

  return (
    <Dialog
      visible={visible}
      title="Level"
      onClose={onClose}
      actions={
        <>
          <DialogButton label="Cancel" onClick={onClose} />
          <DialogButton label="LET'S ROCK!" primary onClick={() => onConfirm(choice)} />
        </>
      }
    >
      {LEVELS.map((level, i) => (
        <label key={level.key} className="level-row">
          <input type="radio" name="level" checked={choice === i} onChange={() => setChoice(i)} />
          <span className="level-name">{level.label}</span>
          <span className="level-rating">{ratingFromNodes(level.nodes)} ELO</span>
        </label>
      ))}
    </Dialog>
  );
}
