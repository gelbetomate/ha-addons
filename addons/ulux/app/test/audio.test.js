'use strict';

const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { PassThrough } = require('node:stream');
const {
  DEFAULT_AUDIO_PORT,
  createAudioTransport,
  buildUmpAudioDatagram,
  UMP_AUDIO_AMS_NET_ID,
} = require('../src/audio');
const { createAudioStreamer, defaultAudioPath } = require('../src/audioStreamer');
const { loadConfig } = require('../src/config');
const {
  buildAudioPlayRemoteMessage,
  buildAudioRecordMessage,
} = require('../src/ump/builder');
const { MessageIds } = require('../src/ump/messageIds');
const { parseAudioDatagram } = require('../src/audioCodec');

test('uses the UMP audio port and migrates legacy port settings', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'ulux-audio-config-'));
  const optionsPath = path.join(directory, 'options.json');
  fs.writeFileSync(optionsPath, JSON.stringify({
    audio_port: 35000,
    ha: { token: 'test-token' },
  }));
  try {
    assert.equal(DEFAULT_AUDIO_PORT, 34980);
    assert.equal(loadConfig(optionsPath).audio_port, 34980);
  } finally {
    fs.unlinkSync(optionsPath);
    fs.rmdirSync(directory);
  }
});

test('bundles a non-empty MP3 test source', () => {
  assert.ok(fs.statSync(defaultAudioPath()).size > 0);
});

test('remote audio keeps the video page visible at audible volume', () => {
  const message = buildAudioPlayRemoteMessage();

  assert.equal(message.readUInt8(4), 100);
  assert.equal(message.readUInt16LE(6), 0x0A);
  assert.equal(message.readUInt16LE(10), 1);
  assert.equal(message.readUInt16LE(12), 882);
  assert.equal(message.readUInt32LE(16), 20000);
  assert.equal(message.readUInt32LE(20), 0xFFFFFFFF);
  assert.equal(message.readUInt32LE(24), 0);
  assert.equal(message.readUInt16LE(28), 0);
});

test('builds the UMP audio datagram with the configured AMSNetID', () => {
  const payload = Buffer.alloc(882, 0x5A);
  const amsNetId = Buffer.from([255, 255, 255, 255, 1, 1]);

  const datagram = buildUmpAudioDatagram(payload, {
    sequenceId: 1,
    amsNetId,
  });

  test('builds AudioRecord with the configured security ID and reserved fields zeroed', () => {
    const message = buildAudioRecordMessage({
      microphoneSecurityId: 0x12345678,
      targetIp: '192.0.2.25',
      sequenceId: 3,
      highSensitivity: true,
    });

    assert.equal(message.length, 32);
    assert.equal(message.readUInt8(0), 32);
    assert.equal(message.readUInt8(1), MessageIds.AudioRecord);
    assert.equal(message.readUInt16LE(4), 0x40);
    assert.equal(message.readUInt16LE(6), 3);
    assert.equal(message.readUInt16LE(8), 882);
    assert.equal(message.readUInt16LE(10), 0);
    assert.equal(message.readUInt32LE(12), 20000);
    assert.equal(message.readUInt32LE(16), 0x12345678);
    assert.deepEqual(message.subarray(20, 24), Buffer.from([192, 0, 2, 25]));
    assert.deepEqual(message.subarray(24, 30), UMP_AUDIO_AMS_NET_ID);
    assert.equal(message.readUInt16LE(30), 0);
  });

  test('rejects invalid AudioRecord security IDs and target addresses', () => {
    assert.throws(
      () => buildAudioRecordMessage({ microphoneSecurityId: -1, targetIp: '192.0.2.25' }),
      /32-bit unsigned integer/,
    );
    assert.throws(
      () => buildAudioRecordMessage({ microphoneSecurityId: 1, targetIp: 'not-an-ip' }),
      /Invalid IPv4 targetIp/,
    );
  });

  test('decodes UMP audio frames without treating the stream ID as a packet sequence', () => {
    const payload = Buffer.alloc(882, 0x33);
    const datagram = buildUmpAudioDatagram(payload, {
      sequenceId: 7,
      amsNetId: UMP_AUDIO_AMS_NET_ID,
    });

    const frame = parseAudioDatagram(datagram);
    assert.equal(frame.sequence, null);
    assert.equal(frame.streamId, 7);
    assert.deepEqual(frame.amsNetId, UMP_AUDIO_AMS_NET_ID);
    assert.equal(frame.sampleRate, 22050);
    assert.equal(frame.width, 2);
    assert.deepEqual(frame.pcm, payload);
  });

  assert.equal(datagram.length, 890);
  assert.deepEqual(
    datagram.subarray(0, 8),
    Buffer.from([1, 0, 255, 255, 255, 255, 1, 1]),
  );
  assert.deepEqual(datagram.subarray(8), payload);
});

test('rejects invalid UMP audio header fields', () => {
  assert.throws(
    () => buildUmpAudioDatagram(Buffer.alloc(882), {
      sequenceId: 0x10000,
      amsNetId: Buffer.alloc(6),
    }),
    /16-bit unsigned integer/,
  );
  assert.throws(
    () => buildUmpAudioDatagram(Buffer.alloc(882), {
      sequenceId: 3,
      amsNetId: Buffer.alloc(5),
    }),
    /6-byte Buffer/,
  );
});

test('streams audio-only PCM and sends UMP stop when the source ends', async () => {
  const outbound = [];
  const pcmChunks = [];
  const eventOrder = [];
  const loggedErrors = [];
  let resolveSpawned;
  let senderStopped;
  const stopped = new Promise((resolve) => {
    senderStopped = resolve;
  });
  const spawned = new Promise((resolve) => {
    resolveSpawned = resolve;
  });
  let senderOptions;
  const streamer = createAudioStreamer({
    audioTransport: {
      createSender(options) {
        senderOptions = options;
        return {
          start() { eventOrder.push('sender-start'); },
          push(chunk) {
            pcmChunks.push(Buffer.from(chunk));
            eventOrder.push('pcm');
          },
          stop() { senderStopped(); },
        };
      },
    },
    audioPort: 34980,
    udpSend(host, port, data) {
      outbound.push({ host, port, data });
      if (data.readUInt8(17) === MessageIds.AudioPlayRemote) {
        eventOrder.push('control-start');
      }
    },
    log: {
      debug() {},
      info() {},
      warning() {},
      error(message) { loggedErrors.push(message); },
    },
    spawnProcess(command, args) {
      assert.equal(command, 'ffmpeg');
      assert.ok(args.includes('https://stream.example.test/radio'));
      assert.equal(args.includes('-re'), false);
      const child = new EventEmitter();
      child.exitCode = null;
      child.stdout = new PassThrough();
      child.stderr = new PassThrough();
      child.kill = () => {};
      resolveSpawned(child);
      return child;
    },
  });

  streamer.start('test-switch', {
    source: 'https://stream.example.test/radio',
    remoteHost: '192.0.2.1',
    remotePort: 34988,
    deviceId: 1,
    frameVersion: 0x0232,
  });
  const child = await withTimeout(spawned, 'FFmpeg did not start');
  assert.equal(outbound.length, 0);

  child.stdout.write(Buffer.alloc(882, 0x24));
  assert.deepEqual(eventOrder, ['control-start', 'sender-start', 'pcm']);
  child.stdout.end();
  child.stderr.end();
  child.exitCode = 0;
  child.emit('close', 0, null);

  await withTimeout(stopped, 'Audio sender did not stop after EOF');

  assert.deepEqual(loggedErrors, []);
  assert.equal(senderOptions.remoteHost, '192.0.2.1');
  assert.equal(senderOptions.remotePort, 34980);
  assert.equal(senderOptions.includeHeader, false);
  assert.equal(senderOptions.umpHeader.sequenceId, 1);
  assert.equal(senderOptions.umpHeader.amsNetId.length, 6);
  assert.deepEqual(pcmChunks, [Buffer.alloc(882, 0x24)]);
  assert.equal(outbound[0].port, 34988);
  assert.equal(outbound[0].data.readUInt8(17), MessageIds.AudioPlayRemote);
  assert.equal(outbound[0].data.readUInt16LE(22), 0x02);
  assert.equal(outbound[0].data.readInt16LE(26), 1);
  assert.equal(outbound.at(-1).data.readUInt8(17), MessageIds.AudioStop);
});

test('stopping before PCM starts kills FFmpeg without starting remote audio', async () => {
  let resolveSpawned;
  let senderStopped;
  let killed = false;
  const spawned = new Promise((resolve) => {
    resolveSpawned = resolve;
  });
  const stopped = new Promise((resolve) => {
    senderStopped = resolve;
  });
  const outbound = [];
  const streamer = createAudioStreamer({
    audioTransport: {
      createSender() {
        return {
          start() {},
          push() {},
          stop() { senderStopped(); },
        };
      },
    },
    udpSend(host, port, data) {
      outbound.push({ host, port, data });
    },
    log: { debug() {}, info() {}, warning() {}, error() {} },
    spawnProcess() {
      const child = new EventEmitter();
      child.exitCode = null;
      child.stdout = new PassThrough();
      child.stderr = new PassThrough();
      child.kill = () => {
        killed = true;
        child.exitCode = 143;
        child.stdout.end();
        child.stderr.end();
        child.emit('close', 143, null);
      };
      resolveSpawned(child);
      return child;
    },
  });

  streamer.start('test-switch', {
    source: 'https://stream.example.test/radio',
    remoteHost: '192.0.2.1',
    remotePort: 34988,
    deviceId: 1,
    frameVersion: 0x0232,
  });
  await withTimeout(spawned, 'FFmpeg did not start');
  assert.equal(streamer.stop('test-switch'), true);
  await withTimeout(stopped, 'Audio sender did not stop');

  assert.equal(killed, true);
  assert.deepEqual(outbound, []);
  assert.equal(streamer.stop('test-switch'), false);
});

test('rejects unsupported audio URL schemes and paths outside add-on assets', () => {
  const streamer = createAudioStreamer({
    audioTransport: { createSender() {} },
    udpSend() {},
    log: { debug() {}, info() {}, warning() {}, error() {} },
    spawnProcess() {
      throw new Error('FFmpeg should not start for an invalid source');
    },
  });
  const options = {
    remoteHost: '192.0.2.1',
    remotePort: 34988,
    deviceId: 1,
    frameVersion: 0x0232,
  };

  assert.throws(
    () => streamer.start('test-switch', { ...options, source: 'file:///etc/passwd' }),
    /HTTP or HTTPS/,
  );
  assert.throws(
    () => streamer.start('test-switch', { ...options, source: '../README.md' }),
    /inside the add-on assets directory/,
  );
});

test('logs debug hex headers for inbound UDP 34980 packets and AudioPlayRemote control', async () => {
  const debugLogs = [];
  const warningLogs = [];
  const transport = createAudioTransport({
    host: '127.0.0.1',
    port: 0,
    log: {
      debug(message) { debugLogs.push(message); },
      info() {},
      warning(message) { warningLogs.push(message); },
      error(message) { assert.fail(message); },
    },
  });

  const dgram = require('node:dgram');
  const sender = dgram.createSocket('udp4');
  let boundPort;
  const bound = new Promise((resolve) => {
    const origDebug = debugLogs.push.bind(debugLogs);
    debugLogs.push = (msg) => {
      origDebug(msg);
      const match = /^Audio UDP socket bound on [^:]+:(\d+)$/.exec(msg);
      if (match) {
        boundPort = Number(match[1]);
        resolve();
      }
    };
  });

  transport.start();
  try {
    await withTimeout(bound, 'Audio transport did not bind');
    const badPacket = Buffer.from('deadbeef01020304', 'hex');
    await new Promise((resolve, reject) => {
      sender.send(badPacket, boundPort, '127.0.0.1', (err) => (err ? reject(err) : resolve()));
    });
    // Trigger onFrame path to also exercise warning log with head hex
    const unsub = transport.subscribe('127.0.0.1', () => {});
    await new Promise((resolve, reject) => {
      sender.send(badPacket, boundPort, '127.0.0.1', (err) => (err ? reject(err) : resolve()));
    });
    await new Promise((resolve) => setTimeout(resolve, 50));
    unsub();

    assert.ok(
      debugLogs.some((msg) => msg.includes('Audio packet #1 from 127.0.0.1:') && msg.includes('head=deadbeef01020304')),
      `Expected inbound hex debug log, got: ${JSON.stringify(debugLogs)}`,
    );
    assert.ok(
      warningLogs.some((msg) => msg.includes('Invalid audio packet from 127.0.0.1:') && msg.includes('head=deadbeef01020304')),
      `Expected invalid packet warning with hex, got: ${JSON.stringify(warningLogs)}`,
    );
  } finally {
    sender.close();
    transport.stop();
  }
});

function withTimeout(promise, message) {
  let timer;
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(message)), 3000);
    }),
  ]).finally(() => clearTimeout(timer));
}
