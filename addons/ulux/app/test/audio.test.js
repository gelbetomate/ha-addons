'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { buildUmpAudioDatagram } = require('../src/audio');
const { buildAudioPlayRemoteMessage } = require('../src/ump/builder');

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

test('builds the experimental UMP audio datagram with the recorded AMSNetID', () => {
  const payload = Buffer.alloc(882, 0x5A);
  const amsNetId = Buffer.from([255, 255, 255, 255, 1, 1]);

  const datagram = buildUmpAudioDatagram(payload, {
    sequenceId: 1,
    amsNetId,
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
