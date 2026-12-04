'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const test = require('node:test');
const { PassThrough, Readable } = require('node:stream');
const Jimp = require('jimp');
const { createVideoStreamer, isHttpClientError } = require('../src/fileVideo');
const { createStreamManager } = require('../src/ump/videoStream');
const handlePage = require('../src/handlers/page');
const { MessageIds } = require('../src/ump/messageIds');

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

test('a changed PageIndex stops an active file stream and cancels its frame', async () => {
  let resolveSpawned;
  let resolveFrameStarted;
  let releaseFrame;
  let cancelCount = 0;
  let killed = false;
  let firstFrameSkippedSessionReset = null;
  let streamedFrameCount = 0;
  const ffmpegErrors = [];
  const spawned = new Promise((resolve) => {
    resolveSpawned = resolve;
  });
  const frameStarted = new Promise((resolve) => {
    resolveFrameStarted = resolve;
  });
  const streamer = createVideoStreamer({
    streamManager: {
      streamImageToSwitch(_switchId, options) {
        streamedFrameCount += 1;
        firstFrameSkippedSessionReset = options.skipSessionReset;
        resolveFrameStarted();
        return new Promise((resolve) => {
          releaseFrame = resolve;
        });
      },
      cancel() {
        cancelCount += 1;
        releaseFrame?.({ cancelled: true });
      },
    },
    udpSend() {},
    log: {
      debug() {},
      info() {},
      warning() {},
      error(message) { ffmpegErrors.push(message); },
    },
    streamConfig: { width: 176, height: 184 },
    getCurrentPageIndex: () => 1,
    spawnProcess() {
      const child = new EventEmitter();
      child.exitCode = null;
      child.stdout = new PassThrough();
      child.stderr = new PassThrough();
      child.stdio = [];
      child.kill = () => {
        killed = true;
        child.stdout.write(Buffer.from([0xFF, 0xD8, 0xFF, 0xD9]));
        child.stdout.end();
        child.stderr.end();
        child.exitCode = 143;
        child.emit('close', 143, null);
      };
      resolveSpawned(child);
      setImmediate(() => child.stdout.write(Buffer.from([0xFF, 0xD8, 0xFF, 0xD9])));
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

  const child = await withTimeout(
    spawned,
    'FFmpeg did not start',
  );
  assert.equal(streamer.pageChanged('test-switch', 1), false);
  assert.equal(killed, false);

  await withTimeout(
    frameStarted,
    'Video frame did not start',
  );
  assert.equal(firstFrameSkippedSessionReset, false);
  assert.equal(streamer.pageChanged('test-switch', 2), true);
  assert.equal(killed, true);
  assert.equal(cancelCount, 1);
  assert.equal(child.exitCode, 143);
  assert.equal(streamedFrameCount, 1);
  assert.deepEqual(ffmpegErrors, []);
});

test('starts video audio only after FFmpeg produces PCM data', async () => {
  let resolveSpawned;
  let resolveSenderStopped;
  const spawned = new Promise((resolve) => {
    resolveSpawned = resolve;
  });
  const senderStopped = new Promise((resolve) => {
    resolveSenderStopped = resolve;
  });
  const outbound = [];
  const eventOrder = [];
  const streamer = createVideoStreamer({
    streamManager: { cancel() {} },
    udpSend(_host, _port, packet) {
      outbound.push(packet);
      if (
        packet.readUInt16LE(0) === 0x8601 &&
        packet.readUInt8(17) === MessageIds.AudioPlayRemote
      ) {
        eventOrder.push('control-start');
      }
    },
    log: { debug() {}, info() {}, warning() {}, error() {} },
    streamConfig: { width: 176, height: 184 },
    audioTransport: {
      createSender() {
        return {
          start() { eventOrder.push('sender-start'); },
          push() { eventOrder.push('pcm'); },
          stop() { resolveSenderStopped(); },
        };
      },
    },
    spawnProcess() {
      const child = new EventEmitter();
      child.exitCode = null;
      child.stdout = new PassThrough();
      child.stderr = new PassThrough();
      child.stdio = [null, child.stdout, child.stderr, new PassThrough()];
      child.kill = () => {
        child.stdout.end();
        child.stderr.end();
        child.stdio[3].end();
        child.exitCode = 143;
        child.emit('close', 143, null);
      };
      resolveSpawned(child);
      return child;
    },
  });

  streamer.start('test-switch', {
    source: 'https://example.invalid/video.mp4',
    remoteHost: '192.0.2.1',
    remotePort: 34988,
    deviceId: 1,
    frameVersion: 0x0232,
    actorId: 1,
    audio: true,
    loop: false,
  });

  const child = await withTimeout(spawned, 'FFmpeg did not start', 3000);
  assert.deepEqual(eventOrder, []);
  child.stdio[3].write(Buffer.alloc(128, 0x24));
  assert.deepEqual(eventOrder, ['control-start', 'sender-start', 'pcm']);

  streamer.stop('test-switch');
  await withTimeout(senderStopped, 'Video audio sender did not stop', 3000);
  assert.equal(
    outbound.filter(
      (packet) => packet.readUInt16LE(0) === 0x8601 &&
        packet.readUInt8(17) === MessageIds.AudioPlayRemote
    ).length,
    1,
  );
});

test('forwards a received PageIndex to the active video streamer', () => {
  let changedPage = null;
  let currentPageIndex = 1;
  let forgottenSessions = 0;
  const context = {
    senderIp: '192.0.2.1',
    switch: { switch_id: 'test-switch', name: 'Test switch' },
    timestamp: '2026-01-01T00:00:00.000Z',
  };
  const services = {
    discoveryRegistry: {
      getStore: () => ({ findByIp: () => ({ current_page: currentPageIndex }) }),
      updateCurrentPage(_ip, pageIndex) {
        currentPageIndex = pageIndex;
      },
    },
    forgetGeekMagicSession() {
      forgottenSessions += 1;
    },
    videoStreamer: {
      pageChanged(switchId, pageIndex) {
        changedPage = { switchId, pageIndex };
      },
    },
    log: { info() {} },
  };
  const pageMessage = {
    msgId: MessageIds.PageIndex,
    data: Buffer.from([0, 0, 0, 0, 2]),
  };

  handlePage(
    pageMessage,
    context,
    services,
  );

  assert.deepEqual(changedPage, { switchId: 'test-switch', pageIndex: 2 });
  assert.equal(forgottenSessions, 1);

  handlePage(pageMessage, context, services);
  assert.equal(forgottenSessions, 1);
});

test('cancels pending video packets when a stream is interrupted', async () => {
  let packetCount = 0;
  let streamManager;
  const udpSend = () => {
    packetCount += 1;
    if (packetCount === 1) streamManager.cancel('test-switch');
  };
  streamManager = createStreamManager({
    udpSend,
    log: { debug() {}, info() {}, warning() {} },
  });

  const result = await streamManager.streamImageToSwitch('test-switch', {
    source: { testPattern: { frame: 0 } },
    remoteHost: '192.0.2.1',
    remotePort: 34988,
    udpSend,
    log: { debug() {}, info() {}, warning() {} },
    width: 16,
    height: 16,
    linesPerPacket: 1,
    interPacketDelayMs: 0,
    waitForAck: false,
    skipSessionReset: true,
  });

  assert.equal(result.cancelled, true);
  assert.equal(packetCount, 1);
});

test('sends the first video packet without a fixed post-VideoStart delay', async () => {
  const sent = [];
  const delays = [];
  const streamManager = createStreamManager({
    udpSend(_host, _port, packet) {
      sent.push(packet);
    },
    log: { debug() {}, info() {}, warning() {} },
    sleepFn: async (delay) => delays.push(delay),
  });

  await streamManager.streamImageToSwitch('test-switch', {
    source: { testPattern: { frame: 0 } },
    remoteHost: '192.0.2.1',
    remotePort: 34988,
    udpSend(_host, _port, packet) {
      sent.push(packet);
    },
    log: { debug() {}, info() {}, warning() {} },
    width: 16,
    height: 16,
    linesPerPacket: 16,
    interPacketDelayMs: 0,
    waitForAck: false,
    sequenceId: 7,
  });

  assert.equal(sent[0].readUInt8(17), MessageIds.VideoStop);
  assert.equal(sent[1].readUInt8(17), MessageIds.VideoStart);
  assert.equal(sent[2].readUInt16LE(0), 0x8602);
  assert.deepEqual(delays, [50]);
});

function withTimeout(promise, message, timeoutMs = 2000) {
  let timeout;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timeout = setTimeout(() => reject(new Error(message)), timeoutMs);
    }),
  ]).finally(() => clearTimeout(timeout));
}
