'use strict';

const assert = require('node:assert/strict');
const test = require('node:test');
const { handleCommandMessage } = require('../src/handlers/command');

test('routes MQTT microphone recording commands through the UMP Assist session manager', async () => {
  const calls = [];
  const context = {
    config: {
      switches: [{ switch_id: 'device-1', ip: '192.0.2.25', port: 34988 }],
      listen_port: 34988,
    },
    udpSend() {
      assert.fail('MQTT microphone commands must use the shared Assist session manager');
    },
    discoveryRegistry: null,
    videoStreamer: null,
    streamManager: null,
    assistSession: {
      startSwitch(switchId) {
        calls.push(['start', switchId]);
        return true;
      },
      stopSwitch(switchId) {
        calls.push(['stop', switchId]);
        return true;
      },
    },
    log: { info() {}, warning(message) { assert.fail(message); } },
  };

  await handleCommandMessage({
    command: 'audio/record/start',
    switchId: 'device-1',
    payload: {},
  }, context);
  await handleCommandMessage({
    command: 'audio/record/stop',
    switchId: 'device-1',
    payload: {},
  }, context);

  assert.deepEqual(calls, [
    ['start', 'device-1'],
    ['stop', 'device-1'],
  ]);
});
