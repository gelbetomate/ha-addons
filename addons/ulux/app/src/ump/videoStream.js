'use strict';

const fs = require('fs/promises');
const path = require('path');
const Jimp = require('jimp');
const {
  buildVideoStartMessage,
  buildVideoStopMessage,
  buildTelegram,
  buildTelegramForDevice,
  buildVideoStreamTelegram,
} = require('./builder');

const DEFAULT_WIDTH = 176;
const DEFAULT_HEIGHT = 184;
const DEFAULT_LINES_PER_PACKET = 4;
const DEFAULT_INTER_PACKET_DELAY_MS = 5;

function createStreamManager({ udpSend, waitForVideoAck, log, sleepFn = sleep }) {
  const active = new Map();
  const chains = new Map();
  const generations = new Map();

  function cancel(switchKey) {
    const key = String(switchKey);
    generations.set(key, (generations.get(key) || 0) + 1);
    active.delete(key);
    return { cancelled: true };
  }

  return {
    async streamImageToSwitch(switchKey, options) {
      const key = String(switchKey);
      const generation = (generations.get(key) || 0) + 1;
      generations.set(key, generation);
      const previous = chains.get(key) || Promise.resolve();
      const run = previous
        .catch(() => undefined)
        .then(async () => {
          if (generations.get(key) !== generation) return { cancelled: true };
          active.set(key, { startedAt: new Date().toISOString() });
          try {
            return await streamImageToSwitch({
              udpSend,
              waitForVideoAck,
              log,
              sleepFn,
              ...options,
              shouldStop: () => generations.get(key) !== generation,
            });
          } finally {
            active.delete(key);
          }
        });
      chains.set(key, run);
      try {
        return await run;
      } finally {
        if (chains.get(key) === run) chains.delete(key);
      }
    },

    cancel,

    stop(switchKey, remoteHost, remotePort, sequenceId = 1) {
      cancel(switchKey);
      const telegram = buildTelegram(buildVideoStopMessage(sequenceId));
      udpSend(remoteHost, remotePort, telegram);
      return { stopped: true };
    },

    status(switchKey) {
      const state = active.get(String(switchKey));
      return state ? { active: true, ...state } : { active: false };
    },
  };
}

async function streamImageToSwitch({
  source,
  remoteHost,
  remotePort,
  deviceId = 0x5d,
  frameVersion = 0x0232,
  actorId = 1,
  udpSend,
  waitForVideoAck,
  log,
  width = DEFAULT_WIDTH,
  height = DEFAULT_HEIGHT,
  linesPerPacket = DEFAULT_LINES_PER_PACKET,
  interPacketDelayMs = DEFAULT_INTER_PACKET_DELAY_MS,
  videoAckTimeoutMs = 150,
  waitForAck = true,
  sequenceId,
  skipSessionReset = false,
  sleepFn = sleep,
  shouldStop = () => false,
}) {
  if (!remoteHost || typeof udpSend !== 'function') {
    throw new Error('streamImageToSwitch requires remoteHost and udpSend');
  }

  const image = source.solidColor
    ? await createSolidImage(width, height, source.solidColor)
    : source.testPattern
      ? await createTestPatternImage(width, height, source.testPattern.frame || 0)
    : await Jimp.read(await resolveImageBuffer(source));
  image.resize(width, height, Jimp.RESIZE_BILINEAR);

  const seqId = Number.isInteger(sequenceId)
    ? sequenceId >>> 0
    : ((Date.now() >>> 0) & 0x7FFFFFFF);
  const rgb565 = toRgb565LE(image, width, height);
  const bytesPerLine = width * 2;

  if (!skipSessionReset) {
    // Reset a previous session before starting the next snapshot. The switch
    // keeps the last video session open and may ignore a new VideoStart until
    // the previous session has been stopped.
    const stopTelegram = buildTelegramForDevice(
      deviceId,
      frameVersion,
      buildVideoStopMessage(seqId),
    );
    udpSend(remoteHost, remotePort, stopTelegram);
    await sleepFn(50);

    // Start stream session so the switch can prepare its framebuffer.
    const startTelegram = buildTelegramForDevice(
      deviceId,
      frameVersion,
      buildVideoStartMessage(seqId, actorId),
    );
    udpSend(remoteHost, remotePort, startTelegram);
  }

  log.info(
    `Streaming image to ${remoteHost}:${remotePort} ` +
    `(sequenceId=${seqId}, ${width}x${height}, chunkLines=${linesPerPacket})`
  );

  let waitForAckForFrame = waitForAck;
  for (let startLine = 0; startLine < height; startLine += linesPerPacket) {
    if (shouldStop()) {
      log.info(`Image stream cancelled for ${remoteHost}:${remotePort} (sequenceId=${seqId})`);
      return { cancelled: true, sequenceId: seqId };
    }
    const lineCount = Math.min(linesPerPacket, height - startLine);
    const chunkStart = startLine * bytesPerLine;
    const chunkEnd = chunkStart + (lineCount * bytesPerLine);
    const chunk = rgb565.subarray(chunkStart, chunkEnd);

    const streamTelegram = buildVideoStreamTelegram({
      sequenceId: seqId,
      startLine,
      lineCount,
      videoData: chunk,
      acknowledge: true,
      deviceId,
      frameVersion,
    });

    const ackPromise = waitForAckForFrame && typeof waitForVideoAck === 'function'
      ? waitForVideoAck(remoteHost, videoAckTimeoutMs)
      : null;
    udpSend(remoteHost, remotePort, streamTelegram);

    if (ackPromise) {
      try {
        await ackPromise;
        log.debug(`Video ACK received from ${remoteHost} after line ${startLine}`);
      } catch (err) {
        log.warning(
          `${err.message}; continuing this frame without further ACK waits`
        );
        waitForAckForFrame = false;
      }
    }

    if (interPacketDelayMs > 0) {
      // The switch display pipeline is slow; pace packets to avoid drops.
      await sleepFn(interPacketDelayMs);
    }
  }

  log.info(`Image stream finished for ${remoteHost}:${remotePort} (sequenceId=${seqId})`);
  return { cancelled: false, sequenceId: seqId };
}

async function createVideoErrorCard(width = DEFAULT_WIDTH, height = DEFAULT_HEIGHT) {
  const image = new Jimp(width, height, 0x101010FF);
  const titleFont = await Jimp.loadFont(Jimp.FONT_SANS_16_WHITE);
  const bodyFont = await Jimp.loadFont(Jimp.FONT_SANS_8_WHITE);
  const headerHeight = Math.min(34, height);

  for (let y = 0; y < headerHeight; y += 1) {
    for (let x = 0; x < width; x += 1) {
      image.setPixelColor(0xB00020FF, x, y);
    }
  }

  image.print(titleFont, 8, 8, 'VIDEO ERROR', width - 16, 20);
  image.print(
    bodyFont,
    8,
    52,
    'Quelle lehnt Anfrage ab.\nHTTP 4XX',
    width - 16,
    Math.max(1, height - 60),
  );
  return image.getBufferAsync(Jimp.MIME_JPEG);
}

async function resolveImageBuffer(source) {
  if (!source) {
    throw new Error('Missing image source');
  }

  if (source.buffer && Buffer.isBuffer(source.buffer)) {
    return source.buffer;
  }

  if (source.base64 && typeof source.base64 === 'string') {
    const clean = source.base64.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/, '');
    return Buffer.from(clean, 'base64');
  }

  if (source.url && typeof source.url === 'string') {
    const response = await fetch(source.url);
    if (!response.ok) {
      throw new Error(`Image download failed: HTTP ${response.status}`);
    }
    const arr = await response.arrayBuffer();
    return Buffer.from(arr);
  }

  if (source.path && typeof source.path === 'string') {
    const absPath = path.isAbsolute(source.path)
      ? source.path
      : path.resolve(source.path);
    return fs.readFile(absPath);
  }

  if (typeof source === 'string') {
    if (/^https?:\/\//i.test(source)) {
      const response = await fetch(source);
      if (!response.ok) {
        throw new Error(`Image download failed: HTTP ${response.status}`);
      }
      const arr = await response.arrayBuffer();
      return Buffer.from(arr);
    }

    return fs.readFile(path.resolve(source));
  }

  throw new Error('Unsupported image source format');
}

function toRgb565LE(image, width, height) {
  const out = Buffer.alloc(width * height * 2);
  let offset = 0;

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const rgba = Jimp.intToRGBA(image.getPixelColor(x, y));
      const v565 = rgb888To565(rgba.r, rgba.g, rgba.b);
      out.writeUInt16LE(v565, offset);
      offset += 2;
    }
  }

  return out;
}

function createSolidImage(width, height, color = {}) {
  const red = Number(color.r ?? 0) & 0xFF;
  const green = Number(color.g ?? 0) & 0xFF;
  const blue = Number(color.b ?? 0) & 0xFF;
  const rgba = (((red << 24) | (green << 16) | (blue << 8) | 0xFF) >>> 0);

  return new Promise((resolve, reject) => {
    new Jimp(width, height, rgba, (error, image) => {
      if (error) reject(error);
      else resolve(image);
    });
  });
}

function createTestPatternImage(width, height, frame = 0) {
  const image = new Jimp(width, height, 0x000000FF);
  const phase = Math.abs(Number(frame) || 0) % 6;
  const colors = [
    0xE61919FF,
    0xE6C619FF,
    0x19E64FFF,
    0x19B9E6FF,
    0x4919E6FF,
    0xE619B9FF,
  ];
  const barWidth = Math.max(1, Math.ceil(width / colors.length));
  const offset = phase * Math.ceil(barWidth / 2);
  for (let x = 0; x < width; x += 1) {
    const colorIndex = Math.floor((x + offset) / barWidth) % colors.length;
    for (let y = 0; y < height; y += 1) {
      image.setPixelColor(colors[colorIndex], x, y);
    }
  }
  return Promise.resolve(image);
}

function rgb888To565(r, g, b) {
  return ((r & 0xF8) << 8) | ((g & 0xFC) << 3) | (b >> 3);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

module.exports = {
  createStreamManager,
  createVideoErrorCard,
  streamImageToSwitch,
  DEFAULT_WIDTH,
  DEFAULT_HEIGHT,
  DEFAULT_LINES_PER_PACKET,
  DEFAULT_INTER_PACKET_DELAY_MS,
};
