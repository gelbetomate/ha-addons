'use strict';

const { spawn } = require('child_process');
const path = require('path');
const { CODECS } = require('./audioCodec');
const {
  DEFAULT_AUDIO_PORT,
  UMP_AUDIO_AMS_NET_ID,
  UMP_AUDIO_BYTES_PER_FRAME,
  UMP_AUDIO_DELAY_BETWEEN_FRAMES,
  UMP_AUDIO_SEQUENCE_ID,
} = require('./audio');
const {
  buildAudioPlayRemoteMessage,
  buildAudioStopMessage,
  buildTelegramForDevice,
} = require('./ump/builder');

function createAudioStreamer({
  audioTransport,
  audioPort = DEFAULT_AUDIO_PORT,
  udpSend,
  log,
  spawnProcess = spawn,
}) {
  const active = new Map();

  function finish(state, killProcess) {
    if (state.finished) return;
    state.finished = true;
    state.sender?.stop();
    if (state.remoteStarted) {
      const stopTelegram = buildTelegramForDevice(
        state.deviceId,
        state.frameVersion,
        buildAudioStopMessage(),
      );
      udpSend(state.remoteHost, state.remotePort, stopTelegram);
      log?.debug?.(
        `Sent UMP AudioStop to ${state.remoteHost}:${state.remotePort} ` +
        `(txHex=${stopTelegram.toString('hex')})`,
      );
    }
    if (killProcess) state.process?.kill('SIGTERM');
    if (active.get(state.switchId) === state) active.delete(state.switchId);
  }

  function stop(switchId) {
    const state = active.get(String(switchId));
    if (!state) return false;
    state.cancelled = true;
    finish(state, true);
    return true;
  }

  function start(switchId, options = {}) {
    const key = String(switchId);
    const source = options.source;
    if (typeof source !== 'string' || source.trim() === '') {
      throw new TypeError('Audio source must be a non-empty file path or URL');
    }
    const resolvedSource = resolveAudioSource(source.trim());
    if (!audioTransport) throw new Error('Audio transport is unavailable');
    if (!options.remoteHost || !Number.isInteger(options.remotePort)) {
      throw new TypeError('Audio stream requires a target host and port');
    }

    const state = {
      switchId: key,
      source: resolvedSource,
      remoteHost: options.remoteHost,
      remotePort: options.remotePort,
      deviceId: options.deviceId,
      frameVersion: options.frameVersion,
      volume: options.volume,
      realtime: options.realtime === true,
      process: null,
      sender: null,
      remoteStarted: false,
      cancelled: false,
      finished: false,
    };

    stop(key);
    active.set(key, state);
    runAudio(state, { audioTransport, audioPort, udpSend, log, spawnProcess })
      .then(() => finish(state, false))
      .catch((err) => {
        if (!state.cancelled) log.error(`Audio stream failed for ${key}: ${err.message}`);
        finish(state, true);
      });
    return true;
  }

  return { start, stop };
}

function resolveAudioSource(source) {
  if (/^https?:\/\//i.test(source)) return source;
  if (/^[a-z][a-z\d+\-.]*:\/\//i.test(source)) {
    throw new TypeError('Audio stream URLs must use HTTP or HTTPS');
  }

  const assetsDirectory = path.resolve(__dirname, '..', 'assets');
  const resolvedPath = path.resolve(source);
  const relativePath = path.relative(assetsDirectory, resolvedPath);
  if (
    relativePath === '..' ||
    relativePath.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relativePath)
  ) {
    throw new TypeError('Local audio files must be inside the add-on assets directory');
  }
  return resolvedPath;
}

function defaultAudioPath() {
  return path.join(__dirname, '..', 'assets', 'taureon-clip_04_intro-448.mp3');
}

async function runAudio(state, {
  audioTransport,
  audioPort,
  udpSend,
  log,
  spawnProcess,
}) {
  const isFile = !/^[a-z][a-z\d+\-.]*:\/\//i.test(state.source);
  const ffmpeg = spawnProcess('ffmpeg', [
    '-hide_banner',
    '-loglevel', 'error',
    '-nostdin',
    ...(isFile || state.realtime ? ['-re'] : []),
    '-i', state.source,
    '-map', '0:a:0',
    '-vn',
    '-f', 's16le',
    '-ar', '22050',
    '-ac', '1',
    'pipe:1',
  ], {
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  state.process = ffmpeg;
  let processError = null;
  const closed = new Promise((resolve) => {
    let settled = false;
    const settle = (result) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };
    ffmpeg.once('error', (err) => {
      processError = err;
      settle({ error: err });
    });
    ffmpeg.once('close', (code, signal) => settle({ code, signal }));
  });

  const sender = audioTransport.createSender({
    remoteHost: state.remoteHost,
    remotePort: audioPort,
    codec: CODECS.PCM_22K,
    includeHeader: false,
    umpHeader: {
      sequenceId: UMP_AUDIO_SEQUENCE_ID,
      amsNetId: UMP_AUDIO_AMS_NET_ID,
    },
  });
  state.sender = sender;

  let ffmpegErrorOutput = '';
  let audioOutputStarted = false;
  ffmpeg.stderr.on('data', (chunk) => {
    const message = chunk.toString().trim();
    ffmpegErrorOutput = (ffmpegErrorOutput + message).slice(-8192);
    if (message) log.error(`FFmpeg audio for ${state.switchId}: ${message}`);
  });
  ffmpeg.stdout.on('data', (chunk) => {
    if (state.finished) return;
    if (!audioOutputStarted) {
      audioOutputStarted = true;
      log.info(`FFmpeg audio output started for ${state.switchId}`);
      const control = buildTelegramForDevice(
        state.deviceId,
        state.frameVersion,
        buildAudioPlayRemoteMessage({
          volume: state.volume ?? 100,
          playFlags: 0x02,
          sequenceId: UMP_AUDIO_SEQUENCE_ID,
          bytesPerFrame: UMP_AUDIO_BYTES_PER_FRAME,
          delayBetweenFrames: UMP_AUDIO_DELAY_BETWEEN_FRAMES,
        }),
      );
      udpSend(state.remoteHost, state.remotePort, control);
      log?.debug?.(
        `Sent UMP AudioPlayRemote to ${state.remoteHost}:${state.remotePort} ` +
        `(deviceId=${state.deviceId ?? 0x5d}, frameVersion=0x${Number(state.frameVersion ?? 0x0232).toString(16)}, ` +
        `volume=${state.volume ?? 100}, playFlags=0x02, seq=${UMP_AUDIO_SEQUENCE_ID}, ` +
        `audioPort=${audioPort}, txHex=${control.toString('hex')})`,
      );
      state.remoteStarted = true;
      sender.start();
      log.info(
        `Starting audio-only stream for ${state.switchId} to ${state.remoteHost}:${audioPort}`
      );
    }
    sender.push(chunk);
  });

  const result = await closed;

  if (!state.cancelled && (processError || result.code !== 0)) {
    const detail = processError?.message || ffmpegErrorOutput || `exit code ${result.code}`;
    log.error(`Audio source ended for ${state.switchId}: ${detail}`);
  } else {
    log.info(`Audio-only stream finished for ${state.switchId}`);
  }
}

module.exports = { createAudioStreamer, defaultAudioPath };
