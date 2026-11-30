# u::Lux UMP Bridge Add-on

The bridge add-on handles transport, device discovery observation, persistent registry management, and provides both HTTP and MQTT APIs for device management.

See the [u::lux feature matrix](../../docs/ulux-feature-matrix.md) for the
UMP-to-Home-Assistant coverage and remaining test cases.

The MQTT, MQTT Discovery, Node-RED, standalone Docker, and bridge UI roadmap
is documented in the [MQTT workplan](../../docs/ulux-mqtt-workplan.md).

---

## Installation

### Voraussetzungen

- Home Assistant OS oder Home Assistant Supervised mit Supervisor-Zugriff.
- Ein u::lux Switch IP im selben lokalen Netzwerk.
- UDP `34984` (Discovery), `34988` (UMP) und `34980` (Audio) sowie TCP
  `10700` (Wyoming) erreichbar.

### Add-on installieren

1. **Einstellungen → Add-ons → Add-on Store** öffnen.
2. Drei-Punkte-Menü → **Repositories** auswählen.
3. Dieses Repository hinzufügen:

   ```text
   https://github.com/gelbetomate/ha-addons
   ```

4. **u::Lux UMP Bridge** installieren.
5. Add-on starten und **Beim Start starten** aktivieren.
6. Über **Open Web UI** die Bridge-Oberfläche öffnen.

Die Oberfläche ist im Add-on-Modus über **Open Web UI** erreichbar. Bei einem
Standalone-Docker ist sie unter `http://<docker-host>:8099/` erreichbar.

### Empfohlene Erstkonfiguration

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

Im Supervisor-Betrieb wird `SUPERVISOR_TOKEN` automatisch in den Node-Prozess
übernommen und für den Home-Assistant-Core-WebSocket-Proxy verwendet. Ein
manueller Long-Lived Access Token ist nur außerhalb des Supervisor-Kontexts
nötig. Tokens niemals committen. MQTT kann zusätzlich aktiviert werden, ersetzt
aber nicht die HA-Core-WebSocket-Verbindung.

### Erstprüfung

1. Im Add-on-Log `HA WebSocket authenticated successfully` prüfen.
2. In der Bridge-UI **Discovery → Scan now** ausführen.
3. Das Gerät in **Registered Devices** importieren.
4. **Probe** ausführen und Frame-Version, UMP Device ID und PageCount prüfen.
5. Eine Taste drücken und die Registry-/HA-Ereignisse kontrollieren.

Die Bridge-UI dient hauptsächlich Einrichtung und Diagnose. Live-Zustände
werden in Home Assistant über `ulux_sensor`, `ulux_event`, `ulux_key` und
`ulux_led` verarbeitet.

### Wyoming Assist (optional)

Die Bridge stellt Wyoming auf TCP-Port `10700` bereit. In Home Assistant über
**Einstellungen → Geräte & Dienste → Integration hinzufügen → Wyoming Protocol**
verbinden. Bei mehreren Geräten `wyoming_switch_id` setzen. Für
Mikrofonaufnahme muss `audio_target_ip` die im Netzwerk erreichbare IP des
HA-/Add-on-Hosts sein. `assist_mic_security_id` ist ebenfalls nur dafür nötig;
setze sie dann exakt auf die im u::lux-Projekt konfigurierte
MicrophoneSecurityID. Beide Optionen können für Wiedergabe-Tests wie den
mitgelieferten MP3-Test leer bleiben. Wyoming verwendet 22.05-kHz-Mono-PCM und
UMP `AudioRecord`/`AudioPlayRemote`.

## What It Does

### Core Responsibilities

- **UMP UDP Listener** (port 34988): Listens for existing UMP device/control traffic
- **Audio UDP Listener** (port 34980 / `0x88A4`): Receives UMP microphone frames and sends UMP audio datagrams
- **Active Discovery** (port 34984): Broadcasts discovery requests and collects u::lux responses
- **Device Discovery**: Observes UDP traffic, extracts device info (MAC, IP, port, name)
- **Persistent Registry** (`/data/registry.json`): Maintains canonical device list that survives restarts
- **Image Streaming**: Encodes PIL images and streams via UDP to switches
- **Web UI** (port 8099): Standalone device management interface
- **HTTP API** (`/api/registry/*`): REST endpoints for device CRUD
- **MQTT Integration**: Optional MQTT topics for device management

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

`receive` starts UMP `AudioRecord` and sends matching microphone frames as JSON
metadata plus binary 22.05-kHz mono PCM payloads. `send` accepts binary
22.05-kHz mono PCM, starts UMP `AudioPlayRemote` on the first frame, and sends
882-byte UMP audio packets every 20 ms. Receive mode requires
`audio_target_ip` and `assist_mic_security_id`; send mode does not.

The audio transport is intentionally separate from the UMP control listener.
It decodes UMP audio datagrams (8-byte stream/AMSNetID header plus 882 bytes of
22.05-kHz mono PCM) as well as the older raw/generic frame formats. Wyoming
forwards only UMP microphone stream ID `1`; speaker output uses the matching
UMP stream ID and 20-ms packet pacing.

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

2. **HTTP API** (`/api/registry/*`)
   - `GET /api/registry/devices` — list all
   - `GET /api/registry/devices/:switchId` — get one
   - `POST /api/registry/devices` — create/update
   - `PUT /api/registry/devices/:switchId` — update
   - `DELETE /api/registry/devices/:switchId` — delete
   - `POST /api/display/video/:switchId` — stream a local video file or network URL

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
    { "name": "Kitchen", "switch_id": "00:11:22:33:44:55", "ip": "192.168.1.100", "port": 50000 }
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

MQTT bleibt dabei eine zusätzliche Schnittstelle für Node-RED und andere
Systeme. Die geplante Discovery-Deduplizierung unterdrückt MQTT-Geräte, wenn
ein Switch bereits über `ulux_display` mit Home Assistant verknüpft ist.

Der MQTT-Reiter der Bridge-Oberfläche kann die HA-/MQTT-Modi und Brokerdaten
ändern und persistent speichern. Im Add-on-Modus wird `/data/options.json`
verwendet, im Standalone-Modus `options.json`. Mögliche Modi sind HA-only,
MQTT-only und Parallelbetrieb.

### Standalone Docker

Im Verzeichnis `addons/ulux`:

```powershell
Copy-Item options.example.json options.json
# options.json anpassen
docker compose up -d --build
docker compose logs -f ulux-bridge
```

Die Bridge-Oberfläche ist anschließend unter
`http://<docker-host>:8099/` verfügbar. `network_mode: host` darf in
`docker-compose.yml` nicht entfernt werden, da u::lux Discovery und UMP UDP
verwenden.

### Minimal Configuration Profiles

Use one of these profiles in the add-on configuration editor.

#### Profile A: HA Integration + Bridge UI (recommended)

Use this if you manage devices via the bridge UI and Home Assistant integration, without MQTT.

```json
{
  "switches": [],
  "listen_host": "0.0.0.0",
  "listen_port": 34988,
  "control_flags": 0,
  "mode": {
    "ha_events": false,
    "mqtt": false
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
    "width": 86,
    "height": 90,
    "lines_per_packet": 4,
    "inter_packet_delay_ms": 5
  },
  "api_port": 8099,
  "log_level": "info"
}
```

Notes:
- `ha_events` is optional and can stay `false` unless you explicitly need `ulux_event`/`ulux_raw` events in HA.
- `switches` can stay empty; devices are managed via persistent registry and discovery.

#### Profile B: HA Integration + MQTT Commands/Events

Use this when you also want MQTT topics for commands and registry management.

```json
{
  "switches": [
    {
      "name": "Living Room",
      "switch_id": "00:11:22:33:44:55",
      "ip": "192.168.1.100",
      "port": 50000
    }
  ],
  "listen_host": "0.0.0.0",
  "listen_port": 34988,
  "control_flags": 0,
  "mode": {
    "ha_events": false,
    "mqtt": true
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
    "width": 86,
    "height": 90,
    "lines_per_packet": 4,
    "inter_packet_delay_ms": 5
  },
  "api_port": 8099,
  "log_level": "info"
}
```

Notes:
- `switches` is strongly recommended for MQTT command topics (`<base_topic>/<switch_id>/cmd/...`).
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
      "port": 50000,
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
  "port": 50000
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

Response: `204 No Content` on success, or `404 Not Found`.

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

The audio-only streaming route and video-audio conversion path are implemented,
but remote-stream playback on the u::lux has not yet been verified on-device.

---

## MQTT Topics

(Requires `"mqtt": { ... }` config and `mode.mqtt: true`)

### Add/update device

```bash
mosquitto_pub -t ulux/registry/add_device -m '{
  "switch_id": "00:11:22:33:44:55",
  "name": "Living Room",
  "ip": "192.168.1.100",
  "port": 50000
}'
```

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
