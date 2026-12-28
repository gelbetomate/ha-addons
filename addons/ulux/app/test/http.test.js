'use strict';

const assert = require('node:assert/strict');
const net = require('node:net');
const test = require('node:test');
const WebSocket = require('ws');
const { createApiServer } = require('../src/http');
const { MessageIds } = require('../src/ump/messageIds');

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
    const bridgeConfig = await currentConfig.json();
    assert.deepEqual(bridgeConfig.media_sources, savedSources);
    assert.equal(bridgeConfig.api_port, apiPort);
    assert.ok(Array.isArray(bridgeConfig.bridge_addresses));
  } finally {
    api.close();
  }
});

test('audio config API uses UMP AudioRecord, AudioStop, and AudioVolume messages', async () => {
  const apiPort = await getAvailablePort();
  let resolveListening;
  const listening = new Promise((resolve) => {
    resolveListening = resolve;
  });
  const sent = [];
  const debugLogs = [];
  const api = createApiServer({
    config: {
      api_port: apiPort,
      audio_port: 34980,
      audio_target_ip: '192.0.2.40',
      assist_mic_security_id: 0x12345678,
      assist_mic_high_sensitivity: false,
      listen_port: 34988,
      mode: {},
      mqtt: {},
      ha: {},
      stream: {},
      switches: [],
    },
    udpSend(ip, port, data) {
      sent.push({ ip, port, data });
    },
    discoveryRegistry: {
      getStore: () => ({
        getAll: () => [],
        get: (switchId) => switchId === 'device-1' ? ({
          switch_id: switchId,
          ip: '192.0.2.25',
          port: 34988,
          ump_device_id: 0x5D,
          ump_frame_version: 0x0232,
        }) : null,
      }),
    },
    persistConfig: async () => {},
    log: {
      debug(message) { debugLogs.push(message); },
      info(message) {
        if (message.startsWith('HTTP API server listening')) resolveListening();
      },
      warning() {},
      error(message) { assert.fail(message); },
    },
  });

  api.start();
  try {
    await listening;
    const url = `http://127.0.0.1:${apiPort}/api/switch/device-1/audio/config`;
    const recording = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        mic_on: true,
        mic_high_sensitivity: true,
        speaker_volume: 55,
      }),
    });
    assert.equal(recording.status, 200);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].ip, '192.0.2.25');
    assert.equal(sent[0].port, 34988);
    assert.equal(sent[0].data.readUInt8(17), MessageIds.AudioRecord);
    assert.equal(sent[0].data.readUInt32LE(32), 0x12345678);
    assert.equal(sent[0].data.readUInt8(49), MessageIds.AudioVolume);
    assert.equal(sent[0].data.readUInt8(52), 55);
    assert.ok(debugLogs.some((message) => message.includes('UMP audio config details')));
    assert.ok(debugLogs.every((message) => !message.includes('txHex=')));
    assert.ok(debugLogs.every((message) => !message.includes('78563412')));

    const stopped = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mic_on: false, speaker_on: false }),
    });
    assert.equal(stopped.status, 200);
    assert.equal(sent.length, 2);
    assert.equal(sent[1].data.readUInt8(17), MessageIds.AudioStop);
    assert.equal(sent[1].data.readUInt8(23), MessageIds.AudioVolume);
    assert.equal(sent[1].data.readUInt8(26), 0);
  } finally {
    api.close();
  }
});

test('local UMP sound supports play flags without stopping a video stream', async () => {
  const apiPort = await getAvailablePort();
  let resolveListening;
  const listening = new Promise((resolve) => {
    resolveListening = resolve;
  });
  const sent = [];
  let videoStopCount = 0;
  const api = createApiServer({
    config: {
      api_port: apiPort,
      listen_port: 34988,
      mode: {},
      mqtt: {},
      ha: {},
      stream: {},
      switches: [],
    },
    udpSend(ip, port, data) {
      sent.push({ ip, port, data });
    },
    discoveryRegistry: {
      getStore: () => ({
        getAll: () => [],
        get: (switchId) => switchId === 'device-1' ? ({
          switch_id: switchId,
          ip: '192.0.2.25',
          port: 34988,
          ump_device_id: 0x5D,
          ump_frame_version: 0x0232,
        }) : null,
      }),
    },
    videoStreamer: {
      start() {},
      stop() { videoStopCount += 1; },
    },
    audioStreamer: { start() {}, stop() { return false; } },
    log: {
      debug() {},
      info(message) {
        if (message.startsWith('HTTP API server listening')) resolveListening();
      },
      warning() {},
      error(message) { assert.fail(message); },
    },
  });

  api.start();
  try {
    await listening;
    const response = await fetch(
      `http://127.0.0.1:${apiPort}/api/switch/device-1/audio/play`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sound_index: 7,
          volume: 75,
          equalizer: 2,
          increment_volume: true,
          dont_change_volume: true,
          no_audio_page: true,
          inc_volume_time: 1200,
          repeats: 2,
          delay_before_repeat: 250,
        }),
      },
    );

    assert.equal(response.status, 200);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].ip, '192.0.2.25');
    assert.equal(sent[0].port, 34988);
    assert.equal(sent[0].data.readUInt8(17), MessageIds.AudioPlayLocal);
    assert.equal(sent[0].data.readUInt8(20), 75);
    assert.equal(sent[0].data.readUInt8(21), 2);
    assert.equal(sent[0].data.readUInt16LE(22), 0x38);
    assert.equal(sent[0].data.readUInt16LE(24), 1200);
    assert.equal(sent[0].data.readUInt16LE(26), 2);
    assert.equal(sent[0].data.readUInt16LE(28), 250);
    assert.equal(sent[0].data.readUInt16LE(30), 7);
    assert.equal(videoStopCount, 0);
  } finally {
    api.close();
  }
});

test('audio WebSocket sends UMP playback control and UMP-framed audio packets', async () => {
  const apiPort = await getAvailablePort();
  let resolveListening;
  const listening = new Promise((resolve) => {
    resolveListening = resolve;
  });
  const sent = [];
  const pcmChunks = [];
  let senderOptions;
  let senderStarted = false;
  const api = createApiServer({
    config: {
      api_port: apiPort,
      audio_port: 34980,
      assist_speaker_volume: 60,
      listen_port: 34988,
      mode: {},
      mqtt: {},
      ha: {},
      stream: {},
      switches: [],
    },
    udpSend(ip, port, data) {
      sent.push({ ip, port, data });
    },
    audioTransport: {
      createSender(options) {
        senderOptions = options;
        return {
          start() { senderStarted = true; },
          push(chunk) { pcmChunks.push(Buffer.from(chunk)); },
          stop() {},
        };
      },
    },
    discoveryRegistry: {
      getStore: () => ({
        getAll: () => [],
        get: (switchId) => switchId === 'device-1' ? ({
          switch_id: switchId,
          ip: '192.0.2.25',
          port: 34988,
          ump_device_id: 0x5D,
          ump_frame_version: 0x0232,
        }) : null,
      }),
    },
    persistConfig: async () => {},
    log: {
      debug() {},
      info(message) {
        if (message.startsWith('HTTP API server listening')) resolveListening();
      },
      warning() {},
      error(message) { assert.fail(message); },
    },
  });

  api.start();
  let client;
  try {
    await listening;
    client = new WebSocket(`ws://127.0.0.1:${apiPort}/api/audio/ws/device-1?mode=send`);
    const opened = once(client, 'open');
    const ready = once(client, 'message');
    await opened;
    await ready;
    const pcm = Buffer.alloc(882, 0x52);
    client.send(pcm);
    await waitFor(() => senderStarted);

    assert.equal(senderOptions.remoteHost, '192.0.2.25');
    assert.equal(senderOptions.remotePort, 34980);
    assert.equal(senderOptions.codec, 4);
    assert.equal(senderOptions.includeHeader, false);
    assert.equal(senderOptions.umpHeader.sequenceId, 1);
    assert.deepEqual(pcmChunks, [pcm]);
    assert.equal(sent[0].data.readUInt8(17), MessageIds.AudioPlayRemote);
    assert.equal(sent[0].data.readUInt16LE(26), 1);

    const closed = once(client, 'close');
    client.close();
    await closed;
    await waitFor(() => sent.length === 2);
    assert.equal(sent[1].data.readUInt8(17), MessageIds.AudioStop);
  } finally {
    if (client && client.readyState !== WebSocket.CLOSED) {
      const closed = once(client, 'close');
      client.terminate();
      await closed;
    }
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

function once(emitter, eventName) {
  return new Promise((resolve, reject) => {
    emitter.once(eventName, resolve);
    emitter.once('error', reject);
  });
}

function waitFor(predicate) {
  return new Promise((resolve, reject) => {
    const timer = setInterval(() => {
      if (!predicate()) return;
      clearInterval(timer);
      clearTimeout(timeout);
      resolve();
    }, 5);
    const timeout = setTimeout(() => {
      clearInterval(timer);
      reject(new Error('Timed out waiting for audio WebSocket'));
    }, 3000);
  });
}
