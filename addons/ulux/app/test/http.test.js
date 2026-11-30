'use strict';

const assert = require('node:assert/strict');
const net = require('node:net');
const test = require('node:test');
const { createApiServer } = require('../src/http');

test('validates and persists media source URLs through the config API', async () => {
  const apiPort = await getAvailablePort();
  let resolveListening;
  const listening = new Promise((resolve) => {
    resolveListening = resolve;
  });
  let persistCount = 0;
  const config = {
    api_port: apiPort,
    media_sources: {
      radio_url: 'https://radio.example.test/live',
      video_url: 'https://video.example.test/test.webm',
    },
    mode: {},
    mqtt: {},
    ha: {},
    stream: {},
  };
  const api = createApiServer({
    config,
    udpSend() {},
    discoveryRegistry: {
      getStore: () => ({ getAll: () => [] }),
    },
    persistConfig: async () => {
      persistCount += 1;
    },
    log: {
      debug() {},
      info(message) {
        if (message.startsWith('HTTP API server listening')) resolveListening();
      },
      warning() {},
      error(message) {
        assert.fail(message);
      },
    },
  });

  api.start();
  try {
    await listening;
    const baseUrl = `http://127.0.0.1:${apiPort}/api`;
    const rejected = await fetch(`${baseUrl}/config/media-sources`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        radio_url: 'file:///local/audio.mp3',
        video_url: 'https://video.example.test/test.webm',
      }),
    });
    assert.equal(rejected.status, 400);
    assert.equal(persistCount, 0);

    const accepted = await fetch(`${baseUrl}/config/media-sources`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        radio_url: 'https://radio.example.test/house',
        video_url: 'http://video.example.test/clip.webm',
      }),
    });
    assert.equal(accepted.status, 200);
    const savedSources = {
      radio_url: 'https://radio.example.test/house',
      video_url: 'http://video.example.test/clip.webm',
    };
    assert.deepEqual((await accepted.json()).media_sources, savedSources);
    assert.equal(persistCount, 1);

    const currentConfig = await fetch(`${baseUrl}/config`);
    assert.deepEqual((await currentConfig.json()).media_sources, savedSources);
  } finally {
    api.close();
  }
});

async function getAvailablePort() {
  const probe = net.createServer();
  await new Promise((resolve, reject) => {
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', resolve);
  });
  const { port } = probe.address();
  await new Promise((resolve, reject) => {
    probe.close((err) => (err ? reject(err) : resolve()));
  });
  return port;
}
