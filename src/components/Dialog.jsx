import React, { useEffect } from 'react';

// Modal shell shared by the Level and About dialogs. Escape and backdrop click close it.
export default function Dialog({ visible, title, onClose, children, actions }) {
  useEffect(() => {
    if (!visible) return undefined;
    const onKey = (e) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [visible, onClose]);

  if (!visible) return null;
  return (
    <div className="backdrop" onClick={onClose}>
      <div className="dialog" role="dialog" aria-modal="true" aria-label={title} onClick={(e) => e.stopPropagation()}>
        <h2>{title}</h2>
        {children}
        <div className="dialog-actions">{actions}</div>
      </div>
    </div>
  );
}

export function DialogButton({ label, onClick, primary }) {
  return (
    <button type="button" className={'btn' + (primary ? ' btn-primary' : '')} onClick={onClick}>
      {label}
    </button>
  );
}
