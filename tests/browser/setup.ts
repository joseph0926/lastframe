import { afterEach, beforeEach } from 'vitest';
import { resetCapture } from '../../src/capture';
import { resetChannel } from '../../src/channel';

function deleteDatabase(): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.deleteDatabase('lastframe');
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error ?? new Error('deleteDatabase failed'));
  });
}

beforeEach(async () => {
  window.history.replaceState(null, '', '/');
  document.body.innerHTML = '<div id="root"></div>';
  document.documentElement.removeAttribute('data-lastframe');
  resetChannel();
  await deleteDatabase();
});

afterEach(async () => {
  await resetCapture();
  document.getElementById('lastframe-overlay')?.remove();
});
