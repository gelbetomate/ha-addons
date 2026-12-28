'use strict';

const dgram = require('dgram');
const {
  CODECS,
  FRAME_DURATION_MS,
  codecInfo,
  createJitterBuffer,
  parseAudioDatagram,
} = require('./audioCodec');

const DEFAULT_AUDIO_PORT = 0x88A4;
const UMP_AUDIO_SEQUENCE_ID = 1;
const UMP_AUDIO_AMS_NET_ID = Buffer.from([255, 255, 255, 255, 1, 1]);
const UMP_AUDIO_BYTES_PER_FRAME = 882;
const UMP_AUDIO_DELAY_BETWEEN_FRAMES = 20000;

/**
 * Create the u::lux audio UDP transport.
 *
 * The audio socket is separate from the UMP control socket. Senders can use
 * the bridge's generic frame header or the UMP stream identity header.
 *
 * @param {object} opts
 * @param {string} opts.host - Bind address
 * @param {number} opts.port - Audio UDP port
 * @param {object[]} opts.switches - Configured switches
 * @param {Function} [opts.onPacket] - Audio packet callback
 * @param {Function} [opts.onFrame] - Normalized PCM frame callback
 * @param {number} [opts.jitterDepth=3] - Frames buffered before release
 * @param {object} opts.log - Logger
 * @returns {{ start: Function, stop: Function, send: Function, createSender: Function }}
 */
function createAudioTransport({
  host = '0.0.0.0',
  port = DEFAULT_AUDIO_PORT,
  switches = [],
  getSwitchByIp,
  onPacket,
  onFrame,
  jitterDepth = 3,
  log,
}) {
  const socket = dgram.createSocket('udp4');
  const jitterBuffers = new Map();
  const subscribers = new Map();
  const inboundHexLogCounts = new Map();

  socket.on('error', (err) => {
    log.error('Audio UDP socket error:', err.message);
  });

  socket.on('message', (data, rinfo) => {
    const matchedSwitch = resolveSwitch(switches, rinfo.address, getSwitchByIp);
    const seenCount = (inboundHexLogCounts.get(rinfo.address) || 0) + 1;
    inboundHexLogCounts.set(rinfo.address, seenCount);
    const headHex = data.subarray(0, 32).toString('hex');
    if (seenCount <= 5) {
      log?.debug?.(
        `Audio packet #${seenCount} from ${rinfo.address}:${rinfo.port} ` +
        `(${data.length} bytes, head=${headHex})`,
      );
    } else {
      log?.debug?.(
        `Audio packet from ${rinfo.address}:${rinfo.port} ` +
        `(${data.length} bytes)`,
      );
    }

    onPacket?.({
      raw: data,
      senderIp: rinfo.address,
      senderPort: rinfo.port,
      switch: matchedSwitch,
      timestamp: new Date().toISOString(),
    });

    if (!onFrame && subscribers.size === 0) return;
    try {
      const frame = parseAudioDatagram(data);
      if (frame.sequence === null) {
        deliverFrame({ ...frame, senderIp: rinfo.address, switch: matchedSwitch });
        return;
      }
      const key = matchedSwitch.switch_id || rinfo.address;
      let jitter = jitterBuffers.get(key);
      if (!jitter) {
        jitter = createJitterBuffer({
          depth: jitterDepth,
          onFrame: (released) => deliverFrame({
            ...released,
            senderIp: rinfo.address,
            switch: matchedSwitch,
          }),
        });
        jitterBuffers.set(key, jitter);
      }
      jitter.push(frame);
    } catch (err) {
      log?.warning?.(
        `Invalid audio packet from ${rinfo.address}:${rinfo.port} ` +
        `(${data.length} bytes, head=${headHex}): ${err.message}`,
      );
    }
  });

  function send(remoteHost, data, remotePort = port, onSent) {
    if (!remoteHost || !Buffer.isBuffer(data)) {
      throw new TypeError('Audio send requires a remote host and Buffer payload');
    }

    socket.send(data, 0, data.length, remotePort, remoteHost, (err) => {
      if (err) {
        log.error(`Audio UDP send error to ${remoteHost}:${remotePort}: ${err.message}`);
      } else {
        log.debug(`Audio UDP sent ${data.length} bytes to ${remoteHost}:${remotePort}`);
        onSent?.();
      }
    });
  }

  function deliverFrame(frame) {
    onFrame?.(frame);
    const key = frame.switch.switch_id || frame.senderIp;
    for (const listener of subscribers.get(key) || []) listener(frame);
  }

  function subscribe(switchKey, listener) {
    const key = String(switchKey);
    const listeners = subscribers.get(key) || new Set();
    listeners.add(listener);
    subscribers.set(key, listeners);
    return () => {
      listeners.delete(listener);
      if (listeners.size === 0) subscribers.delete(key);
    };
  }

  return {
    start() {
      socket.once('listening', () => {
        const address = socket.address();
        log?.debug?.(`Audio UDP socket bound on ${address.address}:${address.port}`);
      });
      socket.bind(port, host);
    },
    stop() {
      for (const jitter of jitterBuffers.values()) jitter.stop();
      jitterBuffers.clear();
      subscribers.clear();
      socket.close();
    },
    send,
    subscribe,
    createSender({
      remoteHost,
      remotePort = port,
      codec = CODECS.PCM_16K,
      includeHeader = true,
      umpHeader,
    }) {
      return createPcmSender({
        send,
        remoteHost,
        remotePort,
        codec,
        includeHeader,
        umpHeader,
        log,
      });
    },
  };
}

function createPcmSender({
  send,
  remoteHost,
  remotePort,
  codec,
  includeHeader = true,
  umpHeader,
  log,
}) {
  const info = codecInfo(codec);
  if (!info || codec === CODECS.G711_ALAW) {
    throw new Error('Outbound sender currently supports PCM 16-bit codecs only');
  }
  if (umpHeader && includeHeader) {
    throw new Error('UMP audio framing cannot be combined with the generic audio header');
  }

  let sequence = 0;
  let pending = Buffer.alloc(0);
  let timer = null;
  let firstPacketSent = false;
  let packetsSent = 0;

  function flush() {
    if (pending.length < info.payloadBytes) return;
    const payload = pending.subarray(0, info.payloadBytes);
    pending = pending.subarray(info.payloadBytes);
    let packet;
    if (umpHeader) {
      packet = buildUmpAudioDatagram(payload, umpHeader);
    } else if (includeHeader) {
      packet = Buffer.alloc(4 + payload.length);
      packet.writeUInt16BE(sequence, 0);
      packet.writeUInt8(codec, 2);
      packet.writeUInt8(0, 3);
      payload.copy(packet, 4);
      sequence = (sequence + 1) & 0xFFFF;
    } else {
      packet = Buffer.from(payload);
    }
    packetsSent += 1;
    send(remoteHost, packet, remotePort, () => {
      if (firstPacketSent) return;
      firstPacketSent = true;
      log?.info?.(
        `First outbound audio UDP packet sent to ${remoteHost}:${remotePort} ` +
        `(${packet.length} bytes, head=${packet.subarray(0, 16).toString('hex')})`,
      );
    });
  }

  return {
    push(pcm) {
      if (!Buffer.isBuffer(pcm)) throw new TypeError('PCM frame must be a Buffer');
      pending = Buffer.concat([pending, pcm]);
    },
    start() {
      if (!timer) timer = setInterval(flush, FRAME_DURATION_MS);
    },
    stop() {
      if (timer) clearInterval(timer);
      timer = null;
      const discardedBytes = pending.length;
      pending = Buffer.alloc(0);
      log?.debug?.(
        `Stopped outbound audio stream to ${remoteHost}:${remotePort} ` +
        `(packetsSent=${packetsSent}, discardedBytes=${discardedBytes})`,
      );
    },
  };
}

function buildUmpAudioDatagram(payload, { sequenceId, amsNetId } = {}) {
  if (!Buffer.isBuffer(payload)) {
    throw new TypeError('UMP audio payload must be a Buffer');
  }
  if (!Number.isInteger(sequenceId) || sequenceId < 0 || sequenceId > 0xFFFF) {
    throw new RangeError('UMP audio sequence ID must be a 16-bit unsigned integer');
  }
  if (!Buffer.isBuffer(amsNetId) || amsNetId.length !== 6) {
    throw new TypeError('UMP audio AMSNetID must be a 6-byte Buffer');
  }

  const packet = Buffer.alloc(8 + payload.length);
  packet.writeUInt16LE(sequenceId, 0);
  amsNetId.copy(packet, 2);
  payload.copy(packet, 8);
  return packet;
}

function resolveSwitch(switches, senderIp, getSwitchByIp) {
  return switches.find((sw) => sw.ip === senderIp) || getSwitchByIp?.(senderIp) || {
    name: 'unknown',
    switch_id: null,
    ip: senderIp,
    port: null,
  };
}

module.exports = {
  createAudioTransport,
  DEFAULT_AUDIO_PORT,
  UMP_AUDIO_SEQUENCE_ID,
  UMP_AUDIO_AMS_NET_ID,
  UMP_AUDIO_BYTES_PER_FRAME,
  UMP_AUDIO_DELAY_BETWEEN_FRAMES,
  buildUmpAudioDatagram,
};
