'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { buildUmpAudioDatagram } = require('../src/audio');
const { buildAudioPlayRemoteMessage } = require('../src/ump/builder');

test('remote audio keeps the video page visible at audible volume', () => {
  const message = buildAudioPlayRemoteMessage();

  assert.equal(message.readUInt8(4), 100);
  assert.equal(message.readUInt16LE(6), 0x0A);
  assert.equal(message.readUInt16LE(10), 3);
});

test('builds a UMP audio datagram with the stream ID and AMSNetID', () => {
  const payload = Buffer.alloc(882, 0x5A);
  const amsNetId = Buffer.from([192, 168, 1, 20, 1, 1]);

  const datagram = buildUmpAudioDatagram(payload, {
    sequenceId: 3,
    amsNetId,
  });

  assert.equal(datagram.length, 890);
  assert.deepEqual(
    datagram.subarray(0, 8),
    Buffer.from([3, 0, 192, 168, 1, 20, 1, 1]),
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
