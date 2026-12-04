# u::Lux Switch Registry API

This document defines the device registry and discovery API used by the u::lux Supervisor add-on and the `ulux_display` Home Assistant integration.

## Design goals

- Keep the UMP bridge as the transport layer only.
- Maintain a persistent canonical switch registry in the Supervisor add-on.
- Allow the HACS integration to read the registry and instantiate entities.
- Allow the Supervisor UI to create, update, and remove registry entries.
- Keep bridge-discovered devices in sync with configured devices.

## Terms

- **Bridge**: the u::Lux UMP Bridge add-on. Handles UDP/UMP transport and discovery observation.
- **Registry**: persistent device store owned by the Supervisor app.
- **Configured device**: a device explicitly saved in the registry.
- **Discovered device**: a device seen by the bridge, but not necessarily saved in the registry.

## Data model

### SwitchDevice

```json
{
  "id": "ulux:AA:BB:CC:DD:EE:FF",
  "switch_id": "AA:BB:CC:DD:EE:FF",
  "name": "Living Room",
  "ip": "192.168.1.100",
  "port": 34988,
  "discovery_port": 34984,
  "bridge_url": "http://localhost:8099",
  "online_status": "online",
  "last_seen": "2026-05-08T12:00:00Z",
  "discovered": true,
  "configured": true,
  "enabled": true,
  "linked_entry_id": "abcd1234",
  "ump_frame_version": 562,
  "ump_device_id": 93,
  "current_page": 1,
  "page_count": 6,
  "actor_ids": [1, 2, 5, 22],
  "sensors": {
    "temperature": 21.5,
    "humidity": 45.2,
    "co2": 620,
    "voc": 180,
    "in2": 0,
    "lux": 150,
    "last_updated": "2026-05-08T12:00:00Z"
  },
  "state_flags": {
    "raw": 2052,
    "light": false,
    "proximity": false,
    "display_active": true,
    "audio_active": false,
    "intro_active": false,
    "time_request": false,
    "init_request": false,
    "device_error": false,
    "lux_valid": true,
    "temperature_valid": true,
    "humidity_valid": true,
    "co2_valid": false,
    "in2_valid": false,
    "voc_valid": false
  },
  "video_state": {
    "bounds": { "left": 0, "top": 0, "right": 176, "bottom": 184, "width": 176, "height": 184 }
  }
}
```

### DiscoveryEvent

```json
{
  "switch_id": "AA:BB:CC:DD:EE:FF",
  "ip": "192.168.1.100",
  "port": 34988,
  "seen_at": "2026-05-08T12:00:00Z",
  "bridge_url": "http://localhost:8099",
  "source": "udp_ump"
}
```

### RegistrySnapshot

```json
{
  "schema_version": 1,
  "updated_at": "2026-05-08T12:01:00Z",
  "devices": []
}
```

## API endpoints (implemented in `addons/ulux/app/src/http.js`)

Base path: `/api/registry`

### GET `/api/registry/devices`
Returns `{ "devices": [...] }` containing all registered devices.

### GET `/api/registry/devices/{switch_id}`
Returns `{ "device": {...} }` for a single device.

### POST `/api/registry/devices`
Create or update a device (`201 Created`).

Request body:

```json
{
  "switch_id": "AA:BB:CC:DD:EE:FF",
  "name": "Living Room",
  "ip": "192.168.1.100",
  "port": 34988
}
```

Rules:
- `switch_id` is required.
- `name` defaults to `u::lux <switch_id>` if omitted.
- `ip` and `port` (default `34988`) are optional but recommended.

### PUT `/api/registry/devices/{switch_id}`
Update a device (`200 OK`). Upserts fields such as `name`, `ip`, `port`, `mqtt_discovery`, `ump_device_id`, `ump_frame_version`, and `serial_number`.

### POST `/api/registry/import`
Bulk-import devices from discovery (`{ "devices": [...] }`).

### DELETE `/api/registry/devices/{switch_id}`
Remove a device from the registry (`200 OK` with `{ "ok": true, "bridge_deleted": true, ... }`). Optional query `?delete_from_homeassistant=true` also deletes linked HA config entries or queues them in `/api/registry/pending-deletions`.

### GET `/api/registry/pending-deletions` & DELETE `/api/registry/pending-deletions/{switch_id}`
Expose and clear pending Home Assistant config-entry deletion requests queued when HA could not be reached directly.

### GET `/api/discovery/devices`, POST `/api/discovery/scan`, GET `/api/discovery/scan`
List observed discovery devices, trigger an active UDP `34984` scan (`202 Accepted`), and poll scan status.

### POST `/api/registry/devices/{switch_id}/link`
Link a Home Assistant config entry.

Request body:

```json
{
  "ha_entry_id": "abcd1234"
}
```

### POST `/api/registry/devices/{switch_id}/unlink`
Remove a Home Assistant link from a device.

---

## Switch Control Endpoints

Base path: `/api/switch/{switch_id}`

These endpoints send UMP commands to the targeted u::lux switch via UDP `34988`.

### POST `/api/switch/{switch_id}/page`
Switch active display page (accepts zero-based `page_index`, `page`, or `page_number`).

Request body:
```json
{
  "page_index": 1
}
```

### POST `/api/switch/{switch_id}/activate`
Wake display from standby or put it to sleep.

Request body:
```json
{
  "active": true
}
```

### POST `/api/switch/{switch_id}/led`
Control up to four switch LEDs via one `ID_LED` (`0x44`) telegram.

Request body:
```json
{
  "actor_id": 10,
  "leds": [
    { "color": 1, "blinkMode": 0, "override": true },
    { "color": 2, "blinkMode": 0, "override": true },
    { "color": 4, "blinkMode": 0, "override": true },
    { "color": 7, "blinkMode": 0, "override": true }
  ]
}
```

### POST `/api/switch/{switch_id}/text`
Display or remove a custom text overlay (`ID_TEXT`, `0x45`).

Request body:
```json
{
  "actor_id": 1,
  "text_id": 0,
  "text": "Living Room 21.5°C",
  "color": { "r": 255, "g": 255, "b": 255 },
  "visible": true,
  "remove": false
}
```

### POST `/api/switch/{switch_id}/value`
Update an actor `edit_value`, `real_values`, or `value`.

Request body:
```json
{
  "actor_id": 1,
  "edit_value": 42
}
```

### POST `/api/switch/{switch_id}/audio/play`
Play a built-in chime or sound file from local switch storage (`0x98`).

Request body:
```json
{
  "sound_index": 1,
  "volume": 80,
  "no_audio_page": true
}
```

Optional fields: `equalizer`, `alarm`, `increment_volume`,
`dont_change_volume`, `no_audio_page`, `inc_volume_time` (milliseconds),
`repeats`, and `delay_before_repeat` (milliseconds). Set `no_audio_page` when
playing a local sound over video so the sound does not switch the display to
the configured audio page. The local sound command does not stop the video
stream.

### POST `/api/switch/{switch_id}/audio/stream` & `/audio/test-mp3`
Stream a direct HTTP(S) audio URL or local audio file via FFmpeg and UMP `AudioPlayRemote` (`0x99`) over UDP `34980`.

### POST `/api/switch/{switch_id}/audio/stop`
Stop currently playing audio (`0x92` / active remote stream).

Request body: `{}`

### POST `/api/switch/{switch_id}/audio/volume`
Adjust master audio volume (`0x91`).

Request body:
```json
{
  "volume": 75
}
```

### POST `/api/switch/{switch_id}/audio/config`
Configure UMP microphone recording (`AudioRecord`, `0x9A`) and speaker volume.

### POST `/api/switch/{switch_id}/ump/raw`
Send a raw hex UMP payload string.

Request body:
```json
{
  "hex": "018610003202..."
}
```

---

## Display & Audio Streaming Endpoints

- `POST /api/display/image/{switch_id}` — Stream a base64-encoded PNG/image (`{ "base64": "...", "width": 176, "height": 184, "page_index": 0, "activate": true }`)
- `POST /api/display/video/{switch_id}` (alias `/file-video/{switch_id}`) — Stream a local file or network video URL via FFmpeg
- `POST /api/display/test-video/{switch_id}` — Stream an animated color-bar test pattern
- `POST /api/display/reference-test/{switch_id}` — Send one reference test frame (default `86x90`, `5` lines/packet, `5 ms` delay)
- `GET /api/display/stream/{switch_id}` & `POST /api/display/stream/{switch_id}/stop` — Inspect or stop active display streams
- `POST /api/diagnostics/ump/{switch_id}` — Send a read-only UMP diagnostic probe (`State`, `Control`, `PageCount`, `PageIndex`)
- `WS /api/audio/ws/{switch_id}?mode=receive|send|duplex` — Normalized 22.05 kHz mono PCM WebSocket bridge

---

## Sync rules

1. Bridge sees a device on UDP traffic.
2. Bridge updates its discovery list.
3. Supervisor UI polls or syncs discovery into the persistent registry.
4. Registry marks the device as `discovered: true` and refreshes timestamps.
5. Home Assistant integration reads the registry and creates or updates its entries.
6. The bridge remains responsible only for transport and discovery observation.

## Suggested states

- `online`
- `offline`
- `unknown`

## Error responses

```json
{
  "error": "message",
  "details": "optional details"
}
```

Common codes:
- `400` invalid request
- `404` device not found
- `409` duplicate switch ID
- `500` internal error
