# u::Lux Display Integration

This Home Assistant integration renders dashboards for u::lux Switch IP devices and streams them through the u::Lux UMP Bridge add-on.

The supported u::lux feature comparison is documented in
[ulux-feature-matrix.md](../../docs/ulux-feature-matrix.md).

GeekMagic HACS can complement the built-in Pillow renderer or take over its
dashboard views, but it does not replace this integration's u::lux entities and
hardware services. See the
[GeekMagic migration overview](../../docs/ulux-geekmagic-hacs.md) to decide
whether `ulux_display` should remain installed.

An example for controlling all four LEDs via a Home Assistant action and MQTT
is available in [ulux-mqtt-workplan.md](../../docs/ulux-mqtt-workplan.md).

An optional digitalSTROM/u::lux concept comparison note may also be kept locally under `docs/external/` (not tracked in Git).

---

## What It Does

### Rendering

- **PIL-based rendering**: Renders dashboard images using Python Imaging Library
- **Layouts**: Grid, hero, sidebar, split, and custom layouts
- **Widgets**: Cards for entity state, climate, media, camera, charts, gauges, weather, and more
- **Themes**: Configurable colors, fonts, spacing, and effects
- **Responsive**: Adapts to different display sizes

### Home Assistant Integration

- **Config entries**: One entry per u::lux Switch device
- **Entities**: Media player (`media_player`), status & UMP sensors (`sensor`), key/state binary sensors (`binary_sensor`), active & view-cycling switches (`switch`), refresh/screen buttons (`button`), interval & stream rate/page controls (`number`), display view selector (`select`), and display preview (`image`)
- **UMP sensors**: Temperature, humidity, CO2, VOC, illuminance, motion, proximity, audio, and display state
- **Services**: Render display, cycle views, refresh, navigate, play sound, set
  volume/page/active state, control LEDs, and show text overlays
- **Device linking**: Devices appear in HA Device Registry

### Bridge Communication

- **Config Flow**: Discovers devices from bridge persistent registry
- **Auto-Registration**: Registers devices in bridge when created in HA
- **Rendering Delegation**: Renders frames and POSTs to bridge for streaming
- **Status Tracking**: Checks bridge connectivity on startup
- **Event-driven UMP data**: Applies bridge `ulux_sensor` and `ulux_event` notifications immediately; the bridge must have `mode.ha_events` enabled.

### u::lux Page Streaming

The `Stream Page` number entity selects a physical u::lux page that should show
the configured Pillow-rendered view. Set it to `0` to disable page-bound
streaming. The `Stream Refresh Rate` entity limits image updates between `0.1`
and `5` frames per second. The bridge must publish `ulux_page` events, so its
`mode.ha_events` option must be enabled.

This is a rate-limited sequence of rendered images for sensor dashboards,
camera snapshots, clocks, and status views; it is not a conventional video
codec stream. The existing Pillow renderer remains unchanged.

---

## Confirmed control services

The integration registers these device services (defined in [services.yaml](services.yaml)):

- `ulux_display.notify` — show a temporary notification overlay on the display
- `ulux_display.configure_audio` — configure UMP microphone recording and speaker volume
- `ulux_display.play_sound` — play a sound stored on the switch
- `ulux_display.set_volume` — set master volume `0..100`
- `ulux_display.set_page` — select a physical page (zero-based `page_index`)
- `ulux_display.set_active` — wake the display or put it into standby
- `ulux_display.start_video_test` — start the animated color-bar video test on the configured stream page
- `ulux_display.stop_video_test` — stop the animated video test
- `ulux_display.set_led` — set up to four switch LEDs (`actor_id` and `leds` JSON list with color/blink/override)
- `ulux_display.set_text` — set or remove a text overlay (`actor_id`, `text_id`, `text`, `visible`, `remove`)

Physical key edges remain available as `ulux_key`. In addition, the bridge
fires `ulux_key_action` with `hit`, `make`, or `break` and
`press_duration_ms`.

The `media_player` entity accepts `sound://<index>` for sounds stored on the
switch and direct HTTP(S) audio URLs. For a finite remote audio file, set
`extra: { realtime: true }` in the `media_player.play_media` action so the
bridge paces FFmpeg input; live radio URLs default to unpaced input. The bridge
fetches and transmits the selected source. HA `media-source://` IDs and actual
playback status feedback are not yet supported, and remote audio playback
(`AudioPlayRemote` / UDP `34980`) is experimental and does not yet produce verified
audio on the physical u::lux.

## Installation

See the [integration changelog](CHANGELOG.md) for version history.

**Prerequisites**: u::Lux UMP Bridge add-on must be installed and running first.

### Step 1: Install via Marketplace (formerly HACS)

On Home Assistant 2026.11 and newer, open **Settings → Marketplace**. On older
versions, open **HACS** instead.

1. Open **Marketplace/HACS → Custom repositories**
2. Add `https://github.com/gelbetomate/ha-addons` (type: Integration)
3. Find **u::lux Display** and install it
4. **Restart Home Assistant**

For transport testing, enable **Stream video test** in the integration options.
When the configured Stream Page becomes active, the bridge sends an animated
color-bar test pattern with a changing frame. The same test can be started
manually with the `ulux_display.start_video_test` service and stopped with
`ulux_display.stop_video_test`.

### Step 2: Prepare the bridge

1. Confirm that the **u::Lux UMP Bridge** add-on is running.
2. Enable `mode.ha_events: true` in the add-on configuration.
3. Confirm the bridge log contains `HA WebSocket authenticated successfully`.
4. Run **Discovery → Scan now** in the bridge UI and import the switch into **Registered Devices**.

### Step 3: Add Integration

1. Go to **Settings → Devices & Services → Add Integration**.
2. Search for **u::lux Display**.
3. Enter the bridge URL, normally `http://localhost:8099` or `http://<home-assistant-ip>:8099`.
4. Choose setup method:
   - **Discover**: Lists devices from bridge registry (recommended)
   - **Manual**: Enter switch MAC and IP manually
5. Select the device and configure its name.
6. Finish setup and reload Home Assistant if new entities do not appear.

### Step 4: Verify live data

The integration creates sensors, binary sensors, buttons, numbers, display
selection, and a media player. UMP events are consumed immediately when the
bridge publishes `ulux_sensor`, `ulux_event`, `ulux_key`, and `ulux_led`.

---

## Configuration

### Setup Method: Discovery

The config flow will:

1. Connect to the bridge at `http://localhost:8099` (default)
2. Fetch device list from `/api/registry/devices`
3. Display discovered devices for selection
4. Auto-fill device IP and port from registry

**Requirements**:
- Bridge must be running
- Bridge must be accessible at the configured URL
- Device must be registered in the bridge registry

### Setup Method: Manual

If discovery doesn't find your device:

1. Enter the **Switch ID** (MAC address, format: `XX:XX:XX:XX:XX:XX`)
2. Enter the **IP address** of the switch on your network
3. Optionally set a display **name**
4. Device is auto-registered in the bridge

---

## Troubleshooting

### Device not found in discovery

**Causes**:
- Bridge is not running
- Bridge URL is incorrect
- Device not registered in bridge

**Solutions**:
1. Check bridge is running: **Settings → Add-ons → u::Lux UMP Bridge → Info**
2. Verify bridge URL in HA config flow (default: `http://localhost:8099`)
3. Register device manually:
   - Visit bridge web UI: `http://homeassistant.local:8099`
   - Use "Add Device" button, enter MAC and IP
   - Restart HA config flow

### "Bridge API returned HTTP 404" errors

**Cause**: Device is registered in HA but not yet discovered by the bridge.

**Solutions**:
1. Power on the u::lux device
2. Trigger a key event (press a button on the device)
3. Wait for the bridge to see it on the network (10-30 seconds)
4. Logs should show: `Switch not yet discovered by bridge — device will be sent once discovered`

### Preview images too small or missing

**Cause**: Font files not installed.

**Solutions**:
1. See [fonts README](fonts/README.md)
2. Ensure font files are present in `custom_components/ulux_display/fonts/`
3. Restart Home Assistant

### "Cannot reach the u::lux bridge URL"

**Cause**: Integration can't connect to bridge.

**Solutions**:
1. Ensure bridge is running: **Settings → Add-ons → u::Lux UMP Bridge**
2. Check network connectivity between HA and bridge
3. Try accessing bridge UI directly: `http://<bridge-ip>:8099`
4. Check bridge logs for errors

---

## Features

### Displays (Config Entries)

Each config entry represents one u::lux Switch:

- **Friendly name**: Customizable display name
- **Status entity**: Binary sensor showing if rendering is active
- **Services**: Render custom frames, cycle displays, refresh
- **Automatic rendering**: Renders on-demand when assigned views change

### Views (Dashboards)

Each display can have multiple views:

- **Layouts**: Choose from grid, hero, sidebar, split, or custom
- **Widgets**: Add entity cards, climate controls, media players, cameras, charts, weather, etc.
- **Styling**: Per-widget and global theme configuration
- **Cycling**: Automatic view rotation (configurable interval)

### Rendering

- **Real-time**: Renders on config change or manual refresh
- **Efficient**: Only renders changed views
- **High-quality**: 2× supersampling (renders at 2× resolution, downscales)
- **RGB565**: Output optimized for u::lux hardware

---

## Service Examples

### Set LEDs

```yaml
action: ulux_display.set_led
data:
  device_id: YOUR_HA_DEVICE_ID
  actor_id: 10
  leds: '[{"color":1,"blinkMode":0,"override":true},{"color":2,"blinkMode":0,"override":true},{"color":4,"blinkMode":0,"override":true},{"color":7,"blinkMode":0,"override":true}]'
```

### Show Notification

```yaml
action: ulux_display.notify
data:
  device_id: YOUR_HA_DEVICE_ID
  message: "Front door opened"
  icon: "mdi:door-open"
  duration: 10
```

---

## Widgets & Layouts

Views are configured visually in the Home Assistant sidebar panel (**u::lux Display**) and rendered at `176×184` pixels:

- **Layouts**: Grid (`2×2`, `2×3`, `3×2`, `3×3`), Hero / Simple Hero / Corner Hero (`TL`/`TR`/`BL`/`BR`), Sidebar (`left`/`right`), Split (`H`/`V`, `1:2`/`2:1`, 3-column/3-row), and Fullscreen
- **Widgets**: `camera`, `clock`, `entity`, `media`, `chart`, `text`, `gauge`, `progress`, `multi_progress`, `status`, `status_list`, and `weather` (plus `candlestick` and `datetime` helpers)
- **Themes**: `watchos`, `standby`, `night`, `classic`, `minimal`, `neon`, `retro`, `soft`, `light`, `ocean`, `sunset`, `forest`, `candy`, `blueprint`, `ink`, `aurora`, and `brutal`

---

## Bridge API Used

The integration uses the bridge HTTP API:

- `GET /api/registry/devices` — List registered devices
- `GET /api/registry/devices/:switchId` — Get device details
- `POST /api/registry/devices` & `PUT /api/registry/devices/:switchId` — Register or update a device
- `POST /api/registry/devices/:switchId/link` & `/unlink` — Link or unlink HA config entry IDs
- `GET /api/registry/pending-deletions` & `DELETE /api/registry/pending-deletions/:switchId` — Sync bridge-triggered deletions
- `POST /api/display/image/:switchId` — Stream rendered PNG frame
- `POST /api/display/test-video/:switchId` & `POST /api/display/stream/:switchId/stop` — Control animated transport tests
- `POST /api/switch/:switchId/{page,activate,led,text,audio/play,audio/stop,audio/volume,audio/stream,audio/config}` — Control switch hardware

---

## Architecture Notes

The integration is **registry-backed**:

1. **Source of truth**: Bridge persistent registry (`/data/registry.json`)
2. **Config entries**: HA creates entries for selected devices
3. **No duplication**: HA doesn't maintain a second device list
4. **Auto-sync**: New devices in HA are registered in bridge
5. **Status tracking**: Online status from bridge feeds into HA

This design allows the bridge to work standalone (with its own UI) while HA provides Home Assistant-specific features (entities, automations, services).

---

## Advanced Configuration

### Custom Bridge URL

If the bridge is not at `http://localhost:8099`, set it during setup:

- Discovery step: Enter bridge URL before selecting device
- Manual step: Enter bridge URL before entering MAC

### Bundled Fonts

The renderer loads `DejaVuSans.ttf`, `DejaVuSans-Bold.ttf`, and `materialdesignicons-webfont.ttf` from `custom_components/ulux_display/fonts/`. See [fonts/README.md](fonts/README.md) for details.

### Building from Source

Frontend is built with TypeScript + Vite:

```bash
cd custom_components/ulux_display/frontend
npm install
npm run build
```

Output: `dist/ulux-display-panel.js`

---

## Support

Open an issue at <https://github.com/gelbetomate/ha-addons/issues>
