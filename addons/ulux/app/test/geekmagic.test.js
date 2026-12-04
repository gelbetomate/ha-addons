'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const net = require('node:net');
const test = require('node:test');
const { createApiServer } = require('../src/http');
const { createGeekMagicServerManager } = require('../src/geekmagic');
const { MessageIds } = require('../src/ump/messageIds');

test('GeekMagic compatibility endpoint accepts Ultra probes and streams uploaded images', async () => {
  const port = await getAvailablePort();
  const device = { switch_id: '00:11:22:33:44:55', geekmagic_port: port };
  const displayedImages = [];
  const displayedAnimations = [];
  let active = true;
  const activeChanges = [];
  const manager = createGeekMagicServerManager({
    getDevices: () => [device],
    displayImage: async (target, image) => displayedImages.push({ target, image }),
    displayAnimation: async (target, image) => displayedAnimations.push({ target, image }),
    getActiveState: () => active,
    async setActive(_target, nextActive) {
      active = nextActive;
      activeChanges.push(nextActive);
    },
    log: { info() {}, error(message) { assert.fail(message); } },
  });

  manager.sync();
  try {
    await waitForEndpoint(port);

    const app = await fetch(`http://127.0.0.1:${port}/app.json`);
    assert.deepEqual(await app.json(), { theme: 3, img: '' });
    const version = await fetch(`http://127.0.0.1:${port}/v.json`);
    assert.deepEqual(await version.json(), { m: 'SmallTV-Ultra', v: 'u::lux-UMP-Bridge' });
    const space = await fetch(`http://127.0.0.1:${port}/space.json`);
    assert.equal(space.status, 200);
    await space.text();
    const brightness = await fetch(`http://127.0.0.1:${port}/set?brt=50`);
    assert.equal(brightness.status, 501);
    await brightness.text();
    const standby = await fetch(`http://127.0.0.1:${port}/set?brt=0`);
    assert.equal(standby.status, 200);
    await standby.text();
    const wake = await fetch(`http://127.0.0.1:${port}/set?brt=50`);
    assert.equal(wake.status, 200);
    await wake.text();
    assert.deepEqual(activeChanges, [false, true]);
    const unsupportedBrightnessChange = await fetch(`http://127.0.0.1:${port}/set?brt=60`);
    assert.equal(unsupportedBrightnessChange.status, 501);
    await unsupportedBrightnessChange.text();
    const unsupportedTheme = await fetch(`http://127.0.0.1:${port}/set?theme=4`);
    assert.equal(unsupportedTheme.status, 501);
    await unsupportedTheme.text();
    const unsupportedReboot = await fetch(`http://127.0.0.1:${port}/set?reboot=1`);
    assert.equal(unsupportedReboot.status, 501);
    await unsupportedReboot.text();
    const unsupportedBrightness = await fetch(`http://127.0.0.1:${port}/brt.json`);
    assert.equal(unsupportedBrightness.status, 404);
    await unsupportedBrightness.text();
    const images = await fetch(`http://127.0.0.1:${port}/filelist?dir=%2Fimage`);
    assert.equal(images.status, 200);
    assert.match(await images.text(), /<body><\/body>/);

    const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);
    const form = new FormData();
    form.append('file', new Blob([png], { type: 'image/png' }), 'dashboard.png');
    const uploaded = await fetch(`http://127.0.0.1:${port}/doUpload?dir=%2Fimage%2F`, {
      method: 'POST',
      body: form,
    });
    assert.equal(uploaded.status, 200);
    assert.equal(await uploaded.text(), 'OK');

    const selected = await fetch(`http://127.0.0.1:${port}/set?img=%2Fimage%2Fdashboard.png`);
    assert.equal(selected.status, 200);
    await selected.text();
    assert.equal(displayedImages.length, 1);
    assert.equal(displayedImages[0].target.switch_id, device.switch_id);
    assert.deepEqual(displayedImages[0].image.buffer, png);
    const storedImage = await fetch(`http://127.0.0.1:${port}/image/dashboard.png`);
    assert.deepEqual(Buffer.from(await storedImage.arrayBuffer()), png);
    const listedImages = await fetch(`http://127.0.0.1:${port}/filelist?dir=%2Fimage`);
    assert.match(await listedImages.text(), /href='\/image\/dashboard\.png'/);

    const gif = Buffer.from('GIF89a-image-data');
    const gifForm = new FormData();
    gifForm.append('update', new Blob([gif], { type: 'image/gif' }), 'animated.gif');
    const gifUploaded = await fetch(`http://127.0.0.1:${port}/doUpload?dir=%2Fimage%2F`, {
      method: 'POST',
      body: gifForm,
    });
    assert.equal(gifUploaded.status, 200);
    await gifUploaded.text();
    const animated = await fetch(`http://127.0.0.1:${port}/set?img=%2Fimage%2Fanimated.gif`);
    assert.equal(animated.status, 200);
    await animated.text();
    assert.equal(displayedAnimations.length, 1);
    assert.equal(fs.existsSync(displayedAnimations[0].image.filePath), true);
    const removed = await fetch(`http://127.0.0.1:${port}/delete?file=%2Fimage%2Fanimated.gif`);
    assert.equal(removed.status, 200);
    await removed.text();

    const invalid = await fetch(`http://127.0.0.1:${port}/set?img=%2Fimage%2Fmissing.png`);
    assert.equal(invalid.status, 404);
    await invalid.text();
  } finally {
    manager.close();
  }
});

test('bridge routes GeekMagic image selections into its existing UMP streamers', async () => {
  const apiPort = await getAvailablePort();
  let geekMagicPort = await getAvailablePort();
  while (geekMagicPort === apiPort) geekMagicPort = await getAvailablePort();
  const device = {
    switch_id: '00:11:22:33:44:55',
    ip: '192.0.2.25',
    port: 34988,
    geekmagic_port: geekMagicPort,
    ump_device_id: 0x5d,
    ump_frame_version: 0x0232,
  };
  const imageStreams = [];
  const imageOptions = [];
  const videoStreams = [];
  const outboundPackets = [];
  const api = createApiServer({
    config: {
      api_port: apiPort,
      listen_port: 34988,
      mode: {},
      stream: { width: 176, height: 184 },
      switches: [],
    },
    udpSend(host, port, packet) {
      outboundPackets.push({ host, port, packet });
    },
    discoveryRegistry: {
      getStore: () => ({
        getAll: () => [device],
        get: (switchId) => switchId === device.switch_id ? device : null,
      }),
    },
    streamManager: {
      async streamImageToSwitch(switchId, options) {
        imageStreams.push({ switchId, options });
        imageOptions.push(options);
        return { cancelled: false, sequenceId: options.sequenceId };
      },
      cancel() {},
    },
    videoStreamer: {
      stop() {},
      start(switchId, options) {
        videoStreams.push({ switchId, options });
      },
    },
    log: { debug() {}, info() {}, warning() {}, error(message) { assert.fail(message); } },
  });

  api.start();
  try {
    await waitForEndpoint(geekMagicPort);

    const displayLink = await fetch(`http://127.0.0.1:${geekMagicPort}/`, { redirect: 'manual' });
    assert.equal(displayLink.status, 302);
    assert.equal(displayLink.headers.get('location'), `http://127.0.0.1:${apiPort}/`);
    await displayLink.text();

    const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3]);
    const imageForm = new FormData();
    imageForm.append('file', new Blob([png], { type: 'image/png' }), 'dashboard.png');
    const imageUpload = await fetch(`http://127.0.0.1:${geekMagicPort}/doUpload?dir=%2Fimage%2F`, {
      method: 'POST',
      body: imageForm,
    });
    await imageUpload.text();
    const staticResponse = await fetch(
      `http://127.0.0.1:${geekMagicPort}/set?img=%2Fimage%2Fdashboard.png`,
    );
    assert.equal(staticResponse.status, 200);
    await staticResponse.text();
    assert.equal(imageStreams[0].switchId, device.switch_id);
    assert.equal(imageStreams[0].options.remoteHost, device.ip);
    assert.equal(imageStreams[0].options.width, 176);
    const updatedImage = await fetch(
      `http://127.0.0.1:${geekMagicPort}/set?img=%2Fimage%2Fdashboard.png`,
    );
    assert.equal(updatedImage.status, 200);
    await updatedImage.text();
    assert.equal(imageOptions[1].skipSessionReset, true);
    assert.equal(imageOptions[1].sequenceId, imageOptions[0].sequenceId);

    device.current_page = 2;
    const pageRebuiltImage = await fetch(
      `http://127.0.0.1:${geekMagicPort}/set?img=%2Fimage%2Fdashboard.png`,
    );
    assert.equal(pageRebuiltImage.status, 200);
    await pageRebuiltImage.text();
    assert.equal(imageOptions[2].skipSessionReset, false);
    assert.notEqual(imageOptions[2].sequenceId, imageOptions[1].sequenceId);

    const gifForm = new FormData();
    gifForm.append('file', new Blob([Buffer.from('GIF89a-animation')], { type: 'image/gif' }), 'view.gif');
    const animationUpload = await fetch(`http://127.0.0.1:${geekMagicPort}/doUpload?dir=%2Fimage%2F`, {
      method: 'POST',
      body: gifForm,
    });
    await animationUpload.text();
    const animationResponse = await fetch(
      `http://127.0.0.1:${geekMagicPort}/set?img=%2Fimage%2Fview.gif`,
    );
    assert.equal(animationResponse.status, 200);
    await animationResponse.text();
    assert.equal(videoStreams[0].switchId, device.switch_id);
    assert.equal(videoStreams[0].options.audio, false);
    assert.equal(fs.existsSync(videoStreams[0].options.filePath), true);

    const standby = await fetch(`http://127.0.0.1:${geekMagicPort}/set?brt=0`);
    assert.equal(standby.status, 200);
    await standby.text();
    const wake = await fetch(`http://127.0.0.1:${geekMagicPort}/set?brt=64`);
    assert.equal(wake.status, 200);
    await wake.text();
    const activatePackets = outboundPackets.filter(
      ({ packet }) => packet.readUInt8(17) === MessageIds.IdActivate,
    );
    assert.equal(activatePackets.length, 2);
    assert.equal(activatePackets[0].packet.readUInt8(20), 0x02);
    assert.equal(activatePackets[1].packet.readUInt8(20), 0x01);
  } finally {
    api.close();
  }
});

async function getAvailablePort() {
  const probe = net.createServer();
  await new Promise((resolve, reject) => {
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', resolve);
  });
  const { port } = probe.address();
  await new Promise((resolve, reject) => {
    probe.close((err) => (err ? reject(err) : resolve()));
  });
  return port;
}

async function waitForEndpoint(port) {
  const deadline = Date.now() + 3000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/app.json`);
      await response.text();
      if (response.ok) return;
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`GeekMagic endpoint did not start on port ${port}`);
}
