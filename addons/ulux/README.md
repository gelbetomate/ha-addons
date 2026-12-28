# u::Lux UMP Bridge Add-on

The bridge add-on handles transport, device discovery observation, persistent registry management, and provides both HTTP and MQTT APIs for device management.

See the [u::lux feature matrix](../../docs/ulux-feature-matrix.md) for the
UMP-to-Home-Assistant coverage and remaining test cases.

The MQTT, MQTT Discovery, Node-RED, standalone Docker, and bridge UI roadmap
is documented in the [MQTT workplan](../../docs/ulux-mqtt-workplan.md).

---

## Installation

### Prerequisites

- Home Assistant OS or Home Assistant Supervised with Supervisor access (or standalone Docker with `network_mode: host`).
- A u::lux Switch IP on the same local network.
- UDP `34984` (Discovery), `34988` (UMP), and `34980` (Audio) as well as TCP `10700` (Wyoming) reachable.

### Install the Add-on

1. Open **Settings → Add-ons → Add-on Store**.
2. Open the three-dot menu → **Repositories**.
3. Add this repository:

   ```text
   https://github.com/gelbetomate/ha-addons
   ```

4. Install **u::Lux UMP Bridge**.
5. Start the add-on and enable **Start on boot**.
6. Open the bridge interface via **Open Web UI**.

In add-on mode, the UI is reachable via **Open Web UI** (Ingress). In standalone Docker mode, it is available at `http://<docker-host>:8099/`.

### Recommended Initial Configuration

```yaml
switches: []
listen_host: 0.0.0.0
listen_port: 34988
audio_host: 0.0.0.0
audio_port: 34980
audio_target_ip: 192.168.178.10
assist_mic_high_sensitivity: true
sensor_poll_interval_ms: 60000
control_flags: 3204976671
# Optional additional ControlFlags bit for local page-change events.
# Keep 0 until the target hardware has been tested.
page_change_request_flag: 0
timezone: Europe/Berlin
mode:
  ha_events: true
  ha_device_management: true
  mqtt: false
  mqtt_discovery: false
ha:
  ws_url: ws://supervisor/core/websocket
  token: ""
wyoming_port: 10700
wyoming_switch_id: ""
wyoming_name: u::lux Assist Satellite
api_port: 8099
log_level: info
```

UMP fixes the audio UDP port at `0x88A4` (`34980`). Older saved options using
`35000` are normalized to `34980` by the bridge at startup.

`stream.video_ack_timeout_ms` defaults to `150` for explicit video commands.
HTTP snapshot uploads do not wait for per-chunk ACKs, so missing acknowledgements
cannot slow down the snapshot stream.

In Supervisor mode, `SUPERVISOR_TOKEN` is passed into the Node.js process automatically and used for the Home Assistant Core WebSocket connection. A manual long-lived access token is only required outside Supervisor. Never commit tokens. MQTT can be enabled alongside HA events, but does not replace the HA Core WebSocket connection when `mode.ha_events` or `mode.ha_device_management` is enabled.

### Initial Verification

1. Check the add-on log for `HA WebSocket authenticated successfully`.
2. In the bridge UI, run **Discovery → Scan now**.
3. Import the switch into **Registered Devices**.
4. Run **Probe** and verify Frame Version, UMP Device ID, and PageCount.
5. Press a key on the switch and check the registry and Home Assistant events.

The bridge UI is primarily for setup and diagnostics. Live states are handled in Home Assistant via `ulux_sensor`, `ulux_state`, `ulux_event`, `ulux_key`, `ulux_key_action`, `ulux_page`, `ulux_led`, and `ulux_value`.

### Wyoming Assist (optional)

The bridge exposes a Wyoming satellite on TCP port `10700`. Connect it in Home Assistant via **Settings → Devices & Services → Add Integration → Wyoming Protocol**. If you have multiple devices, set `wyoming_switch_id`. For microphone recording, `audio_target_ip` must be the reachable IP address of the HA / add-on host, and `assist_mic_security_id` must match the `MicrophoneSecurityID` configured in your u::lux project. Both options can remain empty for playback-only tests such as the bundled MP3 test. Wyoming uses 22.05 kHz mono PCM and UMP `AudioRecord`/`AudioPlayRemote`.

## What It Does

### Core Responsibilities

- **UMP UDP Listener** (port 34988): Listens for existing UMP device/control traffic
- **Audio UDP Listener** (port 34980 / `0x88A4`): Receives UMP microphone frames and sends UMP audio datagrams
- **Active Discovery** (port 34984): Broadcasts discovery requests and collects u::lux responses
- **Device Discovery**: Observes UDP traffic, extracts device info (MAC, IP, port, name)
- **Persistent Registry** (`/data/registry.json`): Maintains canonical device list that survives restarts
- **Image Streaming**: Converts uploaded base64 PNG/images and FFmpeg video frames to RGB565 and streams via UDP to switches
- **Web UI** (port 8099): Standalone device management interface
- **HTTP API** (`/api/registry/*`): REST endpoints for device CRUD
- **MQTT Integration**: Optional MQTT topics for device management

### GeekMagic HACS compatibility

The bridge can expose each registered u::lux switch as a SmallTV Ultra-compatible
HTTP target for the upstream GeekMagic HACS integration. GeekMagic continues to
render views in Home Assistant and uploads its JPEG/PNG or animated GIF; the
bridge forwards selected images to the u::lux over UMP at the configured stream
resolution.

To enable it, edit a switch in the bridge UI and set a unique **GeekMagic HTTP
Port** (for example, `8101`). Then add a GeekMagic device in Home Assistant with
the bridge host's IP and that port (for example, `192.168.1.20:8101`). Repeat
with a different port for each switch. The endpoint is disabled when the field
is empty. GeekMagic ports must be reachable from Home Assistant and must not
conflict with the bridge API or another service. The bridge add-on uses host
networking; standalone Docker should also use host networking.

The bridge UI's **Bridge URLs** tab lists detected host IPv4 addresses and the
resulting per-device GeekMagic URLs. Because the add-on uses host networking,
the bridge and Home Assistant share the same host network addresses; use an
address reachable from Home Assistant.

Static images are sent when GeekMagic selects them. GIF uploads are decoded by
the existing FFmpeg video streamer and stop when the switch changes UMP page.
GeekMagic View Cycling also stops the current GIF when it selects the next
view; disable cycling or increase its interval to let an animation run longer.
The per-device in-memory image cache is limited to 50 MiB (25 MiB per upload)
and is cleared when the bridge restarts.
Only the custom-image theme is supported. GeekMagic's Active switch maps
brightness zero/restoration to the u::lux standby/wake command; numeric
brightness changes remain unsupported because u::lux has no display-backlight
command.
Opening the GeekMagic device's root link redirects to the bridge UI on its API
port.
This HTTP compatibility endpoint is unauthenticated, like the stock display
firmware, so only enable it on a trusted network.

**Role of `ulux_display`:** GeekMagic handles dashboard rendering and views,
not u::lux sensors, key entities, LED/text/page control, or audio services. The
existing integration can remain installed alongside GeekMagic for those
u::lux-specific functions; installing GeekMagic does not remove its built-in
renderer. See the
[GeekMagic / u::lux migration overview](../../docs/ulux-geekmagic-hacs.md) for
separation details and removal options.

`ulux_display.configure_audio` sends UMP `AudioRecord`/`AudioStop` and
`AudioVolume` messages over UDP `34988`. The recording target IP is carried in
`AudioRecord`; the destination UDP port is the add-on's `audio_port`. UMP
`AudioStop` stops normal playback and recording. The previous experimental
16-byte control frame on UDP `35004` is no longer used.

Audio WebSocket endpoint for the normalized PCM bridge:

```text
ws://<bridge>:8099/api/audio/ws/<switch_id>?mode=receive
ws://<bridge>:8099/api/audio/ws/<switch_id>?mode=send
ws://<bridge>:8099/api/audio/ws/<switch_id>?mode=duplex
```

`receive` starts UMP `AudioRecord` and forwards matching microphone frames as
JSON metadata plus binary 22.05-kHz mono PCM payloads. `send` accepts binary
22.05-kHz mono PCM, sends UMP `AudioPlayRemote` on the first frame, and
transmits 20-ms audio packets on UDP `34980`. Receive mode requires
`audio_target_ip` and `assist_mic_security_id`; send mode does not.

The audio transport is intentionally separate from the UMP control listener.
Currently it uses an unverified experimental 8-byte `SequenceID`/`AMSNetID`
header plus 882 bytes of 22.05-kHz mono PCM (alongside older raw/generic frame
formats). Both `AudioPlayRemote` playback and `AudioRecord` capture over UDP
`34980` are still experimental and have not yet produced verified audio on the
physical u::lux. Wyoming forwards UMP microphone stream ID `1` and sends
speaker output with the matching stream ID and 20-ms pacing.

### What It Does NOT Do

- **Home Assistant config entries**: That's the integration's responsibility
- **Rendering**: PIL rendering happens in the HA integration
- **Entity management**: HA handles entities, services, automations

---

## Features

### Device Registry

The bridge maintains a persistent JSON registry with:

- **Device records**: MAC, name, IP address, UDP port
- **Status tracking**: Online/offline status, last-seen timestamp
- **Linkage metadata**: Home Assistant config entry ID (for cross-referencing)
- **Extensible fields**: Custom metadata for future features

Records are automatically:
- Persisted to disk at `/data/registry.json`
- Merged with discovered devices (UDP traffic)
- Validated on load/save (schema versioning support)

### Discovery Integration

Devices observed on the network are merged into the persistent registry:

1. Switch sends UDP packet (UMP telegram)
2. Bridge extracts MAC, IP, port, device name
3. Record is added/updated in registry
4. Status marked as "online", `last_seen` updated

The registry bridges discovery and configuration — devices don't need to be pre-configured; they're auto-added when first observed.

Serial numbers are only shown when confirmed by configuration or a decoded
protocol field. A MAC-suffix estimate is retained as
`serial_number_candidate` for diagnostics and is not used as the device's
serial number.

### Multiple Access Paths

Manage devices via:

1. **Web UI** (port 8099)
   - Device list with status & timestamps
   - Add device manually (MAC + IP)
   - Edit device details
   - Delete devices
   - Discovery tab: import observed devices in bulk

2. **HTTP API** (`/api/*`)
   - `GET /api/registry/devices` — list all registered devices
   - `GET /api/registry/devices/:switchId` — get one device
   - `POST /api/registry/devices` — create/update a device
   - `PUT /api/registry/devices/:switchId` — update a device
   - `POST /api/registry/import` — bulk import devices
   - `DELETE /api/registry/devices/:switchId` — delete a device
   - `GET /api/discovery/devices` & `POST /api/discovery/scan` — discovery list & active scan
   - `POST /api/display/image/:switchId` — stream a base64 image frame
   - `POST /api/display/video/:switchId` — stream a local video file or network URL
   - `POST /api/display/test-video/:switchId` & `POST /api/display/stream/:switchId/stop` — video test & stream stop
   - `POST /api/switch/:switchId/{page,activate,led,text,value,ump/raw,audio/*}` — switch control & audio
   - `WS /api/audio/ws/:switchId?mode=receive|send|duplex` — bidirectional PCM audio bridge

3. **MQTT Topics** (if enabled)
   - `<base_topic>/registry/add_device` — create/update
   - `<base_topic>/registry/update_device` — update
   - `<base_topic>/registry/delete_device` — delete

---

## Configuration

The bridge is configured via `options.json` in Supervisor. Key options:

```json
{
  "switches": [
    { "name": "Kitchen", "switch_id": "00:11:22:33:44:55", "ip": "192.168.1.100", "port": 34988 }
  ],
  "listen_host": "0.0.0.0",
  "listen_port": 34988,
  "discovery_port": 34984,
  "discovery_interval_ms": 0,
  "mode": {
    "ha_events": true,
    "mqtt": false,
    "mqtt_discovery": false
  },
  "ha": {
    "ws_url": "ws://supervisor/core/websocket",
    "token": ""
  },
  "mqtt": {
    "host": "core-mosquitto",
    "port": 1883,
    "username": "",
    "password": "",
    "base_topic": "ulux"
  },
  "api_port": 8099,
  "log_level": "info"
}
```

### Key Settings

- **`ha.token`**: Optional explicit Core token; Supervisor uses `SUPERVISOR_TOKEN` automatically
  - Required only outside the normal Supervisor environment

- **`switches`**: Pre-configured switches (optional)
  - Used for backwards compatibility
  - Auto-populated into registry on startup if not already present
  - Discovery will add/update additional switches as they're observed

- **`discovery_port`**: UDP port used by the u::lux configuration discovery protocol (default `34984`)
- **`listen_port`**: UDP port used for normal UMP traffic and image streaming (default `34988`)
- **`discovery_interval_ms`**: Optional recurring discovery interval in milliseconds (default `0`, disabled). Use a positive value for testing.

- **`mode.mqtt`**: Enable/disable MQTT integration (default: false)
  - If enabled, devices can be managed via MQTT topics
- **`mode.mqtt_discovery`**: Publish Home Assistant MQTT Discovery entities (default: false)
  - Use this only instead of automatic HACS device creation for the same switches.
  - Publishes IP, serial number, and protocol ID sensors.

MQTT remains an optional parallel interface for Node-RED and other external systems. When `mode.mqtt_discovery` is used, deduplication with `ulux_display` (`linked_entry_id`) is planned so switches linked to `ulux_display` are not duplicated.

The **MQTT** tab in the bridge UI can update and persist the HA/MQTT mode flags and broker credentials. Add-on mode persists to `/data/options.json`; standalone mode uses `options.json`. Supported operating modes are HA-only, MQTT-only, and parallel operation.

### Standalone Docker

In the `addons/ulux` directory:

```powershell
Copy-Item options.example.json options.json
# Edit options.json (switch IPs, MQTT settings, HA URL/token, audio_target_ip)
docker compose up -d --build
docker compose logs -f ulux-bridge
```

The bridge UI will then be reachable at `http://<docker-host>:8099/`. Do not remove `network_mode: host` from `docker-compose.yml`, because u::lux discovery and UMP rely on UDP broadcasts and host networking.

### Minimal Configuration Profiles

Use one of these profiles in the add-on configuration editor.

#### Profile A: HA Integration + Bridge UI (recommended)

Use this if you manage devices via the bridge UI and Home Assistant integration, without MQTT.

```json
{
  "switches": [],
  "listen_host": "0.0.0.0",
  "listen_port": 34988,
  "control_flags": 3204976671,
  "mode": {
    "ha_events": true,
    "ha_device_management": true,
    "mqtt": false,
    "mqtt_discovery": false
  },
  "ha": {
    "ws_url": "ws://supervisor/core/websocket",
    "token": ""
  },
  "mqtt": {
    "host": "core-mosquitto",
    "port": 1883,
    "username": "",
    "password": "",
    "base_topic": "ulux"
  },
  "stream": {
    "width": 176,
    "height": 184,
    "actor_id": 1,
    "lines_per_packet": 4,
    "inter_packet_delay_ms": 1,
    "max_fps": 10
  },
  "api_port": 8099,
  "log_level": "info"
}
```

Notes:
- `mode.ha_events: true` is recommended when using the `ulux_display` HA integration so `ulux_page`, `ulux_sensor`, `ulux_event`, `ulux_key`, and `ulux_led` arrive immediately.
- Legacy `86x90` single-tile stream settings are automatically migrated to `176x184` full-screen on startup.
- `switches` can stay empty; devices are managed via the persistent registry and discovery.

#### Profile B: HA Integration + MQTT Commands/Events

Use this when you also want MQTT topics for commands and registry management.

```json
{
  "switches": [
    {
      "name": "Living Room",
      "switch_id": "00:11:22:33:44:55",
      "ip": "192.168.1.100",
      "port": 34988
    }
  ],
  "listen_host": "0.0.0.0",
  "listen_port": 34988,
  "control_flags": 3204976671,
  "mode": {
    "ha_events": true,
    "ha_device_management": true,
    "mqtt": true,
    "mqtt_discovery": false
  },
  "ha": {
    "ws_url": "ws://supervisor/core/websocket",
    "token": ""
  },
  "mqtt": {
    "host": "core-mosquitto",
    "port": 1883,
    "username": "",
    "password": "",
    "base_topic": "ulux"
  },
  "stream": {
    "width": 176,
    "height": 184,
    "actor_id": 1,
    "lines_per_packet": 4,
    "inter_packet_delay_ms": 1,
    "max_fps": 10
  },
  "api_port": 8099,
  "log_level": "info"
}
```

Notes:
- Per-switch MQTT command topics (`<base_topic>/<device_key>/cmd/...`) use the device's `serial_number` (or `serial_number_candidate`, falling back to `unresolved`).
- If your broker requires auth, set `mqtt.username` and `mqtt.password`.

---

## Web UI

Visit **http://homeassistant.local:8099** (or your bridge IP) to access the device registry UI.

### Devices Tab

- **Device list**: Shows all registered devices with status, IP, port
- **Page navigation**: Use the up/down arrows to change pages without entering
  an index
- **Status badges**: Green (online), red (offline), gray (unknown)
- **Add Device**: Register a device manually by MAC and IP
- **Edit**: Modify device name, IP, or port
- **Delete**: Remove a device
- **Bulk import**: (See Discovery tab)

### Discovery Tab

- **Discovered devices**: Shows devices observed on UDP traffic
- **Multi-select**: Click cards to select multiple devices
- **Import Selected**: Add checked devices to registry
- **Import All**: Bulk import all discovered devices
- **Auto-refresh**: Updates every 5 seconds

---

## HTTP API Reference

### List all devices

```bash
GET /api/registry/devices
```

Response:
```json
{
  "devices": [
    {
      "switch_id": "00:11:22:33:44:55",
      "name": "Kitchen Display",
      "ip": "192.168.1.100",
      "port": 34988,
      "online_status": "online",
      "last_seen": "2026-05-08T19:42:03.123Z",
      "discovered_at": "2026-05-08T19:41:00.000Z",
      "created_at": "2026-05-08T19:41:00.000Z",
      "linked_entry_id": "abc123def456",
      "metadata": {}
    }
  ]
}
```

### Get a single device

```bash
GET /api/registry/devices/00:11:22:33:44:55
```

### Create or update a device

```bash
POST /api/registry/devices
Content-Type: application/json

{
  "switch_id": "00:11:22:33:44:55",
  "name": "Kitchen Display",
  "ip": "192.168.1.100",
  "port": 34988
}
```

Response: `201 Created` with device record, or `400 Bad Request` on validation error.

### Update device details

```bash
PUT /api/registry/devices/00:11:22:33:44:55
Content-Type: application/json

{
  "name": "Kitchen Display",
  "ip": "192.168.1.101",
  "port": 50001
}
```

### Delete a device

```bash
DELETE /api/registry/devices/00:11:22:33:44:55
```

Response: `200 OK` with `{ "ok": true, "bridge_deleted": true, ... }` on success, or `404 Not Found`.

---

## Standalone video streaming

The bridge can stream video without Home Assistant. The Devices tab contains a
**Centaur MPG** button for the bundled test video and a **Big Buck Bunny +
Audio** button for the Wikimedia Commons test clip. The generic HTTP endpoint
accepts a local file path or a network URL and converts it with FFmpeg:

```bash
curl -X POST http://BRIDGE:8099/api/display/video/00:11:22:33:44:55 \
  -H "Content-Type: application/json" \
  -d '{"source":"http://camera.local/live.mjpeg","loop":true}'
```

The same streamer is available through MQTT:

```bash
mosquitto_pub -t ulux/00:11:22:33:44:55/cmd/display/video -m '{
  "source": "/app/assets/centaur_1.mpg",
  "loop": true,
  "page_index": 0
}'
```

`source` may be a bridge-local file path or an FFmpeg-supported network URL.
HA is not involved in either path. Set `"realtime": true` for a finite remote
file to make FFmpeg pace input according to its timestamps; live network
streams should leave this unset. If the source contains an audio track and
the audio transport is available, the bridge sends UMP `AudioPlayRemote` first
and then raw 22.05 kHz mono PCM frames (882 bytes every 20 ms) through UDP
34980. Set `"audio": false` to disable that.

The device registry has separate **Play MP3**, **Play Radio**, and **Stop audio**
buttons. The MP3 test clip is bundled in the add-on. Configure the radio URL
and test-video URL in the **Media** tab; saved URLs persist in the add-on
options. The video button uses the configured URL instead of a fixed Wikimedia
address. No extra u::lux settings are required.

The HA `media_player` also accepts direct HTTP(S) audio URLs. For a finite
remote file, set `extra: { realtime: true }` in the `media_player.play_media`
action; live radio URLs use the default unpaced input.

Arbitrary audio URLs can also be played through the HTTP API:

```bash
curl -X POST http://BRIDGE:8099/api/switch/SWITCH_ID/audio/stream \
  -H "Content-Type: application/json" \
  -d '{"source":"https://stream.technolovers.fm/house"}'

curl -X POST http://BRIDGE:8099/api/switch/SWITCH_ID/audio/stop \
  -H "Content-Type: application/json" \
  -d '{}'
```

Local audio files must be available inside the add-on container and are paced
to their playback duration. Live URLs are read in real time; for a finite
remote file, pass `"realtime": true` in the API request to pace playback.

The **Big Buck Bunny + Audio** button streams the [Wikimedia Commons source
file](https://commons.wikimedia.org/wiki/File:Big_buck_bunny_720p_5mb.webm)
directly; it is not bundled with the add-on. The file is licensed under
[CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). The Commons
file page lists Sahilgrewalhere as its uploader. The remote file loops within
FFmpeg so its audio/video pipeline is not restarted at each loop boundary.

Video is sampled to `stream.max_fps` (default `10`) before transmission so
frames the display cannot consume are dropped rather than queued and played
back in slow motion. `stream.inter_frame_delay_ms` defaults to `0`; raising it
intentionally slows playback further. The default `stream.inter_packet_delay_ms`
is `1` ms to fit the 46 line-packets per full-screen frame into the video-frame
interval.

### Current device-test status

The current full-screen defaults are 176x184 pixels, four image lines per UMP
packet, 10 fps and a 1 ms packet delay. File playback keeps one UMP video
session and sequence ID open across frames, requests packet acknowledgements
but does not wait for them, and sends all 184 lines in 46 packets per frame.

The last timed device report was about 14 seconds for a 13-second source. The
first playback showed strongly shifted lines; the following loop had
noticeably less judder. Current playback is considered satisfactory overall.
The timed report was made with the preceding 9 fps setting; the current 10 fps
default has not been separately timed in the log.

The audio-only streaming route (`Play MP3`, `Play Radio`, `media_player`,
Wyoming speaker) and `AudioRecord` paths use UMP `0x99`/`0x9A` on UDP `34988`
plus UDP `34980` PCM packets, but neither remote audio playback nor microphone
recording has produced verified audio on the physical u::lux yet.

---

## MQTT Topics

(Requires `"mqtt": { ... }` config and `mode.mqtt: true`)

### Add/update device

```bash
mosquitto_pub -t ulux/registry/add_device -m '{
  "switch_id": "00:11:22:33:44:55",
  "name": "Living Room",
  "ip": "192.168.1.100",
  "port": 34988
}'
```

### Switch command topics

Subscribed wildcard: `<base_topic>/+/cmd/#` (where the device key is `serial_number`, `serial_number_candidate`, or `unresolved`).

Supported command suffixes:
- `display/image` (and `video` alias) — single image frame (`url`, `base64`, `path`, or `solid_color`)
- `display/video` — continuous FFmpeg file/network video stream
- `page` / `set_page` — set active page index
- `activate` / `set_active` — display wake / standby
- `set_led` — set up to four LED slots (`{"actor_id": 10, "leds": [...]}`)
- `text` / `set_text` — text overlay
- `value` — actor `edit_value` / `real_values`
- `audio/play` / `play_sound`, `audio/stop` / `stop_audio`, `audio/volume` / `set_volume`
- `audio/record/start`, `audio/record/stop`
- `raw` — raw hex UMP payload

### Update device

```bash
mosquitto_pub -t ulux/registry/update_device -m '{
  "switch_id": "00:11:22:33:44:55",
  "name": "Living Room Display"
}'
```

### Delete device

```bash
mosquitto_pub -t ulux/registry/delete_device -m '{"switch_id": "00:11:22:33:44:55"}'
```

---

## Persistence & Restarts

- Registry is saved to `/data/registry.json` (Supervisor persistent storage)
- Saved automatically on changes (debounced)
- Saved on graceful shutdown (SIGTERM)
- Loaded automatically on startup
- If load fails, bridge starts with empty registry (logs warning)
- Pre-configured switches (from `options.json`) are auto-added on startup

---

## Integration with u::lux Display

The HA integration consumes the bridge registry:

1. **Config Flow**: Pulls device list from `/api/registry/devices`
2. **Discovery**: Also considers devices from `/api/discovery/devices` (ephemeral discovery)
3. **Auto-Registration**: When user adds device in HA, it's registered in bridge registry
4. **Rendering**: Integration renders frames and POSTs to `/api/display/image/:switchId`

---

## Logs & Debugging

Check bridge logs in **Settings → Add-ons → u::Lux UMP Bridge → Logs**.

Key log messages:

- `Registry loaded: N devices` — startup successful
- `Switch not yet discovered by bridge` — device added manually but not on network yet
- `MQTT registry command received: action=add_device` — device added via MQTT
- `Bridge shutting down, saving registry` — graceful shutdown

### Audio Diagnostics (`0x99` / `0x9A` and UDP `34980`)

Set `log_level: debug` in the add-on configuration to diagnose why remote playback (`AudioPlayRemote`) or microphone recording (`AudioRecord`) does not yet produce audio on a switch:

1. **Test remote playback (`Play Radio` / `Play MP3`):**
   - Check the log for `Sent UMP AudioPlayRemote ... txHex=` (confirms the `0x99` control telegram on UDP `34988` and its exact bytes).
   - Check for `First outbound audio UDP packet sent to <ip>:34980 (890 bytes, head=...)` (confirms outbound PCM datagrams on UDP `34980`).
   - Watch `ID-State` log lines for `audioActive=true` (and watch whether the switch opens its audio page after ~3 seconds on a continuous stream like `Play Radio`).
   - Check `Stopped outbound audio stream ... (packetsSent=..., discardedBytes=...)` on short clips to see whether buffered audio remained unsent when `AudioStop` fired.
2. **Test microphone recording (`AudioRecord`):**
   - Configure `audio_target_ip` (reachable host IPv4) and `assist_mic_security_id` (matching `u::LuxConfig`), then trigger `ulux_display.configure_audio` (`mic_on: true`) or push-to-talk.
   - Check the log for `Sent UMP AudioRecord ...` and `Audio UDP socket bound on 0.0.0.0:34980`. The recording log omits the microphone security ID.
   - Look for `Audio packet #1 from <switch-ip>:<port> (<N> bytes, head=...)` or `Invalid audio packet ... (<N> bytes, head=...)` — this directly reveals whether the switch sends packets on UDP `34980` and exposes their exact length and header bytes.
3. **Packet capture fallback:**
   - If `0x99`/`0x9A` shows no `audioActive=true` and no inbound UDP `34980` packets, capture `udp.port == 34988 || udp.port == 34980` while running the official u::lux tool to compare control flags and frame headers.
