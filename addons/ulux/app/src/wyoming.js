'use strict';

const net = require('net');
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

const AUDIO_FORMAT = Object.freeze({ rate: 22050, width: 2, channels: 1 });

function createWyomingServer({
  config,
  audioTransport,
  assistSession,
  udpSend,
  getDeviceTarget = () => null,
  log,
}) {
  const server = net.createServer((socket) => {
    const client = createClient(socket);
    log.info(`Wyoming client connected from ${socket.remoteAddress}`);
    socket.on('close', () => client.close());
    socket.on('error', (err) => log.warning(`Wyoming client error: ${err.message}`));
  });

  function createClient(socket) {
    const switchId = config.wyoming_switch_id || config.switches[0]?.switch_id;
    const state = {
      buffer: Buffer.alloc(0),
      inputActive: false,
      inputStreamStarted: false,
      outputSender: null,
      outputTarget: null,
      outputStarted: false,
      unsubscribe: null,
      assistUnsubscribe: null,
      closed: false,
    };

    function target() {
      return getDeviceTarget(switchId) ||
        (config.switches || []).find((item) => item.switch_id === switchId);
    }

    function writeEvent(type, data = {}, payload = null) {
      if (state.closed) return;
      const header = { type, data, version: '1.10.2' };
      if (payload?.length) header.payload_length = payload.length;
      socket.write(`${JSON.stringify(header)}\n`);
      if (payload?.length) socket.write(payload);
    }

    function reportError(message) {
      log.warning(`Wyoming audio error for ${switchId}: ${message}`);
      writeEvent('error', { code: 'audio-error', message });
    }

    function handleEvent(event) {
      switch (event.type) {
        case 'describe':
          writeEvent('info', {
            satellite: {
              name: config.wyoming_name || `u::lux ${switchId || 'satellite'}`,
              supports_trigger: true,
            },
            mic: { name: 'u::lux microphone', mic_format: AUDIO_FORMAT },
            snd: { name: 'u::lux speaker', snd_format: AUDIO_FORMAT },
          });
          break;
        case 'run-pipeline':
          if (assistSession && !assistSession.startSwitch(switchId, { notifyListeners: false })) {
            reportError(`UMP microphone recording could not start for ${switchId}`);
            break;
          }
          startInput();
          break;
        case 'audio-start':
          startOutput(event.data);
          break;
        case 'audio-chunk':
          pushOutput(event.payload);
          break;
        case 'audio-stop':
          stopOutput();
          writeEvent('played');
          break;
        case 'pause-satellite':
          {
            const recordingStopped = assistSession?.stopSwitch(switchId) === true;
            stopOutput({ sendStop: !recordingStopped });
          }
          stopInput();
          break;
        default:
          break;
      }
    }

    function startInput() {
      if (state.inputActive) return;
      if (!audioTransport || !switchId) {
        reportError('UMP audio transport or switch ID is unavailable');
        return;
      }
      state.inputActive = true;
      state.unsubscribe = audioTransport.subscribe(switchId, (frame) => {
        if (!state.inputActive || frame.streamId !== UMP_AUDIO_SEQUENCE_ID) return;
        if (!state.inputStreamStarted) {
          writeEvent('audio-start', AUDIO_FORMAT);
          state.inputStreamStarted = true;
        }
        writeEvent('audio-chunk', AUDIO_FORMAT, frame.pcm);
      });
      writeEvent('streaming-started');
    }

    function stopInput() {
      if (!state.inputActive) return;
      state.inputActive = false;
      state.unsubscribe?.();
      state.unsubscribe = null;
      if (state.inputStreamStarted) writeEvent('audio-stop');
      state.inputStreamStarted = false;
      writeEvent('streaming-stopped');
    }

    function startOutput(format = {}) {
      if (state.outputSender || !switchId) return;
      if (
        Number(format.rate ?? AUDIO_FORMAT.rate) !== AUDIO_FORMAT.rate ||
        Number(format.width ?? AUDIO_FORMAT.width) !== AUDIO_FORMAT.width ||
        Number(format.channels ?? AUDIO_FORMAT.channels) !== AUDIO_FORMAT.channels
      ) {
        reportError(
          `unsupported PCM format ${format.rate || '?'} Hz, ` +
          `${format.width || '?'} byte, ${format.channels || '?'} channel; ` +
          'expected 22050 Hz mono signed 16-bit PCM',
        );
        return;
      }
      const device = target();
      if (!device?.ip) {
        reportError(`UMP device ${switchId} is not registered`);
        return;
      }
      if (!audioTransport) {
        reportError('UMP audio transport is unavailable');
        return;
      }
      if (!Number.isInteger(device.ump_device_id) || !Number.isInteger(device.ump_frame_version)) {
        reportError(`UMP device context is unavailable for ${switchId}`);
        return;
      }
      state.outputTarget = {
        ip: device.ip,
        port: device.port || config.listen_port || 34988,
        deviceId: device.ump_device_id,
        frameVersion: device.ump_frame_version,
      };
      state.outputSender = audioTransport.createSender({
        remoteHost: device.ip,
        remotePort: config.audio_port || DEFAULT_AUDIO_PORT,
        codec: CODECS.PCM_22K,
        includeHeader: false,
        umpHeader: {
          sequenceId: UMP_AUDIO_SEQUENCE_ID,
          amsNetId: UMP_AUDIO_AMS_NET_ID,
        },
      });
    }

    function pushOutput(payload) {
      if (!payload?.length) return;
      if (!state.outputSender) {
        reportError('audio-chunk received without a supported audio-start');
        return;
      }
      if (!state.outputStarted) {
        const control = buildTelegramForDevice(
          state.outputTarget.deviceId,
          state.outputTarget.frameVersion,
          buildAudioPlayRemoteMessage({
            volume: config.assist_speaker_volume ?? 70,
            playFlags: 0x02,
            sequenceId: UMP_AUDIO_SEQUENCE_ID,
            bytesPerFrame: UMP_AUDIO_BYTES_PER_FRAME,
            delayBetweenFrames: UMP_AUDIO_DELAY_BETWEEN_FRAMES,
          }),
        );
        udpSend(state.outputTarget.ip, state.outputTarget.port, control);
        log?.debug?.(
          `Sent UMP AudioPlayRemote (wyoming) to ${state.outputTarget.ip}:${state.outputTarget.port} ` +
          `(seq=${UMP_AUDIO_SEQUENCE_ID}, audioPort=${config.audio_port || DEFAULT_AUDIO_PORT}, txHex=${control.toString('hex')})`,
        );
        state.outputSender.start();
        state.outputStarted = true;
        log.info(`Started u::lux UMP speaker stream for ${switchId}`);
      }
      state.outputSender.push(payload);
    }

    function stopOutput({ sendStop = true } = {}) {
      state.outputSender?.stop();
      state.outputSender = null;
      if (sendStop && state.outputStarted && state.outputTarget) {
        udpSend(
          state.outputTarget.ip,
          state.outputTarget.port,
          buildTelegramForDevice(
            state.outputTarget.deviceId,
            state.outputTarget.frameVersion,
            buildAudioStopMessage({ stopNormal: true }),
          ),
        );
      }
      state.outputTarget = null;
      state.outputStarted = false;
    }

    function feed(data) {
      state.buffer = Buffer.concat([state.buffer, data]);
      while (true) {
        const newline = state.buffer.indexOf(0x0A);
        if (newline < 0) return;
        let header;
        try {
          header = JSON.parse(state.buffer.subarray(0, newline).toString('utf8'));
        } catch (err) {
          log.warning(`Invalid Wyoming header: ${err.message}`);
          state.buffer = state.buffer.subarray(newline + 1);
          continue;
        }
        const dataLength = header.data_length || 0;
        const payloadLength = header.payload_length || 0;
        const totalLength = newline + 1 + dataLength + payloadLength;
        if (state.buffer.length < totalLength) return;
        const dataStart = newline + 1;
        const eventData = { ...(header.data || {}) };
        if (dataLength) {
          Object.assign(eventData, JSON.parse(state.buffer.subarray(dataStart, dataStart + dataLength).toString('utf8')));
        }
        const payloadStart = dataStart + dataLength;
        log.debug(`Wyoming event received: ${header.type}`);
        handleEvent({
          type: header.type,
          data: eventData,
          payload: payloadLength ? state.buffer.subarray(payloadStart, payloadStart + payloadLength) : null,
        });
        state.buffer = state.buffer.subarray(totalLength);
      }
    }

    function close() {
      if (state.closed) return;
      const recordingStopped = assistSession?.stopSwitch(switchId) === true;
      stopInput();
      stopOutput({ sendStop: !recordingStopped });
      state.closed = true;
      state.assistUnsubscribe?.();
    }

    socket.on('data', feed);
    state.assistUnsubscribe = assistSession?.subscribe((sessionState) => {
      if (sessionState.switch_id !== switchId || state.closed) return;
      if (sessionState.state === 'started') {
        writeEvent('run-pipeline', { start_stage: 'stt', end_stage: 'tts' });
        startInput();
      } else if (sessionState.state === 'stopped') {
        stopInput();
      }
    });
    return { close };
  }

  return {
    start() {
      server.listen(config.wyoming_port || 10700, config.listen_host || '0.0.0.0');
    },
    stop() {
      server.close();
    },
  };
}

module.exports = { createWyomingServer, AUDIO_FORMAT };
