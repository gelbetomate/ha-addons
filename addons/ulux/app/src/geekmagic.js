'use strict';

const { createServer } = require('http');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');

const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
const MAX_CACHED_BYTES = 50 * 1024 * 1024;
const MAX_IMAGES_PER_DEVICE = 20;

function createGeekMagicServerManager({
  getDevices,
  displayImage,
  displayAnimation,
  getActiveState,
  setActive,
  bridgeUiPort = 8099,
  reservedPorts = [],
  log,
}) {
  const servers = new Map();

  function sync() {
    const devices = getDevices();
    const wanted = new Map();
    const ports = new Map();

    for (const device of devices) {
      if (!Number.isInteger(device.geekmagic_port)) continue;
      if (device.geekmagic_port < 1 || device.geekmagic_port > 65535) {
        log.error(`Invalid GeekMagic port for ${device.switch_id}: ${device.geekmagic_port}`);
        continue;
      }
      if (reservedPorts.includes(device.geekmagic_port)) {
        log.error(`GeekMagic port ${device.geekmagic_port} for ${device.switch_id} conflicts with a bridge service`);
        continue;
      }
      const owner = ports.get(device.geekmagic_port);
      if (owner) {
        log.error(
          `GeekMagic port ${device.geekmagic_port} is assigned to both ${owner} and ${device.switch_id}`,
        );
        wanted.delete(owner);
        continue;
      }
      ports.set(device.geekmagic_port, device.switch_id);
      wanted.set(device.switch_id, device);
    }

    for (const [switchId, entry] of servers) {
      const device = wanted.get(switchId);
      if (device && device.geekmagic_port === entry.port) continue;
      entry.close();
      servers.delete(switchId);
    }

    for (const [switchId, device] of wanted) {
      if (servers.has(switchId)) continue;
      const entry = createDeviceServer(device, {
        displayImage,
        displayAnimation,
        getActiveState,
        setActive,
        bridgeUiPort,
        log,
      });
      servers.set(switchId, entry);
      entry.server.listen(device.geekmagic_port, '0.0.0.0', () => {
        log.info(
          `GeekMagic compatibility endpoint for ${switchId} listening on port ${device.geekmagic_port}`,
        );
      });
    }
  }

  function close() {
    for (const entry of servers.values()) entry.close();
    servers.clear();
  }

  return { sync, close };
}

function createDeviceServer(device, {
  displayImage,
  displayAnimation,
  getActiveState,
  setActive,
  bridgeUiPort,
  log,
}) {
  const images = new Map();
  let theme = 3;
  let currentImage = null;
  let tempDirectory = null;

  function removeImage(image) {
    if (!image?.filePath) return;
    try {
      fs.unlinkSync(image.filePath);
    } catch (err) {
      if (err.code !== 'ENOENT') {
        log.error(`Failed to remove GeekMagic upload for ${device.switch_id}: ${err.message}`);
      }
    }
  }

  function close() {
    if (server.listening) server.close();
    for (const image of images.values()) removeImage(image);
    images.clear();
    if (tempDirectory) {
      try {
        fs.rmdirSync(tempDirectory);
      } catch (err) {
        if (err.code !== 'ENOENT') {
          log.error(`Failed to remove GeekMagic temporary directory: ${err.message}`);
        }
      }
    }
  }

  async function handleRequest(req, res) {
    const url = new URL(req.url || '/', 'http://127.0.0.1');
    const pathname = url.pathname;
    if (req.method === 'GET' && pathname === '/') {
      const localAddress = String(req.socket.localAddress || '').replace(/^::ffff:/, '');
      const addressFamily = net.isIP(localAddress);
      if (!addressFamily) {
        throw new Error('Cannot determine local bridge address for GeekMagic redirect');
      }
      const redirectHost = addressFamily === 6 ? `[${localAddress}]` : localAddress;
      res.writeHead(302, { Location: `http://${redirectHost}:${bridgeUiPort}/` });
      res.end();
      return;
    }
    if (req.method === 'GET' && pathname === '/app.json') {
      return respondJson(res, 200, {
        theme,
        img: currentImage ? `/image/${currentImage}` : '',
      });
    }
    if (req.method === 'GET' && pathname === '/v.json') {
      return respondJson(res, 200, { m: 'SmallTV-Ultra', v: 'u::lux-UMP-Bridge' });
    }
    if (req.method === 'GET' && pathname === '/space.json') {
      const used = Array.from(images.values()).reduce((total, image) => total + image.buffer.length, 0);
      return respondJson(res, 200, { total: MAX_CACHED_BYTES, free: MAX_CACHED_BYTES - used });
    }
    if (req.method === 'GET' && pathname === '/brt.json') {
      return respondText(res, 404, 'Display brightness is not supported by u::lux');
    }
    if (req.method === 'GET' && pathname === '/filelist') {
      const directory = url.searchParams.get('dir');
      if (directory !== '/image' && directory !== '/image/' && directory !== '/gif') {
        return respondText(res, 400, 'FAIL');
      }
      const extension = directory === '/gif' ? '.gif' : null;
      const links = Array.from(images.keys())
        .filter((filename) => !extension || path.extname(filename).toLowerCase() === extension)
        .map((filename) => `<a href='/image/${filename}'>${filename}</a>`)
        .join('\n');
      return respondText(res, 200, `<html><body>${links}</body></html>`);
    }
    if (req.method === 'GET' && pathname.startsWith('/image/')) {
      const filename = path.posix.basename(pathname.slice('/image/'.length));
      const image = images.get(filename);
      if (!image) return respondText(res, 404, 'Not Found');
      res.writeHead(200, {
        'Content-Type': image.contentType,
        'Content-Length': image.buffer.length,
      });
      return res.end(image.buffer);
    }
    if (req.method === 'POST' && pathname === '/doUpload') {
      if (url.searchParams.get('dir') !== '/image/') {
        return respondText(res, 400, 'FAIL');
      }
      const body = await readRequestBody(req);
      const file = parseMultipartFile(body, req.headers['content-type']);
      if (!file) return respondText(res, 400, 'FAIL');

      const imageType = detectImageType(file.buffer, file.filename, file.contentType);
      if (!imageType) return respondText(res, 415, 'FAIL');
      const filename = normalizeFilename(file.filename, imageType.extension);
      const previous = images.get(filename);
      const used = Array.from(images.values()).reduce((total, image) => total + image.buffer.length, 0);
      if (used - (previous?.buffer.length || 0) + file.buffer.length > MAX_CACHED_BYTES) {
        return respondText(res, 507, 'GeekMagic image cache is full');
      }
      removeImage(previous);

      const image = {
        filename,
        buffer: file.buffer,
        contentType: imageType.contentType,
        filePath: null,
      };
      if (imageType.extension === '.gif') {
        if (!tempDirectory) tempDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'ulux-geekmagic-'));
        image.filePath = path.join(tempDirectory, filename);
        fs.writeFileSync(image.filePath, image.buffer);
      }
      images.delete(filename);
      images.set(filename, image);

      while (images.size > MAX_IMAGES_PER_DEVICE) {
        const oldestFilename = images.keys().next().value;
        const oldestImage = images.get(oldestFilename);
        images.delete(oldestFilename);
        removeImage(oldestImage);
      }
      return respondText(res, 200, 'OK');
    }
    if (req.method === 'GET' && pathname === '/set') {
      if (url.searchParams.has('theme')) {
        const nextTheme = Number(url.searchParams.get('theme'));
        if (!Number.isInteger(nextTheme) || nextTheme < 0) return respondText(res, 400, 'FAIL');
        if (nextTheme !== 3) return respondText(res, 501, 'Only the custom-image theme is supported');
        theme = nextTheme;
        return respondText(res, 200, 'OK');
      }
      if (url.searchParams.has('brt')) {
        const brightnessValue = url.searchParams.get('brt');
        const brightness = Number(brightnessValue);
        if (
          brightnessValue === null ||
          brightnessValue.trim() === '' ||
          !Number.isInteger(brightness) ||
          brightness < 0 ||
          brightness > 100
        ) {
          return respondText(res, 400, 'FAIL');
        }

        const shouldBeActive = brightness > 0;
        const isActive = getActiveState?.(device) !== false;
        if (shouldBeActive === isActive) {
          if (shouldBeActive) {
            return respondText(res, 501, 'Display brightness is not supported by u::lux');
          }
          return respondText(res, 200, 'OK');
        }
        if (typeof setActive !== 'function') {
          return respondText(res, 501, 'Display activation is not supported');
        }
        await setActive(device, shouldBeActive);
        return respondText(res, 200, 'OK');
      }
      if (url.searchParams.has('reboot')) {
        return respondText(res, 501, 'Reboot is not supported by u::lux UMP');
      }
      if (url.searchParams.get('clear') === 'image') {
        for (const image of images.values()) removeImage(image);
        images.clear();
        currentImage = null;
        return respondText(res, 200, 'OK');
      }
      if (url.searchParams.has('img')) {
        const requestedPath = url.searchParams.get('img');
        const filename = path.posix.basename(String(requestedPath).replace(/\\/g, '/'));
        const image = images.get(filename);
        if (!image) return respondText(res, 404, 'FAIL');
        if (image.contentType === 'image/gif') {
          if (!image.filePath) return respondText(res, 500, 'FAIL');
          await displayAnimation(device, image);
        } else {
          await displayImage(device, image);
        }
        currentImage = filename;
        return respondText(res, 200, 'OK');
      }
    }
    if (req.method === 'GET' && pathname === '/delete') {
      const requestedPath = url.searchParams.get('file');
      if (!requestedPath) return respondText(res, 400, 'FAIL');
      const filename = path.posix.basename(String(requestedPath).replace(/\\/g, '/'));
      const image = images.get(filename);
      if (!image) return respondText(res, 404, 'FAIL');
      removeImage(image);
      images.delete(filename);
      if (currentImage === filename) currentImage = null;
      return respondText(res, 200, 'OK');
    }
    if (req.method !== 'GET' && req.method !== 'POST') {
      res.setHeader('Allow', 'GET, POST');
      return respondText(res, 405, 'Method Not Allowed');
    }
    return respondText(res, 404, 'Not Found');
  }

  const server = createServer((req, res) => {
    handleRequest(req, res).catch((err) => {
      log.error(`GeekMagic request failed for ${device.switch_id} (${req.method} ${req.url}): ${err.message}`);
      if (!res.headersSent) return respondText(res, err.statusCode || 500, 'FAIL');
      res.destroy(err);
    });
  });
  server.on('error', (err) => {
    log.error(`GeekMagic HTTP server for ${device.switch_id} failed: ${err.message}`);
  });

  return { server, close };
}

function readRequestBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let length = 0;
    let tooLarge = false;
    req.on('data', (chunk) => {
      length += chunk.length;
      if (length > MAX_UPLOAD_BYTES) {
        tooLarge = true;
        chunks.length = 0;
        return;
      }
      if (!tooLarge) chunks.push(chunk);
    });
    req.on('end', () => {
      if (tooLarge) {
        const error = new Error('GeekMagic upload exceeds the 25 MB limit');
        error.statusCode = 413;
        reject(error);
        return;
      }
      resolve(Buffer.concat(chunks));
    });
    req.on('error', reject);
  });
}

function parseMultipartFile(body, contentType = '') {
  const match = contentType.match(/boundary=(?:"([^"]+)"|([^;]+))/i);
  if (!match) return null;
  const boundary = Buffer.from(`--${(match[1] || match[2]).trim()}`);
  const headerSeparator = Buffer.from('\r\n\r\n');
  let partStart = body.indexOf(boundary);

  while (partStart >= 0) {
    partStart += boundary.length;
    if (body.subarray(partStart, partStart + 2).toString() === '--') return null;
    if (body.subarray(partStart, partStart + 2).toString() === '\r\n') partStart += 2;
    const headerEnd = body.indexOf(headerSeparator, partStart);
    if (headerEnd < 0) return null;
    const nextBoundary = body.indexOf(boundary, headerEnd + headerSeparator.length);
    if (nextBoundary < 0) return null;
    const headers = body.subarray(partStart, headerEnd).toString('latin1');
    const filenameMatch = headers.match(/filename="([^"]*)"/i);
    if (filenameMatch) {
      let dataEnd = nextBoundary;
      if (body.subarray(dataEnd - 2, dataEnd).toString() === '\r\n') dataEnd -= 2;
      const contentTypeMatch = headers.match(/content-type:\s*([^\r\n]+)/i);
      return {
        filename: filenameMatch[1],
        contentType: contentTypeMatch ? contentTypeMatch[1].trim().toLowerCase() : '',
        buffer: body.subarray(headerEnd + headerSeparator.length, dataEnd),
      };
    }
    partStart = nextBoundary;
  }
  return null;
}

function detectImageType(buffer, filename, contentType) {
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { extension: '.jpg', contentType: 'image/jpeg' };
  }
  if (buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) {
    return { extension: '.png', contentType: 'image/png' };
  }
  if (buffer.subarray(0, 3).toString() === 'GIF') {
    return { extension: '.gif', contentType: 'image/gif' };
  }
  const extension = path.extname(filename).toLowerCase();
  if (contentType === 'image/jpeg' && extension === '.jpg') return { extension, contentType };
  if (contentType === 'image/png' && extension === '.png') return { extension, contentType };
  if (contentType === 'image/gif' && extension === '.gif') return { extension, contentType };
  return null;
}

function normalizeFilename(filename, extension) {
  const base = path.posix.basename(String(filename || '').replace(/\\/g, '/'));
  const stem = path.parse(base).name
    .replace(/[^a-zA-Z0-9._-]/g, '_')
    .slice(0, 100) || 'upload';
  return `${stem}${extension}`;
}

function respondJson(res, status, body) {
  const json = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(json),
  });
  res.end(json);
}

function respondText(res, status, text) {
  res.writeHead(status, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Length': Buffer.byteLength(text),
  });
  res.end(text);
}

module.exports = { createGeekMagicServerManager };
