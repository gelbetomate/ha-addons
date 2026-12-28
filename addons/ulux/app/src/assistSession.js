'use strict';

const {
  buildAudioRecordMessage,
  buildAudioStopMessage,
  buildTelegramForDevice,
} = require('./ump/builder');

function createAssistSessionManager({
  config,
  udpSend,
  haClient,
  log,
  getDeviceTarget = () => null,
}) {
  const sessions = new Map();
  const listeners = new Set();
  const keyNumber = config.assist_ptt_key || 1;

  function handleKey(edge) {
    if (edge.key !== keyNumber) return;
    if (edge.action === 'pressed') return start(edge);
    if (edge.action === 'released') return stop(edge);
  }

  function getControlTarget(edge) {
    const switchId = edge.switch_id || edge.ip;
    const registered = getDeviceTarget(switchId) || {};
    const target = {
      ip: edge.ip || registered.ip,
      port: registered.port || config.listen_port || 34988,
      deviceId: edge.ump_device_id ?? registered.ump_device_id,
      frameVersion: edge.ump_frame_version ?? registered.ump_frame_version,
    };
    if (
      !target.ip ||
      !Number.isInteger(target.deviceId) ||
      !Number.isInteger(target.frameVersion)
    ) {
      log.warning(`Cannot control u::lux Assist session for ${switchId}: device UMP context is unavailable`);
      return null;
    }
    return target;
  }

  function sendMessage(target, message) {
    const telegram = buildTelegramForDevice(target.deviceId, target.frameVersion, message);
    udpSend(target.ip, target.port, telegram);
    return telegram;
  }

  function start(edge, notifyListeners = true) {
    const switchId = edge.switch_id || edge.ip;
    if (sessions.has(switchId)) return true;
    const targetIp = String(config.audio_target_ip || '').trim();
    if (!targetIp) {
      log.warning(`Cannot start u::lux Assist session for ${switchId}: audio_target_ip is not configured`);
      return false;
    }
    const microphoneSecurityId = config.assist_mic_security_id;
    if (
      !Number.isInteger(microphoneSecurityId) ||
      microphoneSecurityId < 0 ||
      microphoneSecurityId > 0xFFFFFFFF
    ) {
      log.warning(`Cannot start u::lux Assist session for ${switchId}: assist_mic_security_id is not configured`);
      return false;
    }
    const target = getControlTarget(edge);
    if (!target) return false;

    let message;
    try {
      message = buildAudioRecordMessage({
        microphoneSecurityId,
        targetIp,
        sequenceId: 1,
        highSensitivity: config.assist_mic_high_sensitivity === true,
      });
    } catch (err) {
      log.warning(`Cannot start u::lux Assist session for ${switchId}: ${err.message}`);
      return false;
    }
    const telegram = sendMessage(target, message);
    log?.debug?.(
      `Sent UMP AudioRecord to ${target.ip}:${target.port} ` +
      `(targetIp=${targetIp}, audioPort=${config.audio_port || 34980}, ` +
      `highSensitivity=${config.assist_mic_high_sensitivity === true}, ` +
      `txHex=${telegram.toString('hex')})`,
    );
    sessions.set(switchId, {
      edge,
      target,
      targetIp,
    });
    if (notifyListeners) {
      for (const listener of listeners) listener({ state: 'started', switch_id: switchId });
    }
    fireSessionEvent('started', edge, targetIp);
    log.info(`Started u::lux UMP push-to-talk session for ${switchId}`);
    return true;
  }

  function startSwitch(switchId, { notifyListeners = true } = {}) {
    const target = getDeviceTarget(switchId);
    if (!target?.ip) {
      log.warning(`Cannot start u::lux Assist session for ${switchId}: device is not registered`);
      return false;
    }
    return start({
      switch_id: switchId,
      switch_name: target.name,
      ip: target.ip,
      key: keyNumber,
    }, notifyListeners);
  }

  function stop(edge) {
    const switchId = edge.switch_id || edge.ip;
    const session = sessions.get(switchId);
    if (!session) return;
    finish(switchId, session, edge);
  }

  function finish(switchId, session, edge = session.edge) {
    sendMessage(session.target, buildAudioStopMessage({ stopNormal: true }));
    sessions.delete(switchId);
    for (const listener of listeners) listener({ state: 'stopped', switch_id: switchId });
    fireSessionEvent('stopped', edge, session.targetIp);
    log.info(`Stopped u::lux UMP push-to-talk session for ${switchId}`);
  }

  function stopSwitch(switchId) {
    const key = String(switchId);
    const session = sessions.get(key);
    if (!session) return false;
    finish(key, session);
    return true;
  }

  function fireSessionEvent(state, edge, targetIp) {
    if (!haClient || !config.mode.ha_events) return;
    haClient.fireEvent('ulux_assist_session', {
      state,
      switch_id: edge.switch_id,
      switch_name: edge.switch_name,
      key: edge.key,
      target_ip: targetIp,
      timestamp: new Date().toISOString(),
    }).catch((err) => log.error('Failed to fire ulux_assist_session:', err.message));
  }

  function stopAll() {
    for (const [switchId, session] of sessions) {
      log.info(`Stopping u::lux Assist session during shutdown for ${switchId}`);
      finish(switchId, session);
    }
  }

  function subscribe(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  return { handleKey, startSwitch, stopAll, stopSwitch, subscribe };
}

module.exports = { createAssistSessionManager };
