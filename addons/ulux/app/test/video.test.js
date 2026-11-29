'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const test = require('node:test');
const { Readable } = require('node:stream');
const Jimp = require('jimp');
const { createVideoStreamer, isHttpClientError } = require('../src/fileVideo');

test('recognizes FFmpeg HTTP 4XX source errors but not server errors', () => {
  assert.equal(isHttpClientError('Server returned 4XX Client Error'), true);
  assert.equal(isHttpClientError('Server returned 403 Forbidden'), true);
  assert.equal(isHttpClientError('Server returned 503 Service Unavailable'), false);
});

test('shows an error card and does not retry an HTTP 4XX video source', async () => {
  let spawnCount = 0;
  let resolveCard;
  const cardReceived = new Promise((resolve) => {
    resolveCard = resolve;
  });
  const streamer = createVideoStreamer({
    streamManager: {
      async streamImageToSwitch(_switchId, options) {
        resolveCard(options);
      },
    },
    udpSend() {},
    log: { debug() {}, info() {}, warning() {}, error() {} },
    streamConfig: { width: 176, height: 184 },
    spawnProcess() {
      spawnCount += 1;
      const child = new EventEmitter();
      child.exitCode = null;
      child.stdout = Readable.from([]);
      child.stderr = Readable.from([
        Buffer.from('Error opening input: Server returned 4XX Client Error'),
      ]);
      child.stdio = [];
      setTimeout(() => {
        child.exitCode = 8;
        child.emit('close', 8, null);
      }, 10);
      return child;
    },
  });

  streamer.start('test-switch', {
    source: 'https://example.invalid/video.webm',
    remoteHost: '192.0.2.1',
    remotePort: 34988,
    deviceId: 1,
    frameVersion: 0x0232,
    actorId: 1,
    audio: false,
    loop: true,
  });

  let timeout;
  const options = await Promise.race([
    cardReceived,
    new Promise((_, reject) => {
      timeout = setTimeout(() => reject(new Error('Timed out waiting for error card')), 5000);
    }),
  ]).finally(() => clearTimeout(timeout));
  const image = await Jimp.read(options.source.buffer);
  assert.equal(image.bitmap.width, 176);
  assert.equal(image.bitmap.height, 184);
  const header = Jimp.intToRGBA(image.getPixelColor(1, 1));
  assert.ok(header.r > 100 && header.g < 80 && header.b < 80);

  await new Promise((resolve) => setTimeout(resolve, 1100));
  assert.equal(spawnCount, 1);
});
