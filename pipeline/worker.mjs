import { renderTexture } from './browser.mjs';

self.onmessage = async ({ data }) => {
  try { self.postMessage(await renderTexture(data)); }
  catch (error) { self.postMessage({ error: error.message || 'Falha no processamento.' }); }
};
