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
const { createVideoErrorCard } = require('./ump/videoStream');
const {
  buildAudioPlayRemoteMessage,
  buildAudioStopMessage,
  buildActivateMessage,
  buildTelegramForDevice,
  buildVideoStopMessage,
} = require('./ump/builder');

const DEFAULT_WIDTH = 176;
const DEFAULT_HEIGHT = 184;

function createVideoStreamer({
  streamManager,
  udpSend,
  log,
  streamConfig,
  audioTransport,
  audioPort = DEFAULT_AUDIO_PORT,
  requestVideoState,
  getVideoState,
  getCurrentPageIndex,
  spawnProcess = spawn,
}) {
  const active = new Map();

  return {
    start(switchId, options) {
      this.stop(switchId);
      const currentPageIndex = Number.isInteger(options.pageIndex)
        ? options.pageIndex
        : getCurrentPageIndex?.(switchId);
      const state = {
        stop: false,
        process: null,
        pageIndex: Number.isInteger(currentPageIndex) ? currentPageIndex : null,
      };
      active.set(String(switchId), state);
      runVideo({
        switchId,
        state,
        streamManager,
        udpSend,
        log,
        streamConfig,
        audioTransport,
        audioPort,
        requestVideoState,
        getVideoState,
        spawnProcess,
        ...options,
      })
        .catch((err) => {
          if (!state.stop) log.error(`File video failed for ${switchId}: ${err.message}`);
        })
        .finally(() => {
          if (active.get(String(switchId)) === state) active.delete(String(switchId));
        });
    },

    stop(switchId) {
      const state = active.get(String(switchId));
      if (!state) return;
      state.stop = true;
      state.process?.kill('SIGTERM');
      streamManager.cancel?.(switchId);
      active.delete(String(switchId));
    },

    pageChanged(switchId, pageIndex) {
      if (!Number.isInteger(pageIndex) || pageIndex < 0) return false;
      const state = active.get(String(switchId));
      if (!state) return false;
      if (state.pageIndex === null) {
        state.pageIndex = pageIndex;
        return false;
      }
      if (state.pageIndex === pageIndex) return false;

      log.info(
        `Page changed for ${switchId} (${state.pageIndex} -> ${pageIndex}); stopping video stream`
      );
      this.stop(switchId);
      return true;
    },
  };
}

async function runVideo({
  switchId,
  state,
  streamManager,
  udpSend,
  log,
  streamConfig,
  audioTransport,
  audioPort = DEFAULT_AUDIO_PORT,
  filePath,
  source,
  remoteHost,
  remotePort,
  deviceId,
  frameVersion,
  actorId,
  requestVideoState,
  getVideoState,
  spawnProcess = spawn,
  loop = true,
  audio = true,
  realtime = false,
}) {
  let width = streamConfig.width || DEFAULT_WIDTH;
  let height = streamConfig.height || DEFAULT_HEIGHT;
  const maxFps = Math.max(1, Number(streamConfig.max_fps) || 10);
  const input = filePath || source?.path || source?.url || source;
  const isFile = !/^[a-z][a-z\d+\-.]*:\/\//i.test(input || '');
  if (!input || typeof input !== 'string') {
    throw new Error('Video source must be a file path or URL');
  }

  udpSend(
    remoteHost,
    remotePort,
    buildTelegramForDevice(
      deviceId,
      frameVersion,
      buildActivateMessage({ activate: true, deactivate: false }),
    ),
  );
  await sleep(500);

  if (typeof requestVideoState === 'function') {
    requestVideoState({ switchId, deviceId, frameVersion, actorId });
    await sleep(250);
    const videoState = getVideoState?.(switchId);
    if (
      streamConfig.use_video_state_bounds !== false &&
      videoState?.video_possible &&
      Number.isInteger(videoState.width) &&
      Number.isInteger(videoState.height) &&
      videoState.width > 0 &&
      videoState.height > 0
    ) {
      width = videoState.width;
      height = videoState.height;
      actorId = Number.isInteger(videoState.actor_id) ? videoState.actor_id : actorId;
      log.info(
        `Using negotiated video bounds for ${switchId}: ` +
        `${width}x${height}, actor=${actorId}`
      );
    }
  }

  const sequenceId = (Date.now() >>> 0) & 0x7FFFFFFF;
  let videoSessionStarted = false;

  while (!state.stop) {
    const loopInFfmpeg = loop && isFile;
    const ffmpeg = spawnProcess('ffmpeg', [
      '-hide_banner',
      '-loglevel', 'error',
      '-nostdin',
      ...(isFile || realtime ? ['-re'] : []),
      ...(loopInFfmpeg ? ['-stream_loop', '-1'] : []),
      '-i', input,
      '-map', '0:v:0',
      '-vf', `fps=${maxFps},scale=${width}:${height}`,
      '-f', 'image2pipe',
      '-vcodec', 'mjpeg',
      '-q:v', '5',
      'pipe:1',
      ...(audio && audioTransport ? [
        '-map', '0:a?',
        '-vn',
        '-f', 's16le',
        '-ar', '22050',
        '-ac', '1',
        'pipe:3',
      ] : []),
    ], {
      windowsHide: true,
      stdio: audio && audioTransport
        ? ['ignore', 'pipe', 'pipe', 'pipe']
        : ['ignore', 'pipe', 'pipe'],
    });
    const ffmpegClosed = new Promise((resolve) => ffmpeg.once('close', resolve));
    let ffmpegErrorOutput = '';
    ffmpeg.stderr.on('data', (chunk) => {
      const output = chunk.toString();
      ffmpegErrorOutput = (ffmpegErrorOutput + output).slice(-8192);
      const message = output.trim();
      if (message) log.error(`FFmpeg for ${switchId}: ${message}`);
    });
    state.process = ffmpeg;
    const audioSender = audio && audioTransport
      ? audioTransport.createSender({
        remoteHost,
        remotePort: audioPort,
        codec: CODECS.PCM_22K,
        includeHeader: false,
        umpHeader: {
          sequenceId: UMP_AUDIO_SEQUENCE_ID,
          amsNetId: UMP_AUDIO_AMS_NET_ID,
        },
      })
      : null;
    const audioPipe = audioSender ? ffmpeg.stdio[3] : null;
    let audioOutputStarted = false;
    let audioNoDataTimer = null;
    let audioRemoteStarted = false;
    if (audioSender && audioPipe) {
      audioNoDataTimer = setTimeout(() => {
        if (!audioOutputStarted && !state.stop) {
          log.warning(`FFmpeg has produced no decoded audio for ${switchId} after 5 seconds`);
        }
      }, 5000);
      audioPipe.on('data', (chunk) => {
        if (state.stop) return;
        if (!audioOutputStarted) {
          audioOutputStarted = true;
          clearTimeout(audioNoDataTimer);
          audioNoDataTimer = null;
          log.info(`FFmpeg audio output started for ${switchId} (${chunk.length} initial bytes)`);
          const control = buildTelegramForDevice(
            deviceId,
            frameVersion,
            buildAudioPlayRemoteMessage({
              sequenceId: UMP_AUDIO_SEQUENCE_ID,
              bytesPerFrame: UMP_AUDIO_BYTES_PER_FRAME,
              delayBetweenFrames: UMP_AUDIO_DELAY_BETWEEN_FRAMES,
            }),
          );
          udpSend(remoteHost, remotePort, control);
          log?.debug?.(
            `Sent UMP AudioPlayRemote (video+audio) to ${remoteHost}:${remotePort} ` +
            `(seq=${UMP_AUDIO_SEQUENCE_ID}, audioPort=${audioPort}, txHex=${control.toString('hex')})`,
          );
          audioRemoteStarted = true;
          audioSender.start();
          log.info(`Starting outbound audio stream for ${switchId} to ${remoteHost}:${audioPort}`);
        }
        audioSender.push(chunk);
      });
      ffmpeg.once('close', () => {
        if (audioNoDataTimer) clearTimeout(audioNoDataTimer);
      });
    } else if (audio) {
      log.error(
        `Audio requested for ${switchId}, but ${audioSender ? 'FFmpeg audio pipe' : 'audio transport'} is unavailable`
      );
    }

    let buffer = Buffer.alloc(0);
    for await (const chunk of ffmpeg.stdout) {
      if (state.stop) continue;
      buffer = Buffer.concat([buffer, chunk]);
      let end;
      while ((end = findJpegEnd(buffer)) >= 0) {
        const frame = buffer.subarray(0, end + 2);
        buffer = buffer.subarray(end + 2);
        const skipSessionReset = videoSessionStarted;
        const imageStream = streamManager.streamImageToSwitch(switchId, {
          source: { buffer: frame },
          remoteHost,
          remotePort,
          deviceId,
          frameVersion,
          actorId,
          width,
          height,
          sequenceId,
          udpSend,
          log,
          linesPerPacket: streamConfig.lines_per_packet || 4,
          interPacketDelayMs: streamConfig.inter_packet_delay_ms ?? 1,
          waitForAck: false,
          skipSessionReset,
        });
        videoSessionStarted = true;
        await imageStream;
        const frameDelayMs = Number(streamConfig.inter_frame_delay_ms ?? 0);
        if (!state.stop && frameDelayMs > 0) {
          await new Promise((resolve) => setTimeout(resolve, frameDelayMs));
        }
        if (state.stop) break;
      }
    }

    audioSender?.stop();
    if (audioRemoteStarted) {
      udpSend(
        remoteHost,
        remotePort,
        buildTelegramForDevice(deviceId, frameVersion, buildAudioStopMessage()),
      );
    }
    state.process = null;
    await ffmpegClosed;
    if (!state.stop && isHttpClientError(ffmpegErrorOutput)) {
      log.warning(`Video source returned HTTP 4XX for ${switchId}; displaying an error card`);
      await streamManager.streamImageToSwitch(switchId, {
        source: { buffer: await createVideoErrorCard(width, height) },
        remoteHost,
        remotePort,
        deviceId,
        frameVersion,
        actorId,
        width,
        height,
        linesPerPacket: streamConfig.lines_per_packet || 4,
        interPacketDelayMs: streamConfig.inter_packet_delay_ms ?? 1,
        waitForAck: false,
      });
      videoSessionStarted = false;
      break;
    }
    if (!state.stop && loop) {
      if (ffmpeg.exitCode === 0) {
        log.info(`Video source ended for ${switchId}; restarting in 1 second`);
      } else {
        log.warning(`FFmpeg exited with code ${ffmpeg.exitCode}; restarting in 1 second`);
      }
      await sleep(1000);
    }
    if (!loop) break;
  }

  if (videoSessionStarted) {
    udpSend(
      remoteHost,
      remotePort,
      buildTelegramForDevice(deviceId, frameVersion, buildVideoStopMessage(sequenceId)),
    );
  }
}

function findJpegEnd(buffer) {
  const start = buffer.indexOf(Buffer.from([0xFF, 0xD8]));
  if (start < 0) return -1;
  const end = buffer.indexOf(Buffer.from([0xFF, 0xD9]), start + 2);
  return end;
}

function defaultVideoPath() {
  return path.join(__dirname, '..', 'assets', 'centaur_1.mpg');
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isHttpClientError(output) {
  return /Server returned 4(?:\d{2}|XX)\b/i.test(output);
}

module.exports = {
  createVideoStreamer,
  createFileVideoStreamer: createVideoStreamer,
  defaultVideoPath,
  isHttpClientError,
};
