try {
  const m = await import('./background.js');
  window.__runTest = m.runTest;
  window.__importError = '';
} catch (e) {
  window.__importError = String((e && e.stack) || e);
  console.error('import failed', e);
}
