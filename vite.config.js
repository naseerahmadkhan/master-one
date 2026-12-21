import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// Deploying under a sub-folder? Build with:  VITE_BASE=/games/morris/ npm run build
// Keep it an absolute path (not './'): the engine worker fetches tb3v3.bin using this base.
export default defineConfig({
  base: process.env.VITE_BASE || '/',
  plugins: [react()],
});
