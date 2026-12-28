# u::Lux UMP Bridge Changelog

## 0.5.206

- Keep the microphone security ID out of debug logs and clarify the inbound
  audio diagnostics.

## 0.5.205

- Fix audio-only streams failing with `finish is not defined` when FFmpeg exits.

## 0.5.204

- Support the UMP local-audio play flags, including keeping the video page
  visible while a local sound plays; document timing fields in milliseconds.

## 0.5.203

- Return an explicit unsupported response for GeekMagic reboot requests and
  document how the Home Assistant device controls map to the bridge.

## 0.5.202

- Map GeekMagic Active sleep/wake transitions to the u::lux UMP Activate
  command while keeping numeric backlight brightness unsupported.

## 0.5.201

- Reuse the Geek Magic video session for successive still images on the same
  u::lux page, and reset it when the displayed page or stream target changes.

## 0.5.200

- Redirect the Geek Magic device root link to the u::lux Bridge web interface.

## 0.5.199

- Add a Bridge URLs tab showing detected host IPv4 addresses, the bridge API
  URL, and per-device Geek Magic endpoint URLs.

## 0.5.198

- Return the unsupported brightness endpoint as HTTP 404 so Geek Magic HACS
  v2.1.6 can complete its device setup without inventing a u::lux brightness.
- Provide the image-list endpoint expected by the Geek Magic integration.

## 0.5.197

- Document the GeekMagic HACS compatibility scope and clarify which
  `ulux_display` features it does and does not replace.

## 0.5.196

- Add per-switch GeekMagic HACS compatibility endpoints, forwarding uploaded
  images and GIF animations through the existing UMP streamers.
- Expose a per-device HTTP port setting in the bridge UI and registry.

## 0.5.195

- Correct the UMP audio UDP port to the protocol-defined `0x88A4` (`34980`).
- Migrate the previous default `35000` to `34980` so existing installations
  send and receive audio on the switch's actual audio port.

## 0.5.194

- Keep the optional microphone security ID unset by default so existing
  installations can update without configuring microphone recording first.

## 0.5.193

- Replace the experimental audio control frame with UMP `AudioRecord`,
  `AudioStop`, and `AudioVolume`; require the configured microphone security ID.
- Route Assist/Wyoming microphone and speaker audio through 22.05-kHz UMP frames.
- Add MQTT commands to start and stop UMP microphone recording.

## 0.5.192

- Match audio-only `AudioPlayRemote` flags to the protocol-tool example while
  retaining the no-audio-page flag for video playback.

## 0.5.191

- Start remote audio when FFmpeg produces its first PCM data, avoiding an idle
  interval after the UMP playback command.
- Send the first video packet immediately after `VideoStart` instead of waiting
  a fixed second.

## 0.5.190

- Add configurable radio and test-video URLs to the bridge UI.
- Add bundled MP3 and radio playback buttons for registered devices.
- Allow the HA media player to stream direct HTTP(S) audio sources through the bridge.

## 0.5.189

- Add an independent audio-only UMP stream endpoint and playback controls to the
  device registry UI.

## 0.5.188

- Drain FFmpeg output until process exit when stopping a video stream, avoiding
  broken-pipe errors without hiding FFmpeg failures.

## 0.5.187

- Keep the initial `VideoStart` handshake when starting a file-video stream.

## 0.5.186

- Stop active video and audio output, including any in-flight frame packets,
  when the displayed page changes.

## 0.5.185

- Display a `VIDEO ERROR` card and stop retrying when the video source returns
  an HTTP 4XX response.

## 0.5.184

- Experimental remote-audio framing test: use SequenceID 1 and an empty
  AMSNetID filter to match the supplied play example, while using
  `255.255.255.255.1.1` in the data header from the microphone example.

## 0.5.183

- Suppress the audio page during remote playback so it does not switch away
  from an active video stream.

## 0.5.182

- Add the UMP audio stream ID and AMSNetID to outbound PCM datagrams; retain
  the required 882-byte payload and 20 ms frame pacing.

## 0.5.181

- Avoid FFmpeg's internal loop for remote HTTP video sources; restart a fresh
  process at end-of-file instead of seeking a non-seekable response.

## 0.5.180

- Replace the Devices-tab page-number prompt with clickable previous/next
  controls.

## 0.5.179

- Keep finite remote video loops inside FFmpeg to avoid repeatedly restarting
  the video and audio pipeline.
- Log FFmpeg errors and warn if an audio-enabled source produces no decoded
  audio data; log the first successful outbound audio packet.

## 0.5.178

- Fix audio-enabled file video aborting before the first frame because the
  configured audio transport and port were not available inside the runner.

## 0.5.177

- Add a Devices-tab button to stream the Wikimedia Commons Big Buck Bunny clip
  with audio enabled and real-time pacing for the remote file.

## 0.5.176

- Raise default full-screen video sampling to 10 fps to further reduce motion
  judder while retaining the 1 ms packet delay.
- Automatically migrate the previous full-screen default of 9 fps.

## 0.5.175

- Raise default full-screen video sampling to 9 fps and reduce packet delay to
  1 ms to further improve motion smoothness and playback speed.
- Automatically migrate previous full-screen defaults of 8 fps and 2 ms.

## 0.5.174

- Adjust default full-screen video pacing to 8 fps with a 2 ms packet delay to
  improve playback speed and motion smoothness.
- Automatically migrate previous full-screen defaults of 6 fps and 3 ms.

## 0.5.173

- Raise the default video sampling rate to 6 fps to reduce motion judder while
  retaining the tested 3 ms full-screen packet spacing.
- Migrate the previous default 4 fps setting to 6 fps.

## 0.5.172

- Reduce the full-screen video inter-packet delay from 5 ms to 3 ms to improve
  playback throughput; migrate the previous full-screen default accordingly.

## 0.5.171

- Raise the default video sampling rate to 4 fps and do not wait for video ACKs
  during file playback. The bridge still requests ACKs and retains the
  reference 5 ms packet pacing.
- Migrate the previous default 2 fps setting to 4 fps.

## 0.5.170

- Limit transcoded video to 2 output frames per second by default so the bridge
  drops excess source frames instead of accumulating them and playing in slow
  motion.
- Remove the default 750 ms delay between frames and migrate that previous
  default to 0.

## 0.5.169

- On a video ACK timeout, stop waiting for further ACKs for the current frame.
  This avoids adding the full timeout once per line packet when a switch
  processes video but does not acknowledge the stream.

## 0.5.168

- Add a one-shot `/api/display/reference-test/:switchId` endpoint using the
  reference 86x90, five-lines-per-packet and 5 ms pacing defaults.

## 0.5.167

- Activate the display and wait for it to settle before starting file video.
  The device reported `displayActive=false` during the affected stream.

## 0.5.166

- Start each video frame with a new sequence ID and `VideoStart` cycle.
  The u::lux switch otherwise keeps treating subsequent frames as part of
  the already completed first frame.

## 0.5.165

- Wire the active file-video streamer to the VideoState request and registry
  callbacks so negotiated bounds are actually used during playback.

## 0.5.164

- Query `VideoState` before MPG playback and use valid negotiated bounds and
  actor IDs instead of assuming the configured full-screen geometry.

## 0.5.163

- Pace MPG frames with a configurable 750 ms inter-frame delay to prevent
  filling the device framebuffer faster than the display can process it.
- Re-enable video ACK waiting now that the tested device returns ACKs.

## 0.5.162

- Keep the configured display actor for `VideoStart`; Actor IDs are
  design-specific even though the reference sample uses ActorID 0.

## 0.5.160

- Align UMP header decoding with the reference implementation and retain
  ProjectID, FirmwareVersion, SwitchID, and DesignID.
- Request PageCount and PageIndex during device initialization.
- Restore full-screen video defaults and avoid waiting for unsupported video
  ACKs during MPG playback.

## 0.5.159

- Match the reference `XAMUmpVideoStreamTelegram` layout: 12-byte stream
  header and ACK on stream flag bit 0. Keep the HA full-screen stream at
  176x184 with actor 1 and four lines per packet.
- Recognize only descriptor-only 16-byte `0x8602` telegrams as video ACKs.
- Migrate any persisted 86x90 tile settings back to the HA full-screen
  176x184 stream.
- Do not block MPG playback on video ACKs; the tested device does not return
  ACK telegrams for the stream packets.

## 0.5.158

- Correct VideoStream flags: direct display is bit 0 and ACK request is bit 1.
- Use the specification's `0x8602` VideoStream descriptor and honor ACK pacing.

## 0.5.158

- Make device discovery and MAC address resolution fully non-blocking (asynchronous ARP/ping).
- Devices are now immediately registered in memory upon the first UDP packet (<50ms).
- Fix frontend polling race condition in registry UI where in-flight responses were discarded.

## 0.5.157

- Keep one UMP video session open for the complete transcoded stream.
- Reuse its negotiated sequence ID for subsequent frames and stop only when
  playback ends.

## 0.5.156

- Correct `VideoStop` to UMP message ID `0xA4`; `0xA3` is the VideoStream
  message type and left each previous video session open.

## 0.5.155

- Restore the tested `0x03` VideoStream frame marker; `0x02` was accepted by
  the UDP transport but produced no visible image on the tested display.

## 0.5.154

- Add the UMP `AudioPlayRemote` lifecycle for transcoded audio.
- Stream 22.05 kHz mono PCM as raw 882-byte frames at 20 ms intervals.

## 0.5.153

- Correct the VideoStream descriptor to `0x8602`.
- Set the VideoStream acknowledge flag only when requested.

## 0.5.152

- Restart the UMP video session for each transcoded frame so displays that
  require a fresh `VideoStart` accept subsequent frames.

## 0.5.151

- Advance the UMP video sequence ID for every transcoded frame while keeping
  the video session open.

## 0.5.150

- Run the built-in Centaur MPG button as a video-only transport test, avoiding
  the optional audio branch while UMP video delivery is verified.

## 0.5.149

- Fix the video streamer passing its configured audio transport to FFmpeg
  playback.

## 0.5.148

- Keep one UMP video session open while successive transcoded frames arrive.
- Forward video audio as 16 kHz mono PCM through the bridge audio transport.

## 0.5.147

- Fix the Centaur MPG button action in the bridge Devices tab.

## 0.5.146

- Make Discovery protocol messages and Devices TX/RX diagnostics collapsible
  in the bridge UI.

## 0.5.145

- Add standalone Centaur MPG playback to the bridge UI.
- Expose a generic FFmpeg video streamer for local files and network streams
  through HTTP and MQTT, without requiring Home Assistant.
- Preserve the configured `176x184` display dimensions for video frames.

## 0.5.144

- Add FFmpeg-backed MPG frame streaming at the configured display resolution.

## 0.5.143

- Keep the bridge release aligned with integration `0.2.49`; the Devices-panel
  video test uses the existing `/api/display/test-video` endpoint.

## 0.5.142

- Send test-video frames without ACK waits so the stream starts promptly.

## 0.5.141

- Added an animated color-bar test-video endpoint for repeatable FPS and
  multi-frame transport tests.

## 0.5.140

- Send HTTP snapshot frames without waiting for per-chunk video ACKs; the
  explicit video command keeps ACK-based pacing.

## 0.5.139

- Shortened the default per-chunk video ACK timeout so a missing ACK cannot
  block subsequent display snapshots for about a minute.

## 0.5.138

- Added the optional `page_change_request_flag` ControlFlags hook for
  hardware-tested local page-change event reporting.

## 0.5.137

- Reset the previous video session before each new snapshot so sequential frames are accepted by the switch.

## 0.5.136

- Let HACS image uploads select and activate the target u::lux page before each snapshot.

## 0.5.135

- Consume special video ACK frames before normal UMP parsing to suppress raw-event noise.

## 0.5.134

- Added a decoder-free `solid_color` video test source for reliable UMP stream diagnostics.

## 0.5.133

- Added the explicit MQTT `cmd/video` command for the UMP video stream; kept `cmd/display/image` as a compatibility alias.

## 0.5.132

- Match legacy video chunks with state flag 1 and four lines per packet at 176px width.

## 0.5.131

- Request `VideoState` for the stream actor before starting an image/video stream.

## 0.5.130

- Align video data frames with the legacy `0x03 0x86` UMP format and wait for per-chunk video replies.

## 0.5.129

- Added optional page selection and display activation before an image stream.

## 0.5.128

- Normalize stored generated device names with confirmed serial numbers, replacing `unknown` with `u::lux Switch (<serial>)`.

## 0.5.127

- Corrected Discovery and manual device UMP port fallbacks from `50000` to `34988`.

## 0.5.126

- Align the HA Stream with page 2's shared actor 1 and 176x184 video frame; migrate the former 86x90/actor-23 defaults.

## 0.5.125

- Set the `PageChangeRequest` control flag (`0x80`) during the UMP initialization handshake.

## 0.5.124

- Remember Discovery serial-number drafts per device and preserve confirmed serials during IP-based pending merges.

## 0.5.123

- Persist HA events, MQTT bridge, MQTT Discovery, and broker settings through the Home Assistant Supervisor options API.

## 0.5.122

- Use the detected MAC as the Discovery display name instead of showing `unknown`.

## 0.5.121

- Corrected `ID_LED` encoding to send one four-channel telegram with four LED color bytes.

## 0.5.120

- Preserve Discovery card selection and serial input focus during background refreshes.

## 0.5.119

- Removed the obsolete MQTT `cmd/led` alias; use `cmd/set_led` exclusively.

## 0.5.118

- Align MQTT Home Assistant Discovery state topics and device identifiers with confirmed serial numbers.

## 0.5.117

- Use the plain serial number as the MQTT device topic key, for example `ulux/456/...`.

## 0.5.116

- Require a confirmed serial number in Discovery before import.
- Block MQTT publication for unresolved device identities.

## 0.5.115

- Replace the initialization-only recovery probe with responsive State/Page/Actor discovery queries.
- Add a cooldown so an unresolved device cannot trigger repeated automatic probe loops.

## 0.5.114

- Keep MAC-derived serial values as candidates only; require configured/confirmed serials for runtime identity and UMP-ID inference.
- Accept MQTT command aliases matching the HA services (`set_led`, `set_page`, `set_text`, `set_active`, `play_sound`, `stop_audio`, `set_volume`).

## 0.5.113

- Promoted MAC-inferred serial numbers to confirmed serial_number with an inline status badge (MAC inferred), resolving the "Serial number: not decoded" and "(not confirmed)" display.
- Generated intuitive switch names (u::lux Switch (<serial_number>)) for newly discovered switches.
- Added immediate UI refresh and scanning feedback on "Scan now" click without a 500ms initial delay, with 350ms active polling.
- Fixed UDP packet bursting for 4-channel LED commands by pacing individual ID_LED datagrams with 8ms delay (`sendLedMessagesPaced`), ensuring all 4 LEDs are processed by the microcontroller without buffer drops.
- Updated default `ID_CONTROL` flags fallback from 0 to `0xBF08001F`, enabling event and change reporting (motion, proximity, light, page changes, sensors) upon switch initialization.

## 0.5.112

- Prevent stale concurrent Discovery responses from replacing completed scan results.
- Force a final refresh after sync discovery data has arrived.

## 0.5.111

- Probe unique UMP device IDs `1`, `92`, and `93`; include the configured V2.32 device ID 92 instead of probing 93 twice.

## 0.5.110

- Allow Discovery cards with a valid MAC address to be selected and imported even when switch_id is not resolved yet.

## 0.5.109

- Merge discovery metadata into existing IP placeholders so the first scan replaces unknown cards with real protocol and timestamp data.

## 0.5.108

- Do not create Discovery entries keyed by the UMP protocol address when normal UMP traffic arrives before discovery identity is known.

## 0.5.107

- Refresh the Discovery tab automatically while scanning and after results arrive, removing the need to press Scan now twice.

## 0.5.106

- Fixed a discovery registry startup crash caused by using the discovered MAC before initialization.

## 0.5.105

- Match discovered devices by stable discovery `protocol_id` when MAC resolution is unavailable during an IP change.

## 0.5.104

- Treat a known MAC on a new IP as a legitimate device move instead of a duplicate identity.

## 0.5.103

- Ignore stale duplicate discovery MAC addresses already assigned to another registered IP.

## 0.5.102

- Keep discovery scans open until sync metadata responses arrive instead of completing on the first broadcast response.

## 0.5.101

- Reject UMP protocol addresses as registry switch IDs during device import.

## 0.5.100

- Use only confirmed or candidate serial numbers for MQTT topic identities; remove MAC fallback.

## 0.5.99

- Allow page index `0` in the bridge device setup UI.

## 0.5.98

- Use confirmed serial number or configured switch ID/MAC as MQTT device identity; never use IP or UMP protocol address.
- Accept serial-based MQTT command topics in addition to legacy switch ID topics.

## 0.5.97

- Separate polled `ulux_state` events from real `ID_EVENT` key events exposed as `ulux_event`.

## 0.5.96

- Fixed discovery scan completion so the first scan response is not missed before the result is rendered.
- Expose the last HA REST event delivery error through `/api/health`.

## 0.5.95

- Corrected `ID_LED` to encode the combined `LEDColor` as the 16-bit field after `LEDIndex`.
- Prefer the Supervisor REST event endpoint for HA event delivery, with WebSocket fallback.

## 0.5.94

- Automatically probe registered devices without a learned UMP device ID at bridge startup, import, or registration.

## 0.5.93

- Persist learned UMP device ID and frame version during normal packet registry updates so UI, HTTP, and MQTT commands use the real device target.

## 0.5.92

- Persist runtime HA/MQTT mode and broker changes from the bridge UI.
- Keep standalone `options.json` writable so UI configuration survives restarts.

## 0.5.91

- Ported the reference video's configurable actor ID, defaulting to actor 23.
- Added start-column and column-count fields to the 16-byte video stream metadata header.

## 0.5.90

- Corrected outbound `ID_LED` commands to send explicit `LEDIndex` and combined `LEDColor` values per LED, matching the existing Loxone command format.

## 0.5.89

- Added runtime configuration for HA events, MQTT, MQTT Discovery, broker host/port, credentials, and base topic.
- MQTT can now be enabled, disabled, or run in parallel with HA events from the bridge UI.

## 0.5.88

- Added MQTT status and publish tester to the bridge web UI.
- Added `/api/mqtt/status` and `/api/mqtt/publish` endpoints for controlled external-system testing.

## 0.5.87

- Encode `ID_TEXT` colors as 16-bit RGB565, matching the TestCenter `Color=0xFFFF` white payload.

## 0.5.86

- Matched `ID_TEXT` message length and trailing padding to the 34-byte TestCenter telegram format.

## 0.5.85

- Poll `ID_STATE (0x01)` together with the sensor requests so motion and display state updates do not depend on unsolicited state packets.

## 0.5.84

- Extended `/api/health` with active HA/MQTT mode flags.
- Added debug logging for successfully delivered HA events via WebSocket or REST.

## 0.5.83

- Added Domiq-compatible `hit`, `make`, and `break` key action events with press duration.
- Added confirmed V2.32 request catalog and device-specific audio/video observations.
- Added named LED color and blink values to LED diagnostics.

## 0.5.82

- Added a Home Assistant Core REST event fallback through the Supervisor proxy when WebSocket authentication is unavailable.
- Sensor, key, page, state, LED, and IR events can now reach HA without depending exclusively on the Core WebSocket session.

## 0.5.81

- Fixed the Home Assistant WebSocket handshake by sending authentication only after `auth_required`.
- Supervisor token authentication now follows the official Core WebSocket sequence.

## 0.5.80

- Fixed Supervisor environment propagation so `SUPERVISOR_TOKEN` reaches the Node bridge process.
- Restored the official Supervisor token fallback for Home Assistant Core WebSocket events.

## 0.5.79

- Stopped using `SUPERVISOR_TOKEN` as a Home Assistant Core WebSocket token.
- Added explicit guidance for `ha.token` Long-Lived Access Tokens and MQTT fallback.

## 0.5.78

- Added proactive Home Assistant WebSocket authentication when the Supervisor token is available.
- Reset authentication state correctly across reconnects.

## 0.5.77

- Fixed key-event handling by passing the discovery registry into the key handler.
- Key snapshots can now be persisted and shown on the Bridge device page without a runtime error.

## 0.5.76

- Fixed add-on metadata by removing an accidental nested `schema.version` field that could prevent Supervisor recognition.

## 0.5.75

- Added visible Bridge device diagnostics for key snapshots, LED values, and IR responses.
- Changed the Bridge Chime action to play once without repeat delay.

## 0.5.71

- Changed the Bridge Chime button to play once with no repeat delay.

## 0.5.74

- Matched the V2.32 TestCenter local-audio payload: repeat count does not set `PlayFlags=0x02`.
- Bridge Chime now uses confirmed SoundIndex `1`, volume `100`, repeats `5`, and delay `2500`.

## 0.5.73

- Installed timezone data in the add-on images.
- Applied the configured `timezone` option to the Node process at startup.

## 0.5.72

- Added explicit `timezone` handling for UMP DateTime synchronization.
- Default timezone is `Europe/Berlin`, avoiding UTC container offsets in the u::lux clock.

## 0.5.71

- Fixed PageIndex transmission for the V2.32 switch: requested page values are sent directly as captured by the TestCenter.

## 0.5.70

- Fixed the Bridge Chime button to send the confirmed TestCenter payload: sound index `3`, volume `100`, repeats `5`, delay `2500`.
- Corrected the UI field name from `sound_id` to `sound_index`.

## 0.5.69

- Fixed control telegram structure to match TestCenter: Page, Activate, and audio messages are sent without embedding `ID_INIT` in the same packet.
- Preserved the observed six-/16-byte control packet lengths for V2.32 devices.

## 0.5.68

- Corrected V2.32 DateTime synchronization to send local clock fields.
- Kept UMP event routing functional when a registry entry has stale identity metadata.

## 0.5.67

- Fixed UMP frame-version parsing/display: wire value `0x0232` is shown as `2.32`, not `2.50`.

## 0.5.66

- Decoded the confirmed V2.32 `RealValue` fixed-point values in tenths, matching TestCenter values such as `0.3`, `1.4`, `2.5`, and `3.6`.

## 0.5.65

- Added periodic `ID_IR (0x81)` requests and raw `ulux_ir` response events for layout discovery.
- Documented the confirmed `ID_LED (0x44)` bit conversion for color, blink mode, and override.

## 0.5.64

- Added inbound `ID_LED (0x44)` decoding with color, blink, override, and raw LED values.
- Published LED status through `ulux_led` and MQTT registry telemetry.

## 0.5.63

- Corrected `ID_INIT` to send `InitFlags=0x0003` and `InitCode=0x5AA5`.
- Aligned V2.32 audio IDs with the TestCenter capture: volume `0x91`, stop `0x92`, local playback `0x98`.
- Prepended the confirmed initialization message to page, activation, and audio control commands.

## 0.5.62

- Enabled the broader verified UMP change-report mask `0xBF08001F` by default.
- Corrected DateTime synchronization to send a consistent UTC protocol timestamp for the u::lux local timezone.

## 0.5.61

- Fixed UMP DateTime synchronization by encoding all calendar and clock fields from one local-time basis.

## 0.5.60

- Probe now retries safe initialization requests with device-ID candidates when registry UMP metadata is missing.
- This repairs devices whose registry entry lost learned UMP parameters without writing actuator values.

## 0.5.59

- Synchronize DateTime once on the first valid UMP State message during initialization.
- Continue responding to explicit device `TimeRequest` flags.

## 0.5.58

- Fixed registry identity handling so UMP protocol addresses do not replace the device MAC/switch ID.
- Discovery MAC data can repair entries that were previously re-keyed to a UMP address.

## 0.5.57

- Fixed one-based page commands and HA `page_index` commands in the Bridge API.
- Accepted six-byte UMP sensor responses, including ambient Lux responses without an explicit validity byte.

## 0.5.56

- Changed environmental sensor polling to a configurable 60-second fallback.
- State, motion, proximity, input, and key events remain event-driven.

## 0.5.55

- Added periodic UMP sensor requests for temperature, humidity, CO2, VOC, IN2, and illuminance.
- Fixed one-based Bridge UI page numbers being sent as zero-based UMP indices.
- Aligned local audio, stop, and volume message IDs with the documented UMP table.
- Used learned device ID and frame version for initialization replies.

## 0.5.54

- Persisted decoded UMP state flags and live sensor readings in the registry for HA consumption.
- Preserved sensor validity and motion/proximity/display/audio state data across registry updates.

## 0.5.53

- Learned `ump_device_id` and `ump_frame_version` from valid inbound UMP response headers.
- Reused the learned parameters for subsequent page, wake, chime, and value control commands.

## 0.5.52

- Fixed discovery so MAC-suffix estimates are no longer presented as confirmed serial numbers.
- Preserved unconfirmed MAC-derived values as `serial_number_candidate` for diagnostics.
- Added registry UI labeling for decoded versus unconfirmed serial information.

## 0.5.51

- Added a native Wyoming TCP satellite endpoint on port `10700`.
- Added Wyoming `describe`, `run-pipeline`, `audio-start`, `audio-chunk`, and `audio-stop` handling.
- Connected push-to-talk u::lux key events to Wyoming pipeline starts and microphone streaming.
- Connected Wyoming audio output events to the paced u::lux speaker sender.

## 0.5.50

- Added separate raw audio UDP transport on port `35000` (`0x88A4`).
- Added PCM 16-bit and G.711 A-Law frame decoding, sequence handling, a 60 ms jitter buffer, and paced 20 ms PCM output.
- Added the 16-byte `ULUX` audio control frame with Big-Endian fields and XOR checksum on UDP port `35004` (`0x88AC`).
- Added bidirectional WebSocket audio endpoint at `/api/audio/ws/:switchId` with `receive`, `send`, and `duplex` modes.
- Added configurable push-to-talk sessions triggered by verified `ulux_key` press/release events, including microphone on/off control and `ulux_assist_session` HA events.
- Added per-device stream serialization, cancellation, status, and stop endpoints for display streams.

## 0.5.49

- Full implementation of the u::Lux Message Protocol (UMP v2.43) on UDP port `34988`.
- Inbound decoders for all standard UMP message types:
  - Complete 16-bit `StateFlags` bitfield (light, proximity, display_active, audio, intro, time/init requests, error, and hardware sensor availability flags).
  - Sensor readings for Temperature (`0x71`), Relative Humidity (`0x72`), CO2 (`0x73`), VOC (`0x75`), Ambient Lux (`0x03`), and Binary Input IN2 (`0x74`).
  - Navigation telemetry for `PageIndex` (`0x2E`), `PageCount` (`0x0E`), and actor enumeration `IdList` (`0x0F`).
  - Value events for `EditValue` (`0x42`), `RealValue` (`0x43`), and `IdValue` (`0x41`).
  - Video stream capability decoding for `VideoState` (`0xA1`) including screen bounds and flags.
- Outbound UMP telegram builders for page navigation, standby/wake activation, LED colors/modes, custom text fields, actuator values, audio chime playback and volume, and video streaming.
- New REST control endpoints under `/api/switch/:switchId/*` (`page`, `activate`, `led`, `text`, `value`, `audio/play`, `audio/stop`, `audio/volume`, `ump/raw`).
- Wildcard MQTT command dispatch on `<base_topic>/+/cmd/#` and granular MQTT telemetry publishing for sensor values, pages, actor values, and state.
- Enhanced Web UI with live sensor badges and quick action controls (Set Page, Wake/Standby, Chime test).
- Preserved strict read-only nature of the UDP `34984` discovery handshake.

## 0.5.48

- Synchronize the UI with an explicit Discovery scan status instead of a fixed polling duration.
- Register the scan callback before sending the broadcast so the first response cannot race initialization.

## 0.5.47

- Merge asynchronous Discovery synchronization responses by `ip` as well as `senderIp`, preventing sync data from being detached from its device.

## 0.5.46

- Log every Discovery synchronization request and response, including destination, sequence, raw hex, and send errors.

## 0.5.45

- Add a unique refresh query to every Bridge API GET and refresh Discovery immediately after starting a scan.

## 0.5.44

- Disable browser caching for Bridge API refreshes.
- Preserve existing Discovery synchronization data when importing a device from a stale UI view.

## 0.5.43

- Refresh Discovery and Devices once more after the monitored scan completes.

## 0.5.42

- Start Discovery scans through the monitored `scanAndWait` flow so delayed synchronization responses remain in the same scan.
- Preserve collected Discovery synchronization data when importing devices.

## 0.5.41

- Support firmware that skips `0x80/0x01` and starts synchronization with `0x83/0x01`.
- Continue the alternate read-only path with `0x80/0x02/0x04` when the device-information response arrives first.

## 0.5.40

- Continue each device's read-only synchronization sequence from the sequence number in its Discovery response.

## 0.5.39

- Validate and store whether each `0x83/0x01` response echoes the request challenge.
- Document the session-dependent opaque device-information payload boundary.

## 0.5.38

- Corrected the read-only Discovery request lengths and 8-byte challenge payloads for `0x80/0x02/0x00` and `0x80/0x83/0x01` to match the captured wire format.
- Store per-response decoded packet envelopes (length, message ID, variant, sequence, payload, and `0x83` challenge echo) alongside raw hex.
- Initialize each device synchronization session before sending its first follow-up request.

## 0.5.37

- Extended read-only Discovery synchronization through `0x80/0x02/0x00` and `0x83/0x01` device information responses.
- Retained all additional Discovery responses as raw hex without using UMP writes.

## 0.5.36

- Use serial-number-based names for pending Discovery cards when the name was generated from the IP.

## 0.5.35

- Merge Discovery and synchronization observations by IP to avoid duplicate cards for one switch.
- Preserve MAC-backed identity while retaining synchronization detail data.

## 0.5.34

- Fixed Discovery crashes when a response has no switch ID yet.
- Discovery responses can now reach the UI instead of stopping on a null registry lookup.

## 0.5.33

- Made manual discovery scans asynchronous again to avoid HA ingress `502 Bad Gateway` timeouts.
- The UI polls for responses after one scan request instead of requiring a second click.

## 0.5.32

- Added the first read-only synchronization detail exchange on UDP `34984`.
- Stores raw responses for the `0x80/0x01` and `0x80/0x02/0x04` detail stages.
- Deliberately does not send the later `0x83` request until its device-specific token is decoded.

## 0.5.31

- Display dotted UMP frame versions with a two-digit minor part, e.g. `1.04` instead of `1.4`.
- Keep the stored wire value unchanged (`1.04` is encoded as `0x0104`).

## 0.5.30

- Extended manual discovery completion to include the MAC/ARP resolution window.
- The scan endpoint now waits for the response quiet period before refreshing the UI.

## 0.5.29

- Fixed Registered Devices rendering after import by moving Frame Version helpers into global UI scope.
- UI now reports render errors instead of silently showing an empty device list.

## 0.5.28

- Added an atomic registry import endpoint for Import All.
- Import All now saves and returns the complete registered device set in one request.

## 0.5.27

- Save Registry imports immediately instead of waiting for the periodic dirty-store save.
- Keep Registered Devices persistent across reloads and restarts after Import All.

## 0.5.26

- Import Selected and Import All now report individual registry import failures instead of silently swallowing them.
- Both lists are refreshed after imports complete.

## 0.5.25

- Keep repeated Discovery and UMP observations pending until an explicit import registers the device.

## 0.5.24

- Added complete known UMP device ID mapping for serial numbers 131, 1893, 2888, and 3721.
- Frame Version can now be entered as readable dotted text such as `1.04` or `2.32` and is converted to the UMP word format.

## 0.5.23

- Keep discovery identity when UMP context IDs arrive for the same switch IP.
- Prevent UMP context IDs from creating duplicate `unknown` Discovery entries.

## 0.5.22

- Added per-device UMP Frame Version and UMP Device ID settings for testing different firmware/protocol contexts.
- UMP Probe now uses the configured values instead of one global header context.

## 0.5.21

- Resolve UMP responses through the persistent registry by sender IP before falling back to the UMP header address.
- Prevent successful UMP responses from appearing as `unknown` when the UMP context ID differs from the Ethernet MAC.

## 0.5.20

- Registered Device deletion removes the registry record while retaining the device in Discovery.
- Added a separate queue endpoint for HA to complete pending Config Entry deletion.

## 0.5.19

- Displayed decoded UMP StateFlags, ControlFlags, PageCount, and PageIndex on registered devices.

## 0.5.18

- Used the device context ID observed in the live configuration capture for UMP initialization probes.
- Documented the exact working TX/RX initialization frames from `newudpmitschnitt.pcapng`.

## 0.5.17

- Changed Probe UMP to send the combined initialization request used by the working u::lux software: ID-State, ID-Control, ID-PageCount, and ID-PageIndex.
- Kept TX/RX hexadecimal diagnostics for the initialization exchange.

## 0.5.16

- Deleting a Registered Device always removes it from the persistent Bridge Registry.
- Discovery results remain available separately after a Registered Device is deleted.
- Home Assistant deletion failures are reported as warnings without preventing Bridge Registry deletion.

## 0.5.15

- Clarified unlinked registered devices in the Bridge UI with a `Bridge registry only` badge.
- Kept registry devices available for future HA setup after an HA entry is removed.

## 0.5.14

- Corrected UMP frame offsets and the DateTime/VideoState message layouts using the supplied UMP specification and reference implementation.
- Added persisted UMP TX/RX hex diagnostics to registered devices.

## 0.5.13

- Treat queued HA deletion as a successful asynchronous operation in the Bridge UI instead of showing a misleading error.

## 0.5.12

- The manual scan API now waits for the UDP response window before returning.
- Discovery results are refreshed once from completed scan data instead of requiring a second click.

## 0.5.11

- Import Selected and Import All now prefer the serial-number-based device name over stale MAC-based discovery names.

## 0.5.10

- Extended the Discovery UI refresh window after a manual scan to accommodate slower switch responses.
- Prevented the need for a second scan click when UDP responses arrive late.

## 0.5.9

- Added HA-side pending deletion fallback when the bridge WebSocket cannot remove a config entry directly.
- Bridge deletion now queues the Home Assistant deletion request instead of losing the device record.
- The HACS integration processes pending deletion requests and cleans up the bridge registry afterward.
- Improved deletion diagnostics and retained Bridge Registry data until Home Assistant confirms removal.

## 0.5.8

- Exposed the actual Home Assistant WebSocket authentication or connection error.
- Disabled HA device management explicitly when no Supervisor token is available.

## 0.5.7

- Removed the unverified software database ID from discovery display and registry metadata.
- Documented the confirmed discovery response fields and protocol limitations.

## 0.5.6

- Added explicit Ja/Nein deletion confirmation in the Bridge UI.
- Added HA WebSocket connection status diagnostics.

## 0.5.5

- Enriched registered devices from discovery by matching their IP address.
- Updated generated names to use the inferred serial number when available.

## 0.5.4

- Refreshed Discovery results repeatedly after one manual scan.
- Prevented duplicate scan requests while a scan is in progress.

## 0.5.0

- Separated UDP discovery port `34984` from normal UMP port `34988`.
- Added per-device MQTT Discovery configuration through the HACS integration.
- Added MQTT Discovery cleanup when a device is removed.
