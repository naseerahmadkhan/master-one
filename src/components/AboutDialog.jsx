import React from 'react';
import Dialog, { DialogButton } from './Dialog.jsx';
import { APP_NAME } from '../config.js';

// Matches APK About dialog strings from f.smali:
// Title: "Master One", Message: "(c) Theo Heinze 2002-2012, www.theinze.net", Button: "Wow !"
export default function AboutDialog({ visible, onClose }) {
  return (
    <Dialog
      visible={visible}
      title={APP_NAME}
      onClose={onClose}
      actions={<DialogButton label="Wow !" primary onClick={onClose} />}
    >
      <p>(c) Theo Heinze 2002-2012, www.theinze.net</p>
    </Dialog>
  );
}
