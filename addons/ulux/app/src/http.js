'use strict';

const { createServer } = require('http');
const WebSocket = require('ws');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createStreamManager } = require('./ump/videoStream');
const { createVideoStreamer, defaultVideoPath } = require('./fileVideo');
const { createAudioStreamer, defaultAudioPath } = require('./audioStreamer');
const { createGeekMagicServerManager } = require('./geekmagic');
const { CODECS } = require('./audioCodec');
const {
  DEFAULT_AUDIO_PORT,
  UMP_AUDIO_AMS_NET_ID,
  UMP_AUDIO_BYTES_PER_FRAME,
  UMP_AUDIO_DELAY_BETWEEN_FRAMES,
  UMP_AUDIO_SEQUENCE_ID,
} = require('./audio');
const {
  buildTelegramForDevice,
  buildRequestMessage,
  buildPageCountRequest,
  buildPageIndexRequest,
  buildIdListRequest,
  buildPageIndexMessage,
  buildActivateMessage,
  buildVideoStateRequest,
  buildLedMessage,
  buildLedColorValue,
  sendLedMessagesPaced,
  buildTextMessage,
  buildEditValueMessage,
  buildRealValueMessage,
  buildValueMessage,
  buildAudioPlayLocalMessage,
  buildAudioPlayRemoteMessage,
  buildAudioRecordMessage,
  buildAudioStopMessage,
  buildAudioVolumeMessage,
  buildIdInitMessage,
} = require('./ump/builder');

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function normalizeHttpUrl(value) {
  if (typeof value !== 'string' || value.trim() === '') return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return url.toString();
  } catch {
    return null;
  }
}

/**
 * Create the bridge HTTP API server.
 *
 * Exposes a REST API so that the u::lux Display custom integration can
 * delegate image streaming to the bridge, keeping all UMP/UDP logic in one place.
 *
 * Endpoints:
 *   GET /api/health
 *     Response 200: { "ok": true }
 *
 *   GET /api/discovery/devices
 *     Response 200: { "devices": [...] }
 *
 *   GET /api/registry/devices
 *     Response 200: { "devices": [...] }
 *
 *   GET /api/config
 *     Response 200: runtime bridge settings, including media source URLs
 *
 *   POST /api/config/media-sources
 *     Body (JSON): { "radio_url": "https://...", "video_url": "https://..." }
 *     Response 200: { "ok": true, "media_sources": {...} }
 *
 *   GET /api/registry/devices/:switchId
 *     Response 200: { "device": {...} }
 *     Response 404: { "error": "Device not found" }
 *
 *   POST /api/registry/devices
 *     Body (JSON): { "switch_id": "XX:XX:XX:XX:XX:XX", "name": "...", "ip": "...", "port": ... }
 *     Response 201: { "device": {...} }
 *     Response 400: { "error": "..." }
 *
 *   PUT /api/registry/devices/:switchId
 *     Body (JSON): { "name": "...", "ip": "...", "port": ... }
 *     Response 200: { "device": {...} }
 *     Response 400: { "error": "..." }
 *
 *   DELETE /api/registry/devices/:switchId
 *     Response 204: (no body)
 *     Response 404: { "error": "Device not found" }
 *
 *   POST /api/display/image/:switchId
 *     Body (JSON): {
 *       "base64": "<base64-encoded PNG or other image>",
 *       "width":  <optional, pixels — defaults to stream config>,
 *       "height": <optional, pixels — defaults to stream config>
 *     }
 *     Response 200: { "ok": true }
 *     Response 404: { "error": "Unknown switch_id: <id>" }
 *     Response 500: { "error": "<message>" }
 *
 *   POST /api/display/video/:switchId
 *     Body (JSON): { "source": "<file path or URL>", "loop": true,
 *                    "audio": true, "realtime": true }
 *
 *   POST /api/switch/:switchId/audio/stream
 *     Body (JSON): { "source": "<file path or URL>" }
 *
 *   POST /api/display/reference-test/:switchId
 *     Sends one XAMControlUlux-compatible test frame. Defaults to 86x90,
 *     five lines per packet and 5 ms between packets.
 *
 * @param {object}   opts
 * @param {object}   opts.config   - Full add-on config
 * @param {Function} opts.udpSend  - udpSend(host, port, buf) from the UDP server
 * @param {object}   opts.discoveryRegistry - Device discovery/registry manager
 * @param {object}   opts.discoveryScanner - Active discovery scanner
 * @param {object}   opts.log      - Logger
 * @returns {{ start: Function, close: Function }}
 */
function createApiServer({
  config,
  udpSend,
  waitForVideoAck,
  audioTransport,
  assistSession,
  discoveryRegistry,
  discoveryScanner,
  haClient,
  mqttClient,
  persistConfig,
  log,
  streamManager,
  videoStreamer,
  audioStreamer: providedAudioStreamer,
}) {
  const apiPort = config.api_port || 8099;
  const streamCfg = config.stream || {};
  let discoveryScanState = { status: 'idle', started_at: null, completed_at: null };
  const autoProbeInFlight = new Set();
  const autoProbeLastAttempt = new Map();
  const displayStreamManager = streamManager || createStreamManager({ udpSend, waitForVideoAck, log });
  const testVideoLoops = new Map();
  const geekMagicSessions = new Map();
  const geekMagicActiveStates = new Map();
  let geekMagicSequenceId = (Date.now() >>> 0) & 0x7FFFFFFF;
  function nextGeekMagicSequenceId() {
    geekMagicSequenceId = (geekMagicSequenceId + 1) & 0x7FFFFFFF;
    return geekMagicSequenceId;
  }
  function forgetGeekMagicSession(switchId) {
    geekMagicSessions.delete(String(switchId));
  }
  function stopDisplayStreams(switchId, { preserveGeekMagicSession = false } = {}) {
    if (!preserveGeekMagicSession) forgetGeekMagicSession(switchId);
    const testLoop = testVideoLoops.get(switchId);
    if (testLoop) {
      testLoop.stop = true;
      testVideoLoops.delete(switchId);
    }
    fileVideoStreamer.stop(switchId);
    displayStreamManager.cancel?.(switchId);
  }
  function getGeekMagicActiveState(switchId) {
    return geekMagicActiveStates.get(String(switchId)) !== false;
  }
  function setGeekMagicActiveState(switchId, active) {
    geekMagicActiveStates.set(String(switchId), Boolean(active));
  }
  function sendSwitchActive(switchId, target, active) {
    const key = String(switchId);
    if (!active) stopDisplayStreams(key);
    const remotePort = target.port || config.listen_port || 34988;
    udpSend(
      target.ip,
      remotePort,
      buildTelegramForDevice(
        target.ump_device_id || 0x5d,
        target.ump_frame_version || 0x0232,
        buildActivateMessage({ activate: active, deactivate: !active }),
      ),
    );
    setGeekMagicActiveState(key, active);
    log.info(`Sent Activate (active=${active}) to ${target.ip}:${remotePort}`);
  }
  const stopStreamsForPageChange = stopDisplayStreams;

  const fileVideoStreamer = videoStreamer || createVideoStreamer({
    streamManager: displayStreamManager,
    udpSend,
    log,
    streamConfig: streamCfg,
    audioTransport,
    audioPort: config.audio_port || DEFAULT_AUDIO_PORT,
    requestVideoState: ({ switchId, deviceId, frameVersion, actorId }) => {
      const target = getSwitchTarget(switchId);
      if (!target) return;
      const targetPort = target.port || config.listen_port || 34988;
      udpSend(
        target.ip,
        targetPort,
        buildTelegramForDevice(
          deviceId,
          frameVersion,
          buildVideoStateRequest(actorId),
        ),
      );
      log.info(`Requested VideoState from ${target.ip}:${targetPort}`);
    },
    getCurrentPageIndex: (switchId) => {
      const device = discoveryRegistry?.getStore?.()?.get?.(switchId);
      return device?.current_page ?? device?.ump_page_index ?? null;
    },
    getVideoState: (switchId) => discoveryRegistry?.getStore?.()?.get?.(switchId)?.video_state || null,
  });
  const audioOnlyStreamer = providedAudioStreamer || createAudioStreamer({
    audioTransport,
    audioPort: config.audio_port || DEFAULT_AUDIO_PORT,
    udpSend,
    log,
  });
  const geekMagicServers = createGeekMagicServerManager({
    getDevices: () => discoveryRegistry?.getStore?.()?.getAll?.() || [],
    bridgeUiPort: apiPort,
    reservedPorts: [apiPort, config.wyoming_port || 10700],
    getActiveState: (device) => getGeekMagicActiveState(device.switch_id),
    setActive: (device, active) => {
      const target = getSwitchTarget(device.switch_id);
      if (!target?.ip) throw new Error(`No IP address configured for ${device.switch_id}`);
      sendSwitchActive(device.switch_id, target, active);
    },
    displayImage: async (device, image) => {
      const target = getSwitchTarget(device.switch_id);
      if (!target?.ip) throw new Error(`No IP address configured for ${device.switch_id}`);
      const switchId = String(device.switch_id);
      const pageIndex = Number.isInteger(device.current_page)
        ? device.current_page
        : Number.isInteger(device.ump_page_index)
          ? device.ump_page_index
          : null;
      const remotePort = target.port || config.listen_port || 34988;
      const deviceId = target.ump_device_id || 0x5d;
      const frameVersion = target.ump_frame_version || 0x0232;
      const previousSession = geekMagicSessions.get(switchId);
      const reuseSession = Boolean(
        previousSession &&
        previousSession.pageIndex === pageIndex &&
        previousSession.remoteHost === target.ip &&
        previousSession.remotePort === remotePort &&
        previousSession.deviceId === deviceId &&
        previousSession.frameVersion === frameVersion
      );
      const sequenceId = reuseSession
        ? previousSession.sequenceId
        : nextGeekMagicSequenceId();

      stopDisplayStreams(switchId, { preserveGeekMagicSession: true });
      try {
        const result = await displayStreamManager.streamImageToSwitch(switchId, {
          source: { buffer: image.buffer },
          remoteHost: target.ip,
          remotePort,
          deviceId,
          frameVersion,
          udpSend,
          log,
          width: streamCfg.width || 176,
          height: streamCfg.height || 184,
          actorId: streamCfg.actor_id || 1,
          linesPerPacket: streamCfg.lines_per_packet || 4,
          interPacketDelayMs: streamCfg.inter_packet_delay_ms ?? 1,
          waitForAck: false,
          sequenceId,
          skipSessionReset: reuseSession,
        });
        if (result?.cancelled) {
          forgetGeekMagicSession(switchId);
          return;
        }
        geekMagicSessions.set(switchId, {
          pageIndex,
          remoteHost: target.ip,
          remotePort,
          deviceId,
          frameVersion,
          sequenceId: result?.sequenceId ?? sequenceId,
        });
      } catch (err) {
        forgetGeekMagicSession(switchId);
        throw err;
      }
    },
    displayAnimation: (device, image) => {
      const target = getSwitchTarget(device.switch_id);
      if (!target?.ip) throw new Error(`No IP address configured for ${device.switch_id}`);
      stopDisplayStreams(device.switch_id);
      fileVideoStreamer.start(device.switch_id, {
        filePath: image.filePath,
        remoteHost: target.ip,
        remotePort: target.port || config.listen_port || 34988,
        deviceId: target.ump_device_id || 0x5d,
        frameVersion: target.ump_frame_version || 0x0232,
        loop: true,
        audio: false,
      });
    },
    log,
  });
  function startAudioOnlyStream(switchId, target, source, options = {}) {
    stopDisplayStreams(switchId);
    audioOnlyStreamer.start(switchId, {
      source,
      remoteHost: target.ip,
      remotePort: target.port || config.listen_port || 34988,
      deviceId: target.ump_device_id || 0x5d,
      frameVersion: target.ump_frame_version || 0x0232,
      ...options,
    });
  }
  const audioWebSocket = new WebSocket.Server({ noServer: true });

  audioWebSocket.on('connection', (ws, request, context) => {
    const { switchId, mode } = context;
    const target = getSwitchTarget(switchId);
    if (!target || !audioTransport) {
      ws.close(1008, 'Unknown audio device');
      return;
    }

    const receiveAudio = mode === 'receive' || mode === 'duplex';
    const sendAudio = mode === 'send' || mode === 'duplex';
    const controlTarget = {
      ip: target.ip,
      port: target.port || config.listen_port || 34988,
      deviceId: target.ump_device_id,
      frameVersion: target.ump_frame_version,
    };
    let outputStarted = false;
    if (receiveAudio && !assistSession) {
      ws.close(1011, 'UMP microphone recording could not start');
      return;
    }
    const unsubscribe = receiveAudio
      ? audioTransport.subscribe(switchId, (frame) => {
        if (ws.readyState !== WebSocket.OPEN || frame.streamId !== UMP_AUDIO_SEQUENCE_ID) return;
        ws.send(JSON.stringify({
          type: 'audio_start',
          sample_rate: frame.sampleRate,
          width: frame.width,
          channels: frame.channels,
          stream_id: frame.streamId,
          missing: Boolean(frame.missing),
        }));
        ws.send(frame.pcm, { binary: true });
      })
      : () => {};
    if (receiveAudio && !assistSession.startSwitch(switchId, { notifyListeners: false })) {
      unsubscribe();
      ws.close(1011, 'UMP microphone recording could not start');
      return;
    }
    const sender = sendAudio
      ? audioTransport.createSender({
        remoteHost: target.ip,
        remotePort: config.audio_port || DEFAULT_AUDIO_PORT,
        codec: CODECS.PCM_22K,
        includeHeader: false,
        umpHeader: {
          sequenceId: UMP_AUDIO_SEQUENCE_ID,
          amsNetId: UMP_AUDIO_AMS_NET_ID,
        },
      })
      : null;

    ws.on('message', (data, isBinary) => {
      if (!sender || !isBinary) return;
      if (!outputStarted) {
        udpSend(
          controlTarget.ip,
          controlTarget.port,
          buildTelegramForDevice(
            controlTarget.deviceId,
            controlTarget.frameVersion,
            buildAudioPlayRemoteMessage({
              volume: config.assist_speaker_volume ?? 70,
              playFlags: 0x02,
              sequenceId: UMP_AUDIO_SEQUENCE_ID,
              bytesPerFrame: UMP_AUDIO_BYTES_PER_FRAME,
              delayBetweenFrames: UMP_AUDIO_DELAY_BETWEEN_FRAMES,
            }),
          ),
        );
        sender.start();
        outputStarted = true;
      }
      sender.push(Buffer.from(data));
    });
    ws.on('close', () => {
      unsubscribe();
      sender?.stop();
      const recordingStopped = receiveAudio && assistSession?.stopSwitch(switchId) === true;
      if (outputStarted && !recordingStopped) {
        udpSend(
          controlTarget.ip,
          controlTarget.port,
          buildTelegramForDevice(
            controlTarget.deviceId,
            controlTarget.frameVersion,
            buildAudioStopMessage({ stopNormal: true }),
          ),
        );
      }
    });
    ws.send(JSON.stringify({ type: 'ready', switch_id: switchId, mode }));
    log.info(`Audio WebSocket connected for ${switchId} (${mode})`);
  });

  function isApiPath(pathname) {
    return pathname === '/api' || pathname.startsWith('/api/');
  }

  function respond(res, status, body) {
    // Handle 204 No Content and other responses with no body
    if (body === undefined) {
      res.writeHead(status);
      res.end();
      return;
    }

    const json = JSON.stringify(body);
    res.writeHead(status, {
      'Content-Type': 'application/json',
      'Content-Length': Buffer.byteLength(json),
    });
    res.end(json);
  }

  function readBody(req) {
    return new Promise((resolve, reject) => {
      const chunks = [];
      req.on('data', (chunk) => chunks.push(chunk));
      req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
      req.on('error', reject);
    });
  }

  async function readJsonBody(req) {
    const raw = await readBody(req);
    if (!raw || !raw.trim()) {
      throw new Error('Request body must not be empty');
    }
    return JSON.parse(raw);
  }

  function getSwitchTarget(switchId) {
    const store = discoveryRegistry?.getStore?.();
    const fromRegistry = store?.get?.(switchId);
    if (fromRegistry) {
      return {
        switch_id: fromRegistry.switch_id,
        ip: fromRegistry.ip,
        port: fromRegistry.port,
        ump_device_id: fromRegistry.ump_device_id || 0x5d,
        ump_frame_version: fromRegistry.ump_frame_version || 0x0232,
      };
    }

    const fromConfig = (config.switches || []).find(
      (s) => String(s.switch_id || '').toLowerCase() === switchId.toLowerCase()
    );

    if (!fromConfig) {
      return null;
    }

    return {
      switch_id: fromConfig.switch_id,
      ip: fromConfig.ip,
      port: fromConfig.port,
    };
  }

  function autoProbeDevice(device) {
    if (!device?.switch_id || !device.ip || device.ump_device_id != null) return;
    if (autoProbeInFlight.has(device.switch_id)) return;
    const lastAttempt = autoProbeLastAttempt.get(device.switch_id) || 0;
    if (Date.now() - lastAttempt < 30000) return;
    autoProbeInFlight.add(device.switch_id);
    autoProbeLastAttempt.set(device.switch_id, Date.now());
    const deviceIds = [1, 92, 93];
    const requestedAt = new Date().toISOString();
    discoveryRegistry.updateDiagnosticsBySwitchId(device.switch_id, {
      ump_probe_status: 'pending',
      ump_probe_requested_at: requestedAt,
      ump_probe_error: null,
    });
    deviceIds.forEach((deviceId, index) => {
      const telegram = buildTelegramForDevice(
        deviceId,
        device.ump_frame_version || 0x0232,
        buildRequestMessage(0x01),
        buildPageCountRequest(),
        buildPageIndexRequest(),
        buildIdListRequest(),
      );
      setTimeout(() => udpSend(device.ip, device.port || config.listen_port || 34988, telegram), index * 100);
    });
    setTimeout(() => {
      autoProbeInFlight.delete(device.switch_id);
      const current = discoveryRegistry.getStore().get(device.switch_id);
      if (current?.ump_probe_requested_at === requestedAt && current.ump_probe_status === 'pending') {
        discoveryRegistry.updateDiagnosticsBySwitchId(device.switch_id, {
          ump_probe_status: 'timeout',
          ump_probe_error: 'Automatic UMP probe timed out',
        });
      }
    }, 3000);
    log.info(`Automatic UMP probe started for ${device.switch_id} (${device.ip})`);
  }

  async function handleRequest(req, res) {
    const { method } = req;
    const parsedUrl = new URL(req.url || '/', 'http://127.0.0.1');
    const pathname = parsedUrl.pathname;

    // --- GET / (serve registry UI) ---
    if (method === 'GET' && pathname === '/') {
      const uiPath = path.join(__dirname, 'ui', 'registry.html');
      try {
        const html = fs.readFileSync(uiPath, 'utf8');
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Content-Length': Buffer.byteLength(html),
        });
        res.end(html);
        return;
      } catch (err) {
        log.error(`Failed to load UI: ${err.message}`);
        return respond(res, 500, { error: 'UI not available' });
      }
    }

    // --- GET /api/health ---
    if (method === 'GET' && pathname === '/api/health') {
      return respond(res, 200, {
        ok: true,
        mode: {
          ha_events: Boolean(config.mode?.ha_events),
          mqtt: Boolean(config.mode?.mqtt),
          mqtt_discovery: Boolean(config.mode?.mqtt_discovery),
        },
        ha: haClient?.getStatus?.() || { connected: false },
      });
    }

    // --- GET /api/mqtt/status ---
    if (method === 'GET' && pathname === '/api/mqtt/status') {
      return respond(res, 200, {
        enabled: Boolean(config.mode?.mqtt),
        ...(mqttClient?.getStatus?.() || { connected: false, broker: null, base_topic: config.mqtt?.base_topic || 'ulux' }),
      });
    }

    // --- POST /api/mqtt/publish ---
    if (method === 'POST' && pathname === '/api/mqtt/publish') {
      if (!config.mode?.mqtt || !mqttClient?.publishTest) {
        return respond(res, 409, { error: 'MQTT is not enabled or connected' });
      }
      const body = await readJsonBody(req).catch(() => null);
      const topic = String(body?.topic || '').trim();
      if (!topic || topic.includes('#') || topic.includes('+')) {
        return respond(res, 400, { error: 'A concrete MQTT topic is required' });
      }
      const payload = typeof body.payload === 'string'
        ? body.payload
        : JSON.stringify(body.payload ?? {});
      try {
        const result = await mqttClient.publishTest(topic, payload, Boolean(body.retain));
        return respond(res, 200, { ok: true, ...result });
      } catch (err) {
        return respond(res, 503, { error: err.message });
      }
    }

    // --- GET /api/config ---
    if (method === 'GET' && pathname === '/api/config') {
      return respond(res, 200, {
        mode: {
          ha_events: Boolean(config.mode?.ha_events),
          mqtt: Boolean(config.mode?.mqtt),
          mqtt_discovery: Boolean(config.mode?.mqtt_discovery),
        },
        mqtt: {
          host: config.mqtt?.host || '',
          port: Number(config.mqtt?.port || 1883),
          username: config.mqtt?.username || '',
          password_configured: Boolean(config.mqtt?.password),
          base_topic: config.mqtt?.base_topic || 'ulux',
        },
        media_sources: {
          radio_url: config.media_sources?.radio_url || '',
          video_url: config.media_sources?.video_url || '',
        },
        ha: {
          connected: Boolean(haClient?.getStatus?.().connected),
          ws_url: config.ha?.ws_url || '',
        },
        api_port: apiPort,
        bridge_addresses: getBridgeAddresses(),
      });
    }

    // --- POST /api/config/media-sources ---
    if (method === 'POST' && pathname === '/api/config/media-sources') {
      const body = await readJsonBody(req).catch(() => null);
      const radioUrl = normalizeHttpUrl(body?.radio_url);
      const videoUrl = normalizeHttpUrl(body?.video_url);
      if (!radioUrl || !videoUrl) {
        return respond(res, 400, { error: 'Radio and video sources must be valid HTTP or HTTPS URLs' });
      }

      config.media_sources = { radio_url: radioUrl, video_url: videoUrl };
      try {
        await persistConfig?.();
      } catch (err) {
        log.error(`Failed to persist media source settings: ${err.message}`);
        return respond(res, 500, {
          error: `Media source settings applied but could not be persisted: ${err.message}`,
        });
      }
      return respond(res, 200, { ok: true, media_sources: config.media_sources });
    }

    // --- POST /api/config ---
    if (method === 'POST' && pathname === '/api/config') {
      const body = await readJsonBody(req).catch(() => null);
      const mode = body?.mode || {};
      const mqtt = body?.mqtt || {};
      const host = String(mqtt.host || '').trim();
      const port = Number(mqtt.port || 1883);
      const baseTopic = String(mqtt.base_topic || 'ulux').trim().replace(/^\/+|\/+$/g, '');
      if (!host || !Number.isInteger(port) || port < 1 || port > 65535 || !baseTopic) {
        return respond(res, 400, { error: 'MQTT host, valid port, and base topic are required' });
      }
      config.mode.ha_events = Boolean(mode.ha_events);
      config.mode.mqtt = Boolean(mode.mqtt);
      config.mode.mqtt_discovery = Boolean(mode.mqtt_discovery);
      config.mqtt.host = host;
      config.mqtt.port = port;
      config.mqtt.base_topic = baseTopic;
      config.mqtt.username = String(mqtt.username || '');
      if (mqtt.password) config.mqtt.password = String(mqtt.password);
      if (mqttClient?.reconfigure) {
        mqttClient.reconfigure({ ...config.mqtt, enabled: config.mode.mqtt });
      }
      try {
        await persistConfig?.();
      } catch (err) {
        log.error(`Failed to persist runtime configuration: ${err.message}`);
        return respond(res, 500, {
          error: `Runtime configuration applied but could not be persisted: ${err.message}`,
        });
      }
      return respond(res, 200, {
        ok: true,
        persisted: true,
        restart_required: !haClient && config.mode.ha_events,
        message: 'Configuration applied and persisted. A bridge restart may be required for HA mode changes.',
      });
    }

    const streamStatusMatch = pathname.match(/^\/api\/display\/stream\/([^/]+)$/);
    if (method === 'GET' && streamStatusMatch) {
      const switchId = decodeURIComponent(streamStatusMatch[1]);
      return respond(res, 200, { switch_id: switchId, stream: displayStreamManager.status(switchId) });
    }

    const streamStopMatch = pathname.match(/^\/api\/display\/stream\/([^/]+)\/stop$/);
    if (method === 'POST' && streamStopMatch) {
      const switchId = decodeURIComponent(streamStopMatch[1]);
      const sw = getSwitchTarget(switchId);
      if (!sw) return respond(res, 404, { error: `Unknown switch_id: ${switchId}` });
      const testLoop = testVideoLoops.get(switchId);
      if (testLoop) {
        testLoop.stop = true;
        testVideoLoops.delete(switchId);
      }
      fileVideoStreamer.stop(switchId);
      displayStreamManager.stop(
        switchId,
        sw.ip,
        sw.port || config.listen_port || 34988,
      );
      return respond(res, 200, { ok: true, switch_id: switchId });
    }

    const videoMatch = pathname.match(/^\/api\/display\/(?:video|file-video)\/([^/]+)$/);
    if (method === 'POST' && videoMatch) {
      const switchId = decodeURIComponent(videoMatch[1]);
      const sw = getSwitchTarget(switchId);
      if (!sw) return respond(res, 404, { error: `Unknown switch_id: ${switchId}` });
      const body = await readJsonBody(req);
      const oldLoop = testVideoLoops.get(switchId);
      if (oldLoop) oldLoop.stop = true;
      testVideoLoops.delete(switchId);
      audioOnlyStreamer.stop(switchId);
      const pageIndex = Number.isInteger(Number(body.page_index)) ? Number(body.page_index) : null;
      if (pageIndex !== null) {
        stopDisplayStreams(switchId);
        udpSend(sw.ip, sw.port || config.listen_port || 34988, buildTelegramForDevice(
          sw.ump_device_id || 0x5d,
          sw.ump_frame_version || 0x0232,
          buildPageIndexMessage(pageIndex),
        ));
      }
      const source = body.source || body.url || body.path || defaultVideoPath();
      fileVideoStreamer.start(switchId, {
        source,
        loop: body.loop !== false,
        realtime: body.realtime === true,
        remoteHost: sw.ip,
        remotePort: sw.port || config.listen_port || 34988,
        deviceId: sw.ump_device_id || 0x5d,
        frameVersion: sw.ump_frame_version || 0x0232,
        actorId: body.actor_id ?? streamCfg.actor_id ?? 1,
        pageIndex,
        audio: body.audio !== false,
      });
      return respond(res, 202, { ok: true, switch_id: switchId, page_index: pageIndex });
    }

    const testVideoMatch = pathname.match(/^\/api\/display\/test-video\/([^/]+)$/);
    if (method === 'POST' && testVideoMatch) {
      const switchId = decodeURIComponent(testVideoMatch[1]);
      const sw = getSwitchTarget(switchId);
      if (!sw) return respond(res, 404, { error: `Unknown switch_id: ${switchId}` });
      const body = await readJsonBody(req);
      const oldLoop = testVideoLoops.get(switchId);
      if (oldLoop) oldLoop.stop = true;
      audioOnlyStreamer.stop(switchId);
      fileVideoStreamer.stop(switchId);
      const frameRate = Math.min(10, Math.max(0.1, Number(body.fps) || 1));
      const loop = { stop: false, frame: 0 };
      testVideoLoops.set(switchId, loop);
      const remotePort = sw.port || config.listen_port || 34988;
      const pageIndex = Number.isInteger(Number(body.page_index)) ? Number(body.page_index) : null;
      if (pageIndex !== null) {
        displayStreamManager.cancel?.(switchId);
        udpSend(sw.ip, remotePort, buildTelegramForDevice(
          sw.ump_device_id || 0x5d,
          sw.ump_frame_version || 0x0232,
          buildPageIndexMessage(pageIndex),
        ));
      }
      const run = async () => {
        while (!loop.stop) {
          await displayStreamManager.streamImageToSwitch(switchId, {
            source: { testPattern: { frame: loop.frame++ } },
            remoteHost: sw.ip,
            remotePort,
            deviceId: sw.ump_device_id || 0x5d,
            frameVersion: sw.ump_frame_version || 0x0232,
            udpSend,
            log,
            width: body.width || streamCfg.width || 176,
            height: body.height || streamCfg.height || 184,
            actorId: body.actor_id ?? streamCfg.actor_id ?? 1,
            linesPerPacket: streamCfg.lines_per_packet || 4,
            interPacketDelayMs: streamCfg.inter_packet_delay_ms ?? 3,
            videoAckTimeoutMs: streamCfg.video_ack_timeout_ms ?? 150,
            waitForAck: false,
          });
          await sleep(1000 / frameRate);
        }
      };
      run().catch((err) => log.error(`Test video failed for ${switchId}: ${err.message}`));
      return respond(res, 202, { ok: true, switch_id: switchId, fps: frameRate, page_index: pageIndex });
    }

    const referenceTestMatch = pathname.match(/^\/api\/display\/reference-test\/([^/]+)$/);
    if (method === 'POST' && referenceTestMatch) {
      const switchId = decodeURIComponent(referenceTestMatch[1]);
      const sw = getSwitchTarget(switchId);
      if (!sw) return respond(res, 404, { error: `Unknown switch_id: ${switchId}` });

      const body = await readJsonBody(req);
      const remotePort = sw.port || config.listen_port || 34988;
      const deviceId = sw.ump_device_id || 0x5d;
      const frameVersion = sw.ump_frame_version || 0x0232;
      const width = Number.isInteger(Number(body.width)) ? Number(body.width) : 86;
      const height = Number.isInteger(Number(body.height)) ? Number(body.height) : 90;
      const linesPerPacket = Number.isInteger(Number(body.lines_per_packet))
        ? Number(body.lines_per_packet)
        : 5;
      const interPacketDelayMs = Number.isInteger(Number(body.inter_packet_delay_ms))
        ? Number(body.inter_packet_delay_ms)
        : 5;
      const actorId = Number.isInteger(Number(body.actor_id))
        ? Number(body.actor_id)
        : streamCfg.actor_id || 1;

      if (width <= 0 || height <= 0 || linesPerPacket <= 0 || interPacketDelayMs < 0) {
        return respond(res, 400, {
          error: 'width, height and lines_per_packet must be positive; inter_packet_delay_ms cannot be negative',
        });
      }

      const oldLoop = testVideoLoops.get(switchId);
      if (oldLoop) oldLoop.stop = true;
      fileVideoStreamer.stop(switchId);
      displayStreamManager.stop(switchId, sw.ip, remotePort);

      udpSend(
        sw.ip,
        remotePort,
        buildTelegramForDevice(
          deviceId,
          frameVersion,
          buildActivateMessage({ activate: true, deactivate: false }),
        ),
      );
      await sleep(500);

      try {
        const result = await displayStreamManager.streamImageToSwitch(switchId, {
          source: { testPattern: { frame: Number(body.frame) || 0 } },
          remoteHost: sw.ip,
          remotePort,
          deviceId,
          frameVersion,
          actorId,
          udpSend,
          log,
          width,
          height,
          linesPerPacket,
          interPacketDelayMs,
          videoAckTimeoutMs: streamCfg.video_ack_timeout_ms ?? 150,
          waitForAck: body.wait_for_ack === true,
        });
        return respond(res, 200, {
          ok: true,
          switch_id: switchId,
          reference: { width, height, lines_per_packet: linesPerPacket, inter_packet_delay_ms: interPacketDelayMs, actor_id: actorId },
          result,
        });
      } catch (err) {
        log.error(`Reference video test failed for ${switchId}: ${err.message}`);
        return respond(res, 500, { error: err.message });
      }
    }

    // --- GET /api/discovery/devices ---
    if (method === 'GET' && pathname === '/api/discovery/devices') {
      const devices = discoveryRegistry ? discoveryRegistry.list() : [];
      return respond(res, 200, { devices });
    }

    // --- POST /api/discovery/scan ---
    if (method === 'POST' && pathname === '/api/discovery/scan') {
      if (discoveryScanState.status === 'running') {
        return respond(res, 202, { ok: true, scan: discoveryScanState });
      }
      discoveryScanState = { status: 'running', started_at: new Date().toISOString(), completed_at: null };
      discoveryScanner?.scanAndWait?.(12000)
        .then(() => {
          discoveryScanState = { ...discoveryScanState, status: 'complete', completed_at: new Date().toISOString() };
        })
        .catch((err) => {
          discoveryScanState = { ...discoveryScanState, status: 'error', error: err.message, completed_at: new Date().toISOString() };
          log.warning(`Discovery scan failed: ${err.message}`);
        });
      return respond(res, 202, { ok: true, scan: discoveryScanState });
    }

    if (method === 'GET' && pathname === '/api/discovery/scan') {
      return respond(res, 200, { scan: discoveryScanState });
    }

    if (method === 'GET' && pathname === '/api/registry/pending-deletions') {
      return respond(res, 200, { devices: discoveryRegistry.listPendingDeletions() });
    }

    const pendingDeletionMatch = pathname.match(/^\/api\/registry\/pending-deletions\/([^/]+)$/);
    if (method === 'DELETE' && pendingDeletionMatch) {
      discoveryRegistry.clearPendingDeletion(decodeURIComponent(pendingDeletionMatch[1]));
      return respond(res, 204);
    }

    const umpProbeMatch = pathname.match(/^\/api\/diagnostics\/ump\/([^/]+)$/);
    if (method === 'POST' && umpProbeMatch) {
      const switchId = decodeURIComponent(umpProbeMatch[1]);
      const target = getSwitchTarget(switchId);
      if (!target) return respond(res, 404, { error: `Device not found: ${switchId}` });
      const registryRecord = discoveryRegistry?.getStore?.()?.get?.(switchId);
      const deviceIds = registryRecord?.ump_device_id == null
        ? [1, 92, 93]
        : [target.ump_device_id];
      const probes = deviceIds.map((deviceId) => buildTelegramForDevice(
        deviceId,
        target.ump_frame_version,
        buildRequestMessage(0x01),
        buildPageCountRequest(),
        buildPageIndexRequest(),
        buildIdListRequest(),
      ));
      const probe = probes[0];
      const requestedAt = new Date().toISOString();
      discoveryRegistry.updateDiagnosticsBySwitchId(switchId, {
        ump_probe_status: 'pending',
        ump_probe_requested_at: requestedAt,
        ump_probe_error: null,
        ump_tx_hex: probe.toString('hex'),
        ump_rx_hex: null,
      });
      probes.forEach((candidate, index) => {
        setTimeout(() => udpSend(target.ip, config.listen_port || 34988, candidate), index * 100);
      });
      setTimeout(() => {
        const current = discoveryRegistry.getStore().get(switchId);
        if (current?.ump_probe_requested_at === requestedAt && current.ump_probe_status === 'pending') {
          discoveryRegistry.updateDiagnosticsBySwitchId(switchId, {
            ump_probe_status: 'timeout',
            ump_probe_error: 'No UMP response received within 3 seconds',
          });
        }
      }, 3000);
      log.info(
        `Sent UMP initialization probes (device IDs ${deviceIds.join(', ')}) ` +
        `to ${target.ip}:${config.listen_port || 34988}`,
      );
      return respond(res, 202, { ok: true, message: 'UMP probe sent' });
    }

    // --- POST /api/switch/:switchId/page ---
    const pageMatch = pathname.match(/^\/api\/switch\/([^/]+)\/page$/);
    if (method === 'POST' && pageMatch) {
      const switchId = decodeURIComponent(pageMatch[1]);
      const target = getSwitchTarget(switchId);
      if (!target) return respond(res, 404, { error: `Device not found: ${switchId}` });
      const body = await readJsonBody(req).catch(() => ({}));
      const pageIndex = Math.max(0, Number(
        body.page_index ?? body.page ?? body.page_number ?? 0
      ));
      const pageNumber = pageIndex;
      stopStreamsForPageChange(switchId);
      const telegram = buildTelegramForDevice(
        target.ump_device_id,
        target.ump_frame_version,
        buildPageIndexMessage(pageIndex)
      );
      udpSend(target.ip, target.port || 34988, telegram);
      log.info(`API: Sent PageIndex (${pageIndex}) to ${target.ip}:${target.port || 34988}`);
      return respond(res, 200, { ok: true, switch_id: switchId, page: pageNumber, page_index: pageIndex });
    }

    // --- POST /api/switch/:switchId/activate ---
    const activateMatch = pathname.match(/^\/api\/switch\/([^/]+)\/activate$/);
    if (method === 'POST' && activateMatch) {
      const switchId = decodeURIComponent(activateMatch[1]);
      const target = getSwitchTarget(switchId);
      if (!target) return respond(res, 404, { error: `Device not found: ${switchId}` });
      const body = await readJsonBody(req).catch(() => ({}));
      const active = body.active !== false && body.activate !== false;
      sendSwitchActive(switchId, target, active);
      return respond(res, 200, { ok: true, switch_id: switchId, active });
    }

    // --- POST /api/switch/:switchId/led ---
    const ledMatch = pathname.match(/^\/api\/switch\/([^/]+)\/led$/);
    if (method === 'POST' && ledMatch) {
      const switchId = decodeURIComponent(ledMatch[1]);
      const target = getSwitchTarget(switchId);
      if (!target) return respond(res, 404, { error: `Device not found: ${switchId}` });
      const body = await readJsonBody(req).catch(() => ({}));
      const actorId = Number(body.actor_id ?? 1);
      const leds = Array.isArray(body.leds) ? body.leds : [];
      await sendLedMessagesPaced({
        ip: target.ip,
        port: target.port || 34988,
        deviceId: target.ump_device_id,
        frameVersion: target.ump_frame_version,
        actorId,
        leds,
        udpSend,
      });
      log.info(`API: Sent ${leds.length} paced LED commands to ${target.ip}:${target.port || 34988} (actor=${actorId})`);
      return respond(res, 200, { ok: true, switch_id: switchId, actor_id: actorId, count: leds.length });
    }

    // --- POST /api/switch/:switchId/text ---
    const textMatch = pathname.match(/^\/api\/switch\/([^/]+)\/text$/);
    if (method === 'POST' && textMatch) {
      const switchId = decodeURIComponent(textMatch[1]);
      const target = getSwitchTarget(switchId);
      if (!target) return respond(res, 404, { error: `Device not found: ${switchId}` });
      const body = await readJsonBody(req).catch(() => ({}));
      const actorId = Number(body.actor_id ?? 1);
      const textId = Number(body.text_id ?? 0);
      const text = String(body.text ?? '');
      const color = body.color || { r: 255, g: 255, b: 255 };
      const telegram = buildTelegramForDevice(
        target.ump_device_id,
        target.ump_frame_version,
        buildTextMessage(actorId, textId, text, {
          color,
          visible: body.visible !== false,
          remove: Boolean(body.remove),
        })
      );
      udpSend(target.ip, target.port || 34988, telegram);
      log.info(`API: Sent Text command to ${target.ip}:${target.port || 34988} (actor=${actorId}, textId=${textId})`);
      return respond(res, 200, { ok: true, switch_id: switchId, actor_id: actorId, text_id: textId });
    }

    // --- POST /api/switch/:switchId/value ---
    const valueMatch = pathname.match(/^\/api\/switch\/([^/]+)\/value$/);
    if (method === 'POST' && valueMatch) {
      const switchId = decodeURIComponent(valueMatch[1]);
      const target = getSwitchTarget(switchId);
      if (!target) return respond(res, 404, { error: `Device not found: ${switchId}` });
      const body = await readJsonBody(req).catch(() => ({}));
      const actorId = Number(body.actor_id ?? 1);
      let telegram;
      if (body.edit_value !== undefined && body.real_values !== undefined) {
        telegram = buildTelegramForDevice(
          target.ump_device_id,
          target.ump_frame_version,
          buildValueMessage(actorId, Number(body.edit_value), body.real_values)
        );
      } else if (body.edit_value !== undefined) {
        telegram = buildTelegramForDevice(
          target.ump_device_id,
          target.ump_frame_version,
          buildEditValueMessage(actorId, Number(body.edit_value))
        );
      } else if (body.real_values !== undefined) {
        telegram = buildTelegramForDevice(
          target.ump_device_id,
          target.ump_frame_version,
          buildRealValueMessage(actorId, body.real_values)
        );
      } else if (typeof body.value === 'number') {
        telegram = buildTelegramForDevice(
          target.ump_device_id,
          target.ump_frame_version,
          buildEditValueMessage(actorId, body.value)
        );
      }
      if (telegram) {
        udpSend(target.ip, target.port || 34988, telegram);
        log.info(`API: Sent Value command to ${target.ip}:${target.port || 34988} (actor=${actorId})`);
        return respond(res, 200, { ok: true, switch_id: switchId, actor_id: actorId });
      }
      return respond(res, 400, { error: 'Missing edit_value, real_values, or value' });
    }

    // --- POST /api/switch/:switchId/audio/test-mp3 ---
    const audioTestMp3Match = pathname.match(/^\/api\/switch\/([^/]+)\/audio\/test-mp3$/);
    if (method === 'POST' && audioTestMp3Match) {
      const switchId = decodeURIComponent(audioTestMp3Match[1]);
      const target = getSwitchTarget(switchId);
      if (!target) return respond(res, 404, { error: `Device not found: ${switchId}` });
      if (!audioTransport) return respond(res, 503, { error: 'Audio transport is unavailable' });
      startAudioOnlyStream(switchId, target, defaultAudioPath());
      return respond(res, 202, { ok: true, switch_id: switchId });
    }

    // --- POST /api/switch/:switchId/audio/stream ---
    const audioStreamMatch = pathname.match(/^\/api\/switch\/([^/]+)\/audio\/stream$/);
    if (method === 'POST' && audioStreamMatch) {
      const switchId = decodeURIComponent(audioStreamMatch[1]);
      const target = getSwitchTarget(switchId);
      if (!target) return respond(res, 404, { error: `Device not found: ${switchId}` });
      if (!audioTransport) return respond(res, 503, { error: 'Audio transport is unavailable' });
      const body = await readJsonBody(req);
      const source = body.source || body.url || body.path;
      if (typeof source !== 'string' || source.trim() === '') {
        return respond(res, 400, { error: 'Missing audio source URL or file path' });
      }

      startAudioOnlyStream(switchId, target, source, {
        volume: body.volume,
        realtime: body.realtime === true,
      });
      return respond(res, 202, { ok: true, switch_id: switchId });
    }

    // --- POST /api/switch/:switchId/audio/play ---
    const audioPlayMatch = pathname.match(/^\/api\/switch\/([^/]+)\/audio\/play$/);
    if (method === 'POST' && audioPlayMatch) {
      const switchId = decodeURIComponent(audioPlayMatch[1]);
      const target = getSwitchTarget(switchId);
      if (!target) return respond(res, 404, { error: `Device not found: ${switchId}` });
      audioOnlyStreamer.stop(switchId);
      const body = await readJsonBody(req).catch(() => ({}));
      const telegram = buildTelegramForDevice(
        target.ump_device_id,
        target.ump_frame_version,
        buildAudioPlayLocalMessage({
          soundIndex: Number(body.sound_index ?? 1),
          volume: Number(body.volume ?? 100),
          repeats: Number(body.repeats ?? 0),
          delayBeforeRepeat: Number(body.delay_before_repeat ?? 0),
          equalizer: Number(body.equalizer ?? 0),
          alarm: Boolean(body.alarm),
          incrementVolume: Boolean(body.increment_volume),
          dontChangeVolume: Boolean(body.dont_change_volume),
          noAudioPage: Boolean(body.no_audio_page),
          incVolumeTime: Number(body.inc_volume_time ?? 0),
        })
      );
      udpSend(target.ip, target.port || 34988, telegram);
      log.info(`API: Sent AudioPlayLocal to ${target.ip}:${target.port || 34988}`);
      return respond(res, 200, { ok: true, switch_id: switchId });
    }

    // --- POST /api/switch/:switchId/audio/stop ---
    const audioStopMatch = pathname.match(/^\/api\/switch\/([^/]+)\/audio\/stop$/);
    if (method === 'POST' && audioStopMatch) {
      const switchId = decodeURIComponent(audioStopMatch[1]);
      const target = getSwitchTarget(switchId);
      if (!target) return respond(res, 404, { error: `Device not found: ${switchId}` });
      const body = await readJsonBody(req).catch(() => ({}));
      const remoteStopped = audioOnlyStreamer.stop(switchId);
      const telegram = buildTelegramForDevice(
        target.ump_device_id,
        target.ump_frame_version,
        buildAudioStopMessage({
          stopNormal: body.stop_normal !== false,
          stopAlarm: Boolean(body.stop_alarm),
        })
      );
      if (!remoteStopped || body.stop_alarm || body.stop_normal === false) {
        udpSend(target.ip, target.port || 34988, telegram);
      }
      log.info(`API: Sent AudioStop to ${target.ip}:${target.port || 34988}`);
      return respond(res, 200, { ok: true, switch_id: switchId });
    }

    // --- POST /api/switch/:switchId/audio/volume ---
    const audioVolumeMatch = pathname.match(/^\/api\/switch\/([^/]+)\/audio\/volume$/);
    if (method === 'POST' && audioVolumeMatch) {
      const switchId = decodeURIComponent(audioVolumeMatch[1]);
      const target = getSwitchTarget(switchId);
      if (!target) return respond(res, 404, { error: `Device not found: ${switchId}` });
      const body = await readJsonBody(req).catch(() => ({}));
      const volume = Number(body.volume ?? 50);
      const telegram = buildTelegramForDevice(
        target.ump_device_id,
        target.ump_frame_version,
        buildAudioVolumeMessage(volume)
      );
      udpSend(target.ip, target.port || 34988, telegram);
      log.info(`API: Sent AudioVolume (${volume}%) to ${target.ip}:${target.port || 34988}`);
      return respond(res, 200, { ok: true, switch_id: switchId, volume });
    }

    // --- POST /api/switch/:switchId/audio/config ---
    const audioConfigMatch = pathname.match(/^\/api\/switch\/([^/]+)\/audio\/config$/);
    if (method === 'POST' && audioConfigMatch) {
      const switchId = decodeURIComponent(audioConfigMatch[1]);
      const target = getSwitchTarget(switchId);
      if (!target) return respond(res, 404, { error: `Device not found: ${switchId}` });
      let body;
      try {
        body = await readJsonBody(req);
      } catch (err) {
        return respond(res, 400, { error: `Invalid JSON body: ${err.message}` });
      }
      if (body.mic_on !== undefined && typeof body.mic_on !== 'boolean') {
        return respond(res, 400, { error: 'mic_on must be a boolean' });
      }
      if (body.speaker_on !== undefined && typeof body.speaker_on !== 'boolean') {
        return respond(res, 400, { error: 'speaker_on must be a boolean' });
      }
      if (
        body.mic_high_sensitivity !== undefined &&
        typeof body.mic_high_sensitivity !== 'boolean'
      ) {
        return respond(res, 400, { error: 'mic_high_sensitivity must be a boolean' });
      }

      const micOn = body.mic_on === true;
      const targetIp = String(body.target_ip || config.audio_target_ip || '').trim();
      const audioPort = config.audio_port || DEFAULT_AUDIO_PORT;
      const targetPort = Number(body.target_port ?? audioPort);
      if (!Number.isInteger(targetPort) || targetPort < 1 || targetPort > 65535) {
        return respond(res, 400, { error: 'target_port must be a valid UDP port' });
      }
      if (targetPort !== audioPort) {
        return respond(res, 400, {
          error: `AudioRecord uses the add-on audio_port (${audioPort}); configure that option instead of target_port`,
        });
      }
      if (micOn && !targetIp) {
        return respond(res, 400, { error: 'Missing target_ip for microphone recording' });
      }

      const legacyMicGain = body.mic_gain === undefined ? null : Number(body.mic_gain);
      if (
        legacyMicGain !== null &&
        (!Number.isInteger(legacyMicGain) || legacyMicGain < 0 || legacyMicGain > 100)
      ) {
        return respond(res, 400, { error: 'mic_gain must be an integer from 0 to 100' });
      }
      const highSensitivity = body.mic_high_sensitivity ??
        (legacyMicGain === null
          ? config.assist_mic_high_sensitivity === true
          : legacyMicGain > 0);
      const speakerOn = body.speaker_on !== false;
      const requestedVolume = Number(body.speaker_volume ?? 100);
      if (!Number.isInteger(requestedVolume) || requestedVolume < 0 || requestedVolume > 100) {
        return respond(res, 400, { error: 'speaker_volume must be an integer from 0 to 100' });
      }

      const messages = [];
      try {
        if (micOn) {
          const securityId = config.assist_mic_security_id;
          if (
            !Number.isInteger(securityId) ||
            securityId < 0 ||
            securityId > 0xFFFFFFFF
          ) {
            return respond(res, 400, {
              error: 'assist_mic_security_id must be configured before starting microphone recording',
            });
          }
          messages.push(buildAudioRecordMessage({
            microphoneSecurityId: securityId,
            targetIp,
            sequenceId: 1,
            highSensitivity,
          }));
        } else {
          messages.push(buildAudioStopMessage({ stopNormal: true }));
        }
        messages.push(buildAudioVolumeMessage(speakerOn ? requestedVolume : 0));
      } catch (err) {
        return respond(res, 400, { error: err.message });
      }

      const controlPort = target.port || config.listen_port || 34988;
      const telegram = buildTelegramForDevice(target.ump_device_id, target.ump_frame_version, ...messages);
      udpSend(
        target.ip,
        controlPort,
        telegram,
      );
      log.info(`API: Sent UMP audio configuration to ${target.ip}:${controlPort}`);
      log?.debug?.(
        `UMP audio config details for ${switchId}: micOn=${micOn}, targetIp=${micOn ? targetIp : 'none'}, ` +
        `audioPort=${audioPort}, highSensitivity=${highSensitivity}, txHex=${telegram.toString('hex')}`,
      );
      return respond(res, 200, {
        ok: true,
        switch_id: switchId,
        control_port: controlPort,
        target_ip: micOn ? targetIp : null,
        target_port: audioPort,
        mic_on: micOn,
        mic_high_sensitivity: highSensitivity,
        speaker_on: speakerOn,
        speaker_volume: speakerOn ? requestedVolume : 0,
      });
    }

    // --- POST /api/switch/:switchId/ump/raw ---
    const rawMatch = pathname.match(/^\/api\/switch\/([^/]+)\/ump\/raw$/);
    if (method === 'POST' && rawMatch) {
      const switchId = decodeURIComponent(rawMatch[1]);
      const target = getSwitchTarget(switchId);
      if (!target) return respond(res, 404, { error: `Device not found: ${switchId}` });
      const body = await readJsonBody(req).catch(() => ({}));
      const hex = typeof body === 'string' ? body : (body.hex || '');
      const buf = Buffer.from(hex.replace(/[^0-9a-fA-F]/g, ''), 'hex');
      if (!buf.length) return respond(res, 400, { error: 'Invalid or empty hex payload' });
      udpSend(target.ip, target.port || 34988, buf);
      log.info(`API: Sent raw UMP telegram (${buf.length} bytes) to ${target.ip}:${target.port || 34988}`);
      return respond(res, 200, { ok: true, switch_id: switchId, bytes_sent: buf.length });
    }

    // --- GET /api/registry/devices ---
    if (method === 'GET' && pathname === '/api/registry/devices') {
      const registryStore = discoveryRegistry?.getStore?.();
      if (!registryStore) {
        return respond(res, 500, { error: 'Registry not available' });
      }
      const devices = registryStore.getAll();
      return respond(res, 200, { devices });
    }

    // --- GET /api/registry/devices/:switchId ---
    const registryGetMatch = pathname.match(/^\/api\/registry\/devices\/([^/]+)$/);
    if (method === 'GET' && registryGetMatch) {
      const switchId = decodeURIComponent(registryGetMatch[1]);
      const registryStore = discoveryRegistry?.getStore?.();
      if (!registryStore) {
        return respond(res, 500, { error: 'Registry not available' });
      }
      const device = registryStore.get(switchId);
      if (!device) {
        return respond(res, 404, { error: `Device not found: ${switchId}` });
      }
      return respond(res, 200, { device });
    }

    // --- POST /api/registry/devices ---
    if (method === 'POST' && pathname === '/api/registry/devices') {
      const registryStore = discoveryRegistry?.getStore?.();
      if (!registryStore) {
        return respond(res, 500, { error: 'Registry not available' });
      }

      let payload;
      try {
        payload = await readJsonBody(req);
      } catch (err) {
        return respond(res, 400, { error: `Invalid JSON body: ${err.message}` });
      }

      try {
        const device = discoveryRegistry.registerDevice(payload);
        registryStore.save();
        geekMagicServers.sync();
        autoProbeDevice(device);
        if (config.mode.mqtt && config.mode.mqtt_discovery && device.mqtt_discovery) {
          mqttClient?.publishDiscovery(device);
        }
        log.info(`HTTP API: registered device "${device.switch_id}" (${device.ip})`);
        return respond(res, 201, { device });
      } catch (err) {
        return respond(res, 400, { error: err.message });
      }
    }

    if (method === 'POST' && pathname === '/api/registry/import') {
      const registryStore = discoveryRegistry?.getStore?.();
      if (!registryStore) return respond(res, 500, { error: 'Registry not available' });
      let payload;
      try {
        payload = await readJsonBody(req);
      } catch (err) {
        return respond(res, 400, { error: `Invalid JSON body: ${err.message}` });
      }
      if (!Array.isArray(payload.devices)) {
        return respond(res, 400, { error: 'devices array is required' });
      }
      try {
        const devices = payload.devices.map((device) => discoveryRegistry.registerDevice(device));
        registryStore.save();
        geekMagicServers.sync();
        devices.forEach(autoProbeDevice);
        log.info(`HTTP API: imported ${devices.length} devices`);
        return respond(res, 200, { devices });
      } catch (err) {
        return respond(res, 400, { error: err.message });
      }
    }

    // --- PUT /api/registry/devices/:switchId ---
    const registryUpdateMatch = pathname.match(/^\/api\/registry\/devices\/([^/]+)$/);
    if (method === 'PUT' && registryUpdateMatch) {
      const switchId = decodeURIComponent(registryUpdateMatch[1]);
      const registryStore = discoveryRegistry?.getStore?.();
      if (!registryStore) {
        return respond(res, 500, { error: 'Registry not available' });
      }

      let payload;
      try {
        payload = await readJsonBody(req);
      } catch (err) {
        return respond(res, 400, { error: `Invalid JSON body: ${err.message}` });
      }

      try {
        const device = discoveryRegistry.registerDevice({ ...payload, switch_id: switchId });
        registryStore.save();
        geekMagicServers.sync();
        autoProbeDevice(device);
        if (config.mode.mqtt && config.mode.mqtt_discovery) {
          if (device.mqtt_discovery) mqttClient?.publishDiscovery(device);
          else mqttClient?.removeDiscovery(device.switch_id);
        }
        log.info(`HTTP API: updated device "${device.switch_id}"`);
        return respond(res, 200, { device });
      } catch (err) {
        return respond(res, 400, { error: err.message });
      }
    }

    const registryLinkMatch = pathname.match(/^\/api\/registry\/devices\/([^/]+)\/(link|unlink)$/);
    if (method === 'POST' && registryLinkMatch) {
      const switchId = decodeURIComponent(registryLinkMatch[1]);
      const action = registryLinkMatch[2];
      const registryStore = discoveryRegistry?.getStore?.();
      if (!registryStore) return respond(res, 500, { error: 'Registry not available' });
      let payload = {};
      if (action === 'link') {
        try {
          payload = await readJsonBody(req);
        } catch (err) {
          return respond(res, 400, { error: `Invalid JSON body: ${err.message}` });
        }
        if (!payload.ha_entry_id) return respond(res, 400, { error: 'ha_entry_id is required' });
      }
      const device = action === 'link'
        ? registryStore.linkEntry(switchId, payload.ha_entry_id)
        : registryStore.unlinkEntry(switchId);
      if (!device) return respond(res, 404, { error: `Device not found: ${switchId}` });
      return respond(res, 200, { device });
    }

    // --- DELETE /api/registry/devices/:switchId ---
    const registryDeleteMatch = pathname.match(/^\/api\/registry\/devices\/([^/]+)$/);
    if (method === 'DELETE' && registryDeleteMatch) {
      const switchId = decodeURIComponent(registryDeleteMatch[1]);
      const registryStore = discoveryRegistry?.getStore?.();
      if (!registryStore) {
        return respond(res, 500, { error: 'Registry not available' });
      }

      const device = registryStore.get(switchId);
      let haDeleteError = null;
      const deleteFromHa = parsedUrl.searchParams.get('delete_from_homeassistant') === 'true';
      if (deleteFromHa) {
        try {
          if (!haClient) {
            throw new Error('Home Assistant device management is disabled or unavailable');
          }
          const entryIds = new Set();
          if (device?.linked_entry_id) entryIds.add(device.linked_entry_id);

          const entries = await haClient.getConfigEntries();
          for (const entry of entries) {
            if (
              entry.domain === 'ulux_display' &&
              String(entry.data?.switch_id || '').toUpperCase() === switchId.toUpperCase() &&
              (!device?.bridge_url || entry.data?.bridge_url === device.bridge_url)
            ) {
              entryIds.add(entry.entry_id);
            }
          }

          for (const entryId of entryIds) {
            await haClient.deleteConfigEntry(entryId);
          }
          log.info(`HA config entries removed for "${switchId}": ${entryIds.size}`);
        } catch (err) {
          haDeleteError = err.message;
          log.warning(`Failed to delete HA config entry for "${switchId}": ${err.message}`);
        }
      }

      if (deleteFromHa && haDeleteError) {
        discoveryRegistry.queueDeletion({ ...device, switch_id: switchId });
      }

      const removed = discoveryRegistry.unregisterDevice(switchId);
      geekMagicServers.sync();
      if (!removed) {
        return respond(res, 404, { error: `Device not found: ${switchId}` });
      }
      if (config.mode.mqtt && config.mode.mqtt_discovery) {
        mqttClient?.removeDiscovery(switchId);
      }
      log.info(`HTTP API: removed device "${switchId}"`);
      return respond(res, 200, {
        ok: true,
        bridge_deleted: true,
        homeassistant_deleted: deleteFromHa && !haDeleteError,
        discovery_retained: true,
        pending_homeassistant_delete: Boolean(deleteFromHa && haDeleteError),
        warning: haDeleteError || undefined,
      });
    }

    // --- POST /api/display/image/:switchId ---
    const imageMatch = pathname.match(/^\/api\/display\/image\/([^/]+)$/);
    if (method === 'POST' && imageMatch) {
      const switchId = decodeURIComponent(imageMatch[1]);

      const sw = getSwitchTarget(switchId);
      if (!sw) {
        log.warning(`HTTP API: unknown switch_id="${switchId}"`);
        return respond(res, 404, { error: `Unknown switch_id: ${switchId}` });
      }

      let payload;
      try {
        payload = await readJsonBody(req);
      } catch (err) {
        return respond(res, 400, { error: `Invalid JSON body: ${err.message}` });
      }

      if (!payload.base64) {
        return respond(res, 400, { error: 'Missing required field: base64' });
      }

      const remotePort = sw.port || config.listen_port || 34988;

      try {
        const deviceId = sw.ump_device_id || 0x5d;
        const frameVersion = sw.ump_frame_version || 0x0232;
        const pageIndex = payload.page_index === undefined
          ? null
          : Number(payload.page_index);
        if (Number.isInteger(pageIndex) && pageIndex >= 0) {
          stopStreamsForPageChange(switchId);
          udpSend(
            sw.ip,
            remotePort,
            buildTelegramForDevice(deviceId, frameVersion, buildPageIndexMessage(pageIndex)),
          );
          await sleep(Number(payload.page_settle_ms) || 500);
        }
        if (payload.activate === true) {
          udpSend(
            sw.ip,
            remotePort,
            buildTelegramForDevice(
              deviceId,
              frameVersion,
              buildActivateMessage({ activate: true, deactivate: false }),
            ),
          );
          await sleep(Number(payload.activate_settle_ms) || 500);
        }
        await displayStreamManager.streamImageToSwitch(switchId, {
          source: { base64: payload.base64 },
          remoteHost: sw.ip,
          remotePort,
          deviceId,
          frameVersion,
          udpSend,
          log,
          width:  payload.width  || streamCfg.width  || 176,
          height: payload.height || streamCfg.height || 184,
          actorId: payload.actor_id ?? streamCfg.actor_id ?? 1,
          linesPerPacket:      streamCfg.lines_per_packet      || 4,
          interPacketDelayMs:  streamCfg.inter_packet_delay_ms ?? 5,
          videoAckTimeoutMs:   streamCfg.video_ack_timeout_ms   ?? 150,
          waitForAck:          false,
        });

        log.info(`HTTP API: streamed image to switch "${switchId}" (${sw.ip}:${remotePort})`);

        return respond(res, 200, { ok: true });
      } catch (err) {
        log.error(`HTTP API: image stream failed for switch "${switchId}": ${err.message}`);
        return respond(res, 500, { error: err.message });
      }
    }

    return respond(res, 404, { error: 'Not found' });
  }

  const server = createServer((req, res) => {
    handleRequest(req, res).catch((err) => {
      const parsedUrl = new URL(req.url || '/', 'http://127.0.0.1');
      const pathname = parsedUrl.pathname;
      log.error(`HTTP API unhandled error on ${req.method} ${pathname}: ${err.message}`);
      if (!res.headersSent) {
        if (isApiPath(pathname)) {
          respond(res, 500, { error: 'Internal server error' });
          return;
        }
        const text = 'Internal server error';
        res.writeHead(500, {
          'Content-Type': 'text/plain; charset=utf-8',
          'Content-Length': Buffer.byteLength(text),
        });
        res.end(text);
      }
    });
  });

  server.on('upgrade', (request, socket, head) => {
    const requestUrl = new URL(request.url || '/', 'http://127.0.0.1');
    const match = requestUrl.pathname.match(/^\/api\/audio\/ws\/([^/]+)$/);
    if (!match) {
      socket.destroy();
      return;
    }
    const switchId = decodeURIComponent(match[1]);
    const mode = requestUrl.searchParams.get('mode') || 'receive';
    if (!['receive', 'send', 'duplex'].includes(mode)) {
      socket.destroy();
      return;
    }
    audioWebSocket.handleUpgrade(request, socket, head, (ws) => {
      audioWebSocket.emit('connection', ws, request, { switchId, mode });
    });
  });

  return {
    start() {
      geekMagicServers.sync();
      server.listen(apiPort, '0.0.0.0', () => {
        log.info(`HTTP API server listening on port ${apiPort}`);
        setTimeout(() => {
          const devices = discoveryRegistry?.getStore?.()?.getAll?.() || [];
          devices.forEach(autoProbeDevice);
        }, 500);
      });
      server.on('error', (err) => {
        if (err.code === 'EADDRINUSE') {
          log.error(`HTTP API port ${apiPort} is already in use. Another bridge instance may still be running.`);
          return;
        }
        log.error(`HTTP API server error: ${err.message}`);
      });
    },
    close() {
      geekMagicServers.close();
      geekMagicSessions.clear();
      geekMagicActiveStates.clear();
      server.close();
    },
    syncGeekMagicTargets() {
      geekMagicServers.sync();
    },
    forgetGeekMagicSession,
    setGeekMagicActiveState,
  };
}

function getBridgeAddresses() {
  const interfaces = os.networkInterfaces();
  return Object.entries(interfaces).flatMap(([name, addresses]) =>
    (addresses || [])
      .filter((entry) =>
        !entry.internal &&
        (entry.family === 'IPv4' || entry.family === 4) &&
        !entry.address.startsWith('169.254.')
      )
      .map((entry) => ({ interface: name, ip: entry.address }))
  );
}

module.exports = { createApiServer };
