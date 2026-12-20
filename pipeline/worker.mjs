import { renderTexture } from './browser.mjs';

// A job may carry prepared RGBA to skip the image decoders.
self.onmessage = async ({ data }) => {
  try { self.postMessage(await renderTexture(data)); }
  catch (error) { self.postMessage({ error: error.message || 'Falha no processamento.' }); }
};
