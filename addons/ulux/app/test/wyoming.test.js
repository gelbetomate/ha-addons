'use strict';

const assert = require('node:assert/strict');
const net = require('node:net');
const test = require('node:test');
const { createWyomingServer, AUDIO_FORMAT } = require('../src/wyoming');
const { UMP_AUDIO_AMS_NET_ID } = require('../src/audio');
const { CODECS } = require('../src/audioCodec');
const { MessageIds } = require('../src/ump/messageIds');

test('Wyoming advertises UMP format, forwards microphone frames, and plays/stops UMP audio', async () => {
  const port = await getAvailablePort();
  const sent = [];
  const pcmChunks = [];
  let senderOptions;
  let inputListener;
  let resolveSenderStarted;
  const senderStarted = new Promise((resolve) => {
    resolveSenderStarted = resolve;
  });
  const audioTransport = {
    subscribe(switchId, listener) {
      assert.equal(switchId, 'device-1');
      inputListener = listener;
      return () => { inputListener = null; };
    },
    createSender(options) {
      senderOptions = options;
      return {
        start() { resolveSenderStarted(); },
        push(chunk) { pcmChunks.push(Buffer.from(chunk)); },
        stop() {},
      };
    },
  };
  const device = {
    ip: '192.0.2.25',
    port: 34988,
    ump_device_id: 0x5D,
    ump_frame_version: 0x0232,
  };
  const server = createWyomingServer({
    config: {
      wyoming_port: port,
      listen_host: '127.0.0.1',
      wyoming_switch_id: 'device-1',
      switches: [],
      audio_port: 34980,
      assist_speaker_volume: 70,
    },
    audioTransport,
    assistSession: {
      subscribe() { return () => {}; },
      startSwitch() { return true; },
      stopSwitch() { return true; },
    },
    udpSend(ip, destinationPort, data) {
      sent.push({ ip, destinationPort, data });
    },
    getDeviceTarget() { return device; },
    log: { debug() {}, info() {}, warning(message) { assert.fail(message); }, error() {} },
  });

  server.start();
  const socket = net.createConnection({ host: '127.0.0.1', port });
  let response = Buffer.alloc(0);
  socket.on('data', (data) => {
    response = Buffer.concat([response, data]);
  });
  try {
    await onceConnected(socket);
    socket.write(`${JSON.stringify({ type: 'describe' })}\n`);
    await waitFor(() => response.toString('utf8').includes('"rate":22050'));
    assert.deepEqual(AUDIO_FORMAT, { rate: 22050, width: 2, channels: 1 });

    socket.write(`${JSON.stringify({ type: 'run-pipeline' })}\n`);
    await waitFor(() => typeof inputListener === 'function');
    inputListener({
      streamId: 1,
      sampleRate: 22050,
      width: 2,
      channels: 1,
      pcm: Buffer.alloc(882, 0x25),
    });
    await waitFor(() => response.toString('utf8').includes('"type":"audio-chunk"'));

    const speakerStart = `${JSON.stringify({
      type: 'audio-start',
      data: { rate: 22050, width: 2, channels: 1 },
    })}\n`;
    const pcm = Buffer.alloc(882, 0x44);
    const speakerChunk = Buffer.concat([
      Buffer.from(`${JSON.stringify({ type: 'audio-chunk', payload_length: pcm.length })}\n`),
      pcm,
    ]);
    socket.write(speakerStart);
    await waitFor(() => senderOptions !== undefined);
    await new Promise((resolve, reject) => {
      socket.write(speakerChunk, (err) => (err ? reject(err) : resolve()));
    });
    await withTimeout(senderStarted, 'UMP output sender did not start');

    assert.equal(senderOptions.remoteHost, device.ip);
    assert.equal(senderOptions.remotePort, 34980);
    assert.equal(senderOptions.codec, CODECS.PCM_22K);
    assert.equal(senderOptions.includeHeader, false);
    assert.deepEqual(senderOptions.umpHeader.amsNetId, UMP_AUDIO_AMS_NET_ID);
    assert.deepEqual(pcmChunks, [pcm]);
    assert.equal(sent[0].data.readUInt8(17), MessageIds.AudioPlayRemote);

    socket.write(`${JSON.stringify({ type: 'audio-stop' })}\n`);
    await waitFor(() => sent.length === 2);
    assert.equal(sent[1].data.readUInt8(17), MessageIds.AudioStop);
  } finally {
    if (!socket.destroyed) {
      const closed = new Promise((resolve) => socket.once('close', resolve));
      socket.destroy();
      await closed;
    }
    server.stop();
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

function onceConnected(socket) {
  return new Promise((resolve, reject) => {
    socket.once('connect', resolve);
    socket.once('error', reject);
  });
}

function waitFor(predicate) {
  return withTimeout(new Promise((resolve) => {
    const interval = setInterval(() => {
      if (!predicate()) return;
      clearInterval(interval);
      resolve();
    }, 5);
  }), 'Timed out waiting for Wyoming audio event');
}

function withTimeout(promise, message) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(message)), 3000);
    }),
  ]).finally(() => clearTimeout(timer));
}
