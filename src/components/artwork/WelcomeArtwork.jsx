import React from 'react';

// Editable React/CSS recreation of APK splash screen (welcomeh.jpg).
// Radial white-to-gray vignette with crisp monospace/OCR-A style typography.
const currentYear = new Date().getFullYear()
export default function WelcomeArtwork({
  title = 'Master One',
  edition = 'Ultra Instinct',
  copyright = `(c) 2002-${currentYear} Naseer Khan`,
  website = 'www.naseer.one',
  taglineLine1 = "Nine Men's Morris",
  taglineLine2 = 'for the serious player',
  features = [
    '* adaptive playing strength *',
    '* rating system *',
    '* no take-back *',
  ],
}) {
  return (
    <div className="welcome-card">
      <div className="welcome-header">
        <h1 className="welcome-title">{title}</h1>
        <div className="welcome-edition">{edition}</div>
      </div>

      <div className="welcome-copy">
        <div>{copyright}</div>
        <div>{website}</div>
      </div>

      <div className="welcome-tagline">
        <div>{taglineLine1}</div>
        <div>{taglineLine2}</div>
      </div>

      <ul className="welcome-features">
        {features.map((item, idx) => (
          <li key={idx}>{item}</li>
        ))}
      </ul>
    </div>
  );
}
