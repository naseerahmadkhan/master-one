// Persists the engine's search budget (which defines level and rating) in localStorage.
import { STORAGE_KEYS } from '../config.js';

/** Read the saved adaptive search budget (null when nothing is saved). */
export async function loadNodes() {
  try {
    const value = window.localStorage.getItem(STORAGE_KEYS.nodes);
    return value == null ? null : Number(value);
  } catch (e) {
    return null;
  }
}

/** Save the adaptive search budget. */
export async function saveNodes(nodes) {
  try {
    window.localStorage.setItem(STORAGE_KEYS.nodes, String(nodes));
  } catch (e) {
    // Storage is a convenience; the game works without it.
  }
}
