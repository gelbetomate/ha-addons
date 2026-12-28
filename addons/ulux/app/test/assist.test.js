'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { createAssistSessionManager } = require('../src/assistSession');
const { MessageIds } = require('../src/ump/messageIds');

test('starts UMP recording on PTT and sends AudioStop on release', () => {
  const sent = [];
  const states = [];
  const debugLogs = [];
  const manager = createAssistSessionManager({
    config: {
      assist_ptt_key: 1,
      assist_mic_security_id: 0x12345678,
      assist_mic_high_sensitivity: true,
      audio_target_ip: '192.0.2.40',
      listen_port: 34988,
      mode: { ha_events: false },
    },
    udpSend(ip, port, data) {
      sent.push({ ip, port, data });
    },
    haClient: null,
    log: {
      debug(message) { debugLogs.push(message); },
      info() {},
      warning(message) { assert.fail(message); },
      error() {},
    },
    getDeviceTarget: () => ({
      ip: '192.0.2.25',
      port: 34988,
      ump_device_id: 0x5D,
      ump_frame_version: 0x0232,
    }),
  });
  manager.subscribe((event) => states.push(event.state));

  manager.handleKey({
    switch_id: 'device-1',
    switch_name: 'u::lux test',
    ip: '192.0.2.25',
    key: 1,
    action: 'pressed',
  });

  assert.equal(sent.length, 1);
  assert.equal(sent[0].ip, '192.0.2.25');
  assert.equal(sent[0].port, 34988);
  assert.equal(sent[0].data.readUInt16LE(12), 0x5D);
  assert.equal(sent[0].data.readUInt8(17), MessageIds.AudioRecord);
  assert.equal(sent[0].data.readUInt32LE(32), 0x12345678);
  assert.ok(debugLogs.some((message) => message.includes('Sent UMP AudioRecord')));
  assert.ok(debugLogs.every((message) => !message.includes('txHex=')));
  assert.ok(debugLogs.every((message) => !message.includes('78563412')));
  assert.deepEqual(states, ['started']);

  manager.handleKey({
    switch_id: 'device-1',
    ip: '192.0.2.25',
    key: 1,
    action: 'released',
  });

  assert.equal(sent.length, 2);
  assert.equal(sent[1].data.readUInt8(17), MessageIds.AudioStop);
  assert.equal(sent[1].data.readUInt8(20), 0x01);
  assert.deepEqual(states, ['started', 'stopped']);
});

test('refuses to start recording without the project microphone security ID', () => {
  let sendCount = 0;
  const warnings = [];
  const manager = createAssistSessionManager({
    config: {
      assist_ptt_key: 1,
      audio_target_ip: '192.0.2.40',
      listen_port: 34988,
      mode: { ha_events: false },
    },
    udpSend() {
      sendCount += 1;
    },
    haClient: null,
    log: { info() {}, warning(message) { warnings.push(message); }, error() {} },
    getDeviceTarget: () => ({
      ip: '192.0.2.25',
      port: 34988,
      ump_device_id: 0x5D,
      ump_frame_version: 0x0232,
    }),
  });

  manager.handleKey({
    switch_id: 'device-1',
    ip: '192.0.2.25',
    key: 1,
    action: 'pressed',
  });

  assert.equal(sendCount, 0);
  assert.match(warnings[0], /assist_mic_security_id is not configured/);
});

test('stops an explicit Wyoming/MQTT recording session during shutdown', () => {
  const sent = [];
  const manager = createAssistSessionManager({
    config: {
      assist_ptt_key: 1,
      assist_mic_security_id: 7,
      audio_target_ip: '192.0.2.40',
      listen_port: 34988,
      mode: { ha_events: false },
    },
    udpSend(ip, port, data) {
      sent.push(data);
    },
    haClient: null,
    log: { info() {}, warning(message) { assert.fail(message); }, error() {} },
    getDeviceTarget: () => ({
      ip: '192.0.2.25',
      port: 34988,
      ump_device_id: 0x5D,
      ump_frame_version: 0x0232,
    }),
  });

  assert.equal(manager.startSwitch('device-1'), true);
  manager.stopAll();

  assert.equal(sent.length, 2);
  assert.equal(sent[0].readUInt8(17), MessageIds.AudioRecord);
  assert.equal(sent[1].readUInt8(17), MessageIds.AudioStop);
  assert.equal(manager.stopSwitch('device-1'), false);
});
