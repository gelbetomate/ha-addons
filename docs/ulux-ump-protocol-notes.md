# u::lux UMP Protocol Notes

These notes capture the currently verified UMP findings from:

- `uLux_Switch_UMP_en.pdf`, UMP specification version 2.43, 2020-11-26

The read-only synchronization capture from the assignment assistant is
documented separately in `docs/ulux-assignment-assistant-notes.md`. Its write
and IP-configuration options are intentionally out of scope.

The longer serial-2888 synchronization capture adds a separate read-only
detail protocol on UDP `34984`; it is documented in the assignment-assistant
notes and must not be confused with UMP on UDP `34988`.

## Transport

- Active configuration discovery uses UDP `34984` and IPv4 broadcast `255.255.255.255`.
- Normal UMP traffic uses UDP `34988`.
- The reference Node.js project uses `0x88AC`, which is decimal `34988`.
- During initialization the bridge sends a `DateTime` (`0x2F`) message once after
  the first valid `State` response and again whenever the device sets
  `TimeRequest`.
- For the tested V2.32 switch, the DateTime payload uses local seconds,
  minutes, hour, weekday, day, month, and year. The bridge converts the time
  into the configured `timezone` (default `Europe/Berlin`) before encoding it,
  and applies the same timezone to the Node process at startup, so the container's
  UTC default cannot shift the displayed clock or other local-time operations.
- The bridge defaults to the broader verified change-report mask
  `ControlFlags=0xBF08001F`; it remains configurable per installation.

### Observed u::lux TestCenter control-flag sequence

The u::lux TestCenter was used to toggle the control flags one at a time. The
captured values include `0x17`, `0x14`, `0x12`, `0x1E`, `0x06`, `0x36`,
`0x0116`, `0x0216`, `0x4016`, `0x8016`, and higher variants. This confirms that
the control word enables event/reporting capabilities; it does not create
sensor hardware that is absent.

For the tested Switch (serial `456`, firmware `V2.26`) the following replies
were observed:

- Temperature: `23.6 °C`, `Valid=1`.
- Relative humidity: `46.2 %`, `Valid=1`.
- CO2: `0`, `Valid=0`.
- IN2: `0`, `Valid=0`.
- VOC: `0`, `Valid=0`.

The TestCenter labels the add-on-backed channels explicitly as `I2C-Temp`,
`I2C-Humidity`, `I2C-MotionDet.`, `I2C-CO2`, `I2C-IN2`, and `I2C-VOC`.
Temperature, humidity, and motion therefore come from the attached
`MD+RH+TEMP` add-on. CO2, IN2, and VOC are separate optional add-on channels
and must be exposed as unavailable when their validity byte is zero. `LUX` is
listed separately from the I2C channels and belongs to the Switch itself; its
response still needs to be captured from the lower part of the TestCenter log.
The latest TestCenter capture shows an explicit `LUX=0 lux, Valid=0` response
for `0x03`, even after the intelligent-light configuration was changed. The
u::lux configuration can additionally freeze the light value while proximity
is active, but that behavior alone does not explain this `Valid=0` response.
The integration must therefore keep Lux unavailable until a response with a
valid flag is observed.

## UMP frame header

The reference project uses this 16-byte message-frame header:

```text
01 86 10 00 32 02 25 00 00 00 00 00 01 00 01 00
```

Important offsets:

- offset `0`: frame/type marker `0x01`
- offset `1`: frame ID `0x86`
- offset `2`: total frame length, little endian
- offset `6`: packet ID, little endian
- remaining bytes: fixed protocol/header fields

The decoder also reads the frame version at offset `4` and the 16-bit UMP
device ID at offset `12`. For the u::lux Switch with serial `456`, the probe
response identifies device ID `1` and frame version `2.26`; these values are
now learned into the registry and reused for outbound control frames.

The earlier implementation incorrectly treated offsets `0`, `10`, and the zeroed header as the packet length/ID fields. The current builder and decoder were corrected using this reference format.

The working `U--lux-node.js-master` project uses a device-specific variant:

```text
01 86 10 00 32 02 25 00 00 00 A8 01 17 00 01 00
```

Its comments state that this variant worked with the real switch after the
neutral header was replaced. The bytes at offsets 10-13 may therefore identify
controller/project/protocol context and should not be assumed universally zero.

### Device context IDs confirmed from the configuration software

The current project data provides this mapping:

| Serial number | Software/device ID | Example MAC |
|---:|---:|---|
| 131 | 17 | `00:50:C2:73:0F:83` |
| 1893 | 92 | `D0:22:12:E0:07:65` |
| 2888 | 93 | `D0:22:12:E0:0B:48` |
| 3721 | 94 | `D0:22:12:E0:0E:89` |

These IDs are used in the UMP header context for diagnostic probes. They are
not the Ethernet MAC address and should not be displayed as the switch MAC.

### Frame version input

The Bridge UI accepts the frame version in the readable form used by the
configuration software, for example:

```text
1.04
2.32
```

It is encoded into the two-byte UMP frame-version word as:

```text
1.04 -> 0x0104
2.32 -> 0x0232
```

The frame version and device context ID are stored per registered device and
used when `Probe UMP` builds its TX frame. They are not global protocol values;
different firmware/design combinations may require different values.

Frame-version minor bytes are hexadecimal in the wire representation: wire
value `0x0232` is displayed and entered as `2.32`, not decimal `2.50`.

The live capture `docs/newudpmitschnitt.pcapng` confirms the configuration
software's first exchange for switch ID `0x005D` (decimal 93):

```text
TX: 01 86 20 00 32 02 05 00 00 00 00 00 5D 00 01 00
  04 01 00 00 04 21 00 00 04 0E 00 00 04 2E 00 00

RX: 01 86 2C 00 32 02 05 00 00 00 54 02 5D 00 01 00
  08 01 00 00 00 10 00 00
  08 21 00 00 00 08 00 1F
  06 0E 00 00 06 00
  06 2E 00 00 03 00
```

This is the first known-good exchange from the actual configuration software,
not just a generic PDF example.

## Startup and initialization

The PDF states that after startup/power-on the switch sets `InitRequest` and `TimeRequest` in `ID-State`.

When initialization is pending, the switch periodically sends approximately every five seconds:

```text
ID-State      0x01
ID-Control    0x21
ID-IDList     0x0F
ID-PageCount  0x0E
```

The controller must respond with:

```text
ID-Control    0x21
```

including the current `ControlFlags`. Receiving this clears `InitRequest`.

When `TimeRequest` is set, the controller must send:

```text
ID-DateTime   0x2F
```

Receiving this clears `TimeRequest`.

The reference project uses a hard-coded control block:

```text
08 21 00 00 16 00 00 00
```

Therefore the current default `ControlFlags` is `0x16`, but this should remain configurable until verified against more devices.

### Video frame lifecycle

The switch acknowledges individual `VideoStream` line packets, but the
acknowledgement does not mark a complete display frame. In particular, the
tested switch did not accept later frames when they reused the first frame's
`SequenceID` inside one open session. The bridge keeps one `VideoStart` /
`SequenceID` session open for the file stream and explicitly activates the
display before starting it. A per-frame `VideoStart` experiment was rejected by
the device because it stopped returning video ACKs.

The working project confirms this practical order: bind the controller socket to
UDP `34988`, receive `ID-State`, send `ID-Control` with `ControlFlags=0x16` for
InitRequest, send `ID-DateTime` for TimeRequest, wait for the dummy/target page
flow, and request `ID-VideoState` only after the target page is active.

When a `PageIndex` change is received during file-video playback, the bridge
now terminates FFmpeg/audio and cancels any in-flight video frame packets. Page
changes issued through the bridge's page/image APIs and MQTT page commands also
cancel active display streams before changing pages.

The UMP message catalog defines `VideoState`, `VideoStart`, `VideoStream`, and
`VideoStop`, but no `VideoError` message. For an HTTP 4XX source failure, the
bridge therefore stops retrying and streams a static `VIDEO ERROR` image using
the normal `VideoStart`/`VideoStream` path; this is a visual error card, not a
protocol-level error telegram.

### Audio Parameters

The supplied UMP 2.43 pages define two distinct 32-byte control messages.
Both are host-to-switch messages; the specification says they cannot be
requested/read. They configure network audio streams, not the audio samples
themselves.

#### `ID_AUDIOPLAYREMOTE` (`0x99`): host-to-switch playback

The switch receives audio data over the network. The 32-byte UMP message has
this layout. These pages specify field offsets and widths, but do not state the
byte order; the bridge's UMP builder currently encodes multibyte control fields
little-endian.

| Offset | Size | Field | Meaning |
|---|---:|---|---|
| 0 | 1 | MessageLength | `0x20` (32 bytes) |
| 1 | 1 | MessageID | `0x99` |
| 2-3 | 2 | ActorID | `0x0000` |
| 4 | 1 | Volume | `0` is off; `100` is maximum |
| 5 | 1 | Equalizer | `0` Normal, `1` Rock, `2` Jazz, `3` Classic, `4` Pop, `5` user-defined/reserved; cannot be changed during playback |
| 6-7 | 2 | PlayFlags | Bit field described below |
| 8-9 | 2 | IncVolumeTime | Milliseconds to reach the requested volume when `IncrementVolume` is set |
| 10-11 | 2 | SequenceID | Audio stream identifier; sender and receiver values must match |
| 12-13 | 2 | BytesPerFrame | Audio data bytes per Ethernet frame; the specification requires `882` |
| 14-15 | 2 | Reserved 1 | Must be `0` |
| 16-19 | 4 | DelayBetweenFrames | Microseconds between frames; the specification requires `20000` (20 ms) |
| 20-23 | 4 | IPAddress | Address on which the switch receives audio data |
| 24-29 | 6 | AMSNetID | AMSNetID associated with the audio data |
| 30-31 | 2 | Reserved 2 | Must be `0` |

`PlayFlags` is a 16-bit word:

| Bit(s) | Name | Specification meaning |
|---|---|---|
| 15-6 | Reserved | Unused; set to `0` |
| 5 | IncrementVolume | Start at volume zero and increase over `IncVolumeTime` |
| 4 | DontChangeVolume | Do not apply this message's volume; an alarm still plays at full volume |
| 3 | NoAudioPage | Do not show the design's audio page; otherwise it may appear for sounds lasting at least 3 seconds |
| 2 | Reserved | Unused; set to `0` |
| 1 | IgnoreAMSNetID | Disable AMSNetID compliance checking |
| 0 | Alarm | Force maximum volume; stop only with `ID_AUDIO_STOP` using its `StopAlarm` bit |

Additional field rules:

- If `Alarm` is clear, playback volume can be changed with `ID_AUDIOVOLUME`
  or through the switch UI. If `Alarm` is set, the `Volume` field is ignored.
- `IPAddress=255.255.255.255` makes the switch accept audio streams from all
  participants; the `SequenceID` must still match.
- The AMSNetID is used in the audio-packet header. `IgnoreAMSNetID` disables
  checking it; it does not remove the header requirement.
- `DelayBetweenFrames` is documented as not currently used for scheduling, but
  must still be set to `20000`.

#### `ID_AUDIORECORD` (`0x9A`): switch-to-host recording

The host sends this 32-byte UMP message to configure audio recording and
streaming from the switch. It is not a readable/requestable value.

| Offset | Size | Field | Meaning |
|---|---:|---|---|
| 0 | 1 | MessageLength | `0x20` (32 bytes) |
| 1 | 1 | MessageID | `0x9A` |
| 2-3 | 2 | ActorID | `0x0000` |
| 4-5 | 2 | RecordFlags | Bit field described below |
| 6-7 | 2 | SequenceID | Audio stream identifier; sender and receiver values must match |
| 8-9 | 2 | BytesPerFrame | Audio data bytes per Ethernet frame; the protocol-tool example uses `882` |
| 10-11 | 2 | Reserved | Must be `0` |
| 12-15 | 4 | DelayBetweenFrames | The protocol-tool example uses `20000` microseconds (20 ms) |
| 16-19 | 4 | MicrophoneSecurityID | Must match the microphone security ID configured in the u::lux project |
| 20-23 | 4 | IPAddress | Destination for audio data sent by the switch |
| 24-29 | 6 | AMSNetID | Field exists; the supplied pages do not fully describe its recording-side semantics |
| 30-31 | 2 | Reserved 2 | Must be `0` |

`RecordFlags` is a 16-bit word:

| Bit(s) | Name | Specification meaning |
|---|---|---|
| 15-8 | Reserved | Unused; set to `0` |
| 7 | RecordFilter | Not implemented |
| 6 | MicrophoneHighSensitivity | Use the microphone's highest sensitivity; otherwise use normal sensitivity |
| 5-0 | Reserved | Unused; set to `0` |

The UMP specification assigns audio transfers UDP port `0x88A4` (`34980`).
For recording, `IPAddress` is where the switch sends audio. Setting it to
`255.255.255.255` broadcasts the audio to all participants. The bridge sends
the configured `audio_target_ip`; incoming packets are received on the add-on's
UMP audio port `0x88A4` (UDP `34980`). The
`MicrophoneSecurityID` is a required project-specific value intended to prevent
unauthorized microphone use; a non-matching value prevents recording from
starting. `RecordFilter` is not implemented and remains clear. The matching
`SequenceID` and six-byte AMSNetID are retained in the audio datagram header.

The tested V2.32 `AudioStop` (`0x92`) message stops normal audio output or
recording when `StopNormal` (bit 0) is set. The bridge sends it on PTT release,
Wyoming disconnect/pause, and shutdown. It therefore stops both normal
playback and microphone recording; the protocol does not provide a separate
stop-recording control in the supplied pages.

#### Protocol-tool examples and bridge status

The protocol-tool example shows:

- Local playback: sound index `3`, volume `100`, repeats `5`, repeat delay `2500`.
- Remote playback (`0x99`): volume `100`, `PlayFlags=0x02`, sequence `1`,
  `BytesPerFrame=882`, `DelayBetweenFrames=20000`, IP `255.255.255.255`, and
  no AMSNetID value configured. Because bit 1 is set, AMSNetID checking is
  disabled for this example.
- Recording (`0x9A`): record flags `0`, microphone ID `1`, sequence `3`,
  `BytesPerFrame=882`, `DelayBetweenFrames=20000`, IP `255.255.255.255`, and an
  AMSNetID field. The protocol tool labels the value `MicrophoneID`; the UMP
  specification names the corresponding field `MicrophoneSecurityID`, which
  must be checked against the project's configured value rather than assumed
  to be universally `1`.
- An additional microphone example uses SequenceID `1` and AMSNetID
  `255.255.255.255.1.1`.
- In the protocol tool, `Wert=11` appears in the generated play message as
  `SequenceID=0x000B`. It is an arbitrary stream identifier, not an IP address;
  the audio-data packets must use the same identifier. The bridge's current
  stream uses SequenceID `1`.

The bridge's audio-only `AudioPlayRemote` (`0x99`) control uses the playback
example's `PlayFlags=0x02`, sequence `1`, `BytesPerFrame=882`,
`DelayBetweenFrames=20000`, and broadcast IP `255.255.255.255`. For the UDP
`34980` (`0x88A4`) data packets, the bridge currently prepends a tentative
8-byte header (`SequenceID=1` as 2-byte LE + `AMSNetID=[255,255,255,255,1,1]`)
before the 882-byte PCM payload. That 8-byte data-packet layout is an
unverified assumption: although the UMP 2.43 PDF changelog notes `XX_AudioStream`
moving to `USP`, no separate USP specification is present or pursued here.
Diagnostics should verify `ID-AudioPlayRemote` (`0x99`) and `ID-AudioRecord`
(`0x9A`) behavior and UDP `34980` packet framing directly against the physical
u::lux rather than assuming an external USP spec.

The bridge's Assist capture path sends `ID_AUDIORECORD` (`0x9A`) with the
configured project MicrophoneSecurityID, target IP, stream ID `1`, and 882-byte
frames, and attempts to parse the same tentative 8-byte stream/AMSNetID header
plus 882-byte PCM payload on UDP `34980`, using `AudioStop` (`0x92`) for
termination. The experimental 16-byte `ULUX` control frame and UDP port `35004`
have been removed from the bridge path.

`AudioPlayRemote` defaults to volume 100, with the Alarm flag clear; the UMP
spec allows volume changes during playback through `AudioVolume` or the
switch UI. Audio-only playback now uses the screenshot's `0x02` flags. Video
playback additionally sets `NoAudioPage` (bit 3), because changing display
pages stops active video. Both paths still require confirmation on the switch.

Hardware test on add-on 0.5.182: FFmpeg produced audio and the bridge sent 1,177
890-byte datagrams to UDP 35000 (the old, incorrect destination port), but the
switch remained silent. The local
`AudioPlayLocal` Chime does play, so the switch's audio output works; the
remaining issue is specific to `AudioPlayRemote` framing or stream handling.
The control-message fields are now documented, but do not treat remote audio as
working until the exact UDP audio-header layout is confirmed and playback is
verified on the switch.

Hardware test on add-on 0.5.183: the video displayed but there was still no
sound. The log shows 97 outgoing 890-byte audio datagrams to UDP 35000 (the old,
incorrect destination port) and 888 video datagrams to UDP 34988, with no send
error. Both outputs pause for about
five seconds in the captured interval, so the log does not establish continuous
audio reception by the switch.

Subsequent update and testing status (`0.5.195`–`0.5.205`): UDP destination port
`34980` (`0x88A4`) is now used consistently and audio stream completion was
fixed, yet hardware tests of both `AudioPlayRemote` playback and `AudioRecord`
still do not produce audio output or verified capture on the physical u::lux.
Next diagnostics must verify directly on-device whether `0x99`/`0x9A` control
messages are accepted (e.g. audio page / `audio_active` state) and inspect the
actual UDP `34980` datagram length/header emitted by the switch.

#### Audio diagnostic procedure

With `log_level: debug`, the bridge logs key diagnostics for both audio paths:

1. **Control acceptance (`0x99` / `0x9A` on UDP `34988`):**
   - `Sent UMP AudioPlayRemote ... txHex=...` records the playback control telegram. `Sent UMP AudioRecord ...` confirms the recording request without logging its microphone security ID; use a packet capture if the exact bytes need inspection.
   - `ID-State` logs include `audioActive=...` so test runs show immediately whether the switch activates its audio state (and/or switches to its audio page for streams >= 3 s).
2. **UDP `34980` packet framing:**
   - Outbound streams log `First outbound audio UDP packet sent to <ip>:34980 (<bytes> bytes, head=...)` and `Stopped outbound audio stream ... (packetsSent=..., discardedBytes=...)`.
   - Inbound packets on UDP `34980` log `Audio packet #1..#5 from <ip>:<port> (<N> bytes, head=...)` (first 32 bytes as hex) and include `head=...` on `Invalid audio packet` warnings if length/framing differs from `890` bytes.
3. **Packet capture comparison:**
   - If the switch ignores `0x99`/`0x9A` or emits no packets on `34980`, capture `udp.port == 34988 || udp.port == 34980` during a working u::lux tool run to compare the exact control and stream headers.

Reference check: XAMControl's `XAMUmpAudioPlayRemote` builds the UMP `0x99`
control message with the same field order and stream parameters, but its
`XAMUmpTelegram` audio-stream encoder is commented out. The local
`U--lux-node.js` example only sends video, and Node-RED's `UluxSoundStream`
function is an empty stub; its hard-coded sound command is `AudioPlayLocal`.
These examples validate the control message, not the audio-frame format.

### Initialization details from independent implementations

Three independent implementations provide additional interaction details. They
all concern UMP on UDP `34988`; none implements the binary Discovery detail
payloads on UDP `34984`.

#### `bpw23/ukm`

The Python project uses these transport constants:

```text
UMP / communication:  0x88AC = 34988
audio:                0x88A4 = 34980
management:           0x88A8 = 34984
frame version:        2.32
```

The project binds its actual UMP protocol listener to `34988`. Its source calls
`34984` the management port, but does not implement the `E4 80 01 02` Discovery
exchange documented in `docs/ulux-assignment-assistant-notes.md`.

Its `init_switch()` function sends a read/write UMP frame containing:

```text
08 21 00 00 BF 08 00 1F
06 2E 00 00 <page> 00
```

The first message is `ID-Control` (`0x21`) for actor `0`. The four control flag
bytes are configurable in the source; the example enables change reporting for
the available state/value changes. The second message is `ID-PageIndex`
(`0x2E`) and selects the configured initial page. This is an interaction frame,
not a read-only diagnostic request, and must not be sent by the Discovery
scanner.

`ukm` parses the first state-flags byte as follows:

| Bit | Meaning |
|---:|---|
| 0 | light sensor state |
| 1 | proximity sensor detected |
| 2 | display active |
| 3 | audio active |
| 4 | intro active |
| 5 | time requested |
| 6 | initialization requested |
| 7 | device error |

Higher state-flag bits expose hardware/sensor capabilities. The implementation
checks flags for temperature, humidity, CO2, VOC, addon input, and motion
sensors. These are UMP state information and are unrelated to the Discovery
`0x83` device-information payload.

The project sends the DateTime message every hour and when the switch sets
`TimeRequest`. Its frame layout is:

```text
0C 2F 00 00 SS MM HH DOW DD MO YY YY
```

with the year in the final two bytes in little-endian order. Its parser also
confirms that UMP messages are length-prefixed and concatenated after the
16-byte frame header.

#### `evondevelop/XAMControlUlux`

The C# implementation provides a blocking connection check and initialization:

```text
ID-State + ID-Control read requests
-> wait for ID-State and ID-Control response
-> send ID-Control when InitRequest is set
-> ID-PageCount + ID-PageIndex read requests
-> wait for both responses
-> send DateTime when TimeRequest is set
```

The source exposes these UMP message IDs:

```text
0x01  IdState
0x21  IdControl
0x0F  IdList
0x0E  PageCount
0x2E  PageIndex
0x42  EditValue
0x2F  DateTime
0x71  I2C temperature
0xA2  VideoStart
0xA1  VideoState
0x99  AudioPlayRemote
```

The C# stream waits up to approximately one second for the first state/control
pair and then for the page count/index pair. It treats the switch as initialized
only when state has been received and `InitRequest` is no longer set. If the
state is stale for more than ten seconds, it requests state/control again.

The UMP header context is configured per device as:

```text
IP:ProjectID:FirmwareVersion:SwitchID:DesignID
```

This confirms that Project ID, Firmware Version, Switch ID, and Design ID are
required interaction parameters for normal UMP traffic. They are not the
Ethernet MAC address and are not derived from the Discovery protocol ID.

The C# implementation decodes the state flags using the same low-byte mapping
shown above. Its video-state parser reads four signed 16-bit bounds after the
state flags:

```text
StateFlags  : 32-bit
BoundsLeft  : 16-bit
BoundsTop   : 16-bit
BoundsRight : 16-bit
BoundsBottom: 16-bit
```

#### `Averelll/U--lux-node.js`

The Node.js project is a practical UMP implementation rather than a Discovery
implementation. It binds to UDP `34988`, uses a 16-byte UMP header beginning
with `01 86`, and handles incoming state/page/video messages.

Its startup behavior is event driven:

1. Receive a state/control message from the switch.
2. If the state contains the initialization bit, send the Control message.
3. If the state contains the time bit, send DateTime.
4. When the dummy page or target page becomes active, request VideoState.
5. Read the video bounds and use them for subsequent video frames.

Relevant message builders in the project are:

```text
CreateActivateMessage:     06 2D 00 00 01 00
CreatePageIndexMessage:    06 2E 00 00 <page> 00
CreatePageIndexReqMessage: 04 2E 00 00
CreateVideoStateMessage:   04 A1 <actor little-endian>
CreateVideoStartMessage:   0C A2 <actor> <state flags> <sequence ID>
```

The project reads video bounds from the VideoState response and derives image
dimensions from them. Actor IDs and page IDs are design-specific. It therefore
supports the conclusion that normal UMP initialization is device/design
context dependent and must not be confused with the broadcast Discovery
handshake.

### What these repositories do not provide

None of the three repositories contains a decoder for the captured Discovery
detail responses:

```text
A8 80 01 00 ...  168-byte response
30 80 02 04 ...   48-byte response
08 80 02 00 ...    8-byte response
4F 80 83 01 ...   79-byte response
```

The repositories do provide a reliable UMP interaction model: state/control
negotiation, page metadata reads, DateTime handling, state-flag semantics, and
VideoState bounds. The 34984 payloads remain a separate proprietary management
protocol. Their opaque payloads must not be decoded using the UMP state-flag
layout without additional evidence.

## DateTime message

The reference project serializes `ID-DateTime` as:

```text
0C 2F 00 00 SS MM HH DOW DD MO YYYY
```

with the year as little-endian at the final two bytes. The current builder (`buildDateTimeMessage`) converts `Date` values into the configured local `timezone` (default `Europe/Berlin`).

## Video capability query

The PDF says `ID-VideoState` (`0xA1`) should be requested before video transmission. The PDF/reference examples use actor IDs such as `22`; the working `U--lux-node.js-master` project uses actor ID `23` for its real switch/design and sends:

```text
04 A1 16 00
```

The response provides video flags and bounds. `VideoStream` packets must use the returned bounds and the `SequenceID` negotiated during video start. A direct `VideoState` probe before initialization is not a reliable test.

The working project reads bounds from response offsets 8, 10, 12, and 14, then returns to a home page. Actor IDs and page IDs are design-specific and must not be hard-coded globally.

### Known-good Bridge UI test

The Bridge UI produced a successful initialization response for switch serial
`2888` using:

```text
FrameVersion: 2.32
UMP Device ID: 93
```

Observed response messages:

```text
0x01 ID-State
0x21 ID-Control
0x0E ID-PageCount
0x2E ID-PageIndex
```

Observed decoded values in that test:

```text
PageCount:    6
PageIndex:    3
ControlFlags: 0x00000800
```

This is a confirmed working baseline for that switch/firmware combination. It
must not be generalized to every u::lux switch without another test.

## Current diagnostic strategy

The safe diagnostic sequence should be:

```text
ID-State request
  -> parse ID-State / InitRequest / TimeRequest
ID-Control response when InitRequest is set
ID-DateTime response when TimeRequest is set
ID-IDList / ID-PageCount observation
ID-VideoState request only after initialization
```

The diagnostic UI should retain and display TX/RX hex for every step. No actor value, page, edit value, or other Loxone control write should be sent during diagnostics.

The Bridge `Probe UMP` action now starts with the combined request frame used by
the working configuration software:

```text
04 01 00 00 04 21 00 00 04 0E 00 00 04 2E 00 00
```

This is intentionally a read/request-only diagnostic frame. The next test
should compare its TX hex and the received RX hex with the Protocoltest view.

## Discovery capture findings

The configuration software sends a 48-byte UDP discovery request to `255.255.255.255:34984`. Switches answer with 228-byte responses beginning with:

```text
e4 80 01 02
```

The discovery response is not readable text. It contains repeated/binary data. The current implementation reliably extracts IP, protocol ID, sequence, timestamp, raw hex, and MAC through the host neighbor table. The serial number is not decoded from the discovery payload; a MAC-suffix calculation may be retained only as an explicitly labeled candidate and can be wrong (for example, MAC suffix `0314` yields candidate `788`, while the confirmed device serial is `456`).

## Full UMP v2.43 Protocol Implementation (Bridge 0.5.49+)

The bridge implements the complete standard u::Lux Message Protocol (UMP v2.43) on UDP port `34988`.

### Standard UMP Message IDs

| Message ID | Hex | Name | Direction | Description |
|---|---|---|---|---|
| 1 | `0x01` | `State` | Switch -> Host / Host -> Switch | Device state flags (16-bit status & capability bits) |
| 3 | `0x03` | `Lux` | Switch -> Host | Ambient light intensity (lux) |
| 14 | `0x0E` | `PageCount` | Switch -> Host | Number of configured pages |
| 15 | `0x0F` | `IdList` | Switch -> Host | List of actor IDs active on the current page |
| 33 | `0x21` | `Control` | Bidirectional | Control flags (event reporting masks) |
| 45 | `0x2D` | `Activate` | Host -> Switch | Display standby / wake-up activation |
| 46 | `0x2E` | `PageIndex` | Bidirectional | Active page number (1-based index) |
| 47 | `0x2F` | `DateTime` | Host -> Switch | Date and time synchronization |
| 65 | `0x41` | `IdValue` | Switch -> Host | Actuator value change event (actor ID + Int32) |
| 66 | `0x42` | `EditValue` | Bidirectional | Currently edited value on display |
| 67 | `0x43` | `RealValue` | Bidirectional | Real actor value (encoded as signed 16-bit tenths in V2.32) |
| 68 | `0x44` | `IdLed` | Bidirectional | Four-channel LED colors, blink modes, and override flag |
| 69 | `0x45` | `IdText` | Host -> Switch | Text display overlay for configurable text fields |
| 81 | `0x51` | `IdEvent` | Switch -> Host | Hardware key state bitfield (`KeyState` bits 0..3) |
| 113 | `0x71` | `Temperature` | Switch -> Host | Ambient temperature sensor reading (0.1 °C steps) |
| 114 | `0x72` | `Humidity` | Switch -> Host | Relative humidity sensor reading (0.1 % steps) |
| 115 | `0x73` | `CO2` | Switch -> Host | Carbon dioxide sensor reading (ppm) |
| 116 | `0x74` | `IN2` | Switch -> Host | Binary hardware input states (2 digital inputs) |
| 117 | `0x75` | `VOC` | Switch -> Host | Volatile Organic Compounds sensor reading (ppb/ppm) |
| 145 | `0x91` | `AudioVolume` | Host -> Switch | Tested V2.32 mapping: set master audio volume (0..100) |
| 146 | `0x92` | `AudioStop` | Host -> Switch | Tested V2.32 mapping: stop normal audio output/recording or alarm output by flags |
| 150 | `0x96` | `AudioPlayLocal` | Host -> Switch | Older/reference mapping; not authoritative for the tested V2.32 device |
| 151 | `0x97` | `AudioStop` | Host -> Switch | Older/reference mapping; not authoritative for the tested V2.32 device |
| 152 | `0x98` | `AudioPlayLocal` | Host -> Switch | Tested V2.32 mapping: trigger internal chime sound index and volume |
| 153 | `0x99` | `AudioPlayRemote` | Host -> Switch | Configure the switch to receive a remote audio stream |
| 154 | `0x9A` | `AudioRecord` | Host -> Switch | Configure microphone recording and stream destination |
| 161 | `0xA1` | `VideoState` | Bidirectional | Screen bounds and video rendering capabilities |
| 162 | `0xA2` | `VideoStart` | Host -> Switch | Start video stream session with sequence token |
| 163 | `0xA3` | `VideoStream` | Host -> Switch | Encoded display frame / tile video packet |
| 164 | `0xA4` | `VideoStop` | Host -> Switch | Terminate video streaming session |
| 177 | `0xB1` | `KeyAction` | Switch -> Host | Spec-referenced key press / release action (not observed on tested V2.32; uses `0x51` `IdEvent` instead) |
| 193 | `0xC1` | `Config` | Bidirectional | Device configuration parameter access |

### TestCenter request catalog (V2.32)

The TestCenter request dropdown provides a useful device-side catalog. The
following entries were visible for the tested V2.32 design and should be
treated as the practical request surface, separate from the standard message
table above:

| TestCenter entry | ID | Current interpretation |
|---|---:|---|
| `ID_STATE` | `0x01` | State flags and capability/validity bits |
| `ID_INIT` | `0x02` | Initialization request/response |
| `ID_LUX` | `0x03` | Direct Switch ambient-light query |
| `ID_SIGNATURE` | `0x08` | Device/project signature query |
| `ID_PAGECOUNT` | `0x0E` | Number of configured pages |
| `ID_IDLIST` | `0x0F` | Actor IDs on the current page |
| `ID_CONTROL` | `0x21` | Control/event-reporting flags |
| `ID_ACTIVATE` | `0x2D` | Wake or standby control |
| `ID_PAGEINDEX` | `0x2E` | Current page query/set |
| `ID_DATETIME` | `0x2F` | Date/time synchronization |
| `ID_EDITVALUE` | `0x42` | Edit-value actor channel |
| `ID_REALVALUE` | `0x43` | Real-value actor channel |
| `ID_LED` | `0x44` | Switch LED query/control |
| `ID_TEXT` | `0x45` | Text query/control |
| `ID_I2C_TEMPERATURE` | `0x71` | Temperature from I2C add-on |
| `ID_I2C_HUMIDITY` | `0x72` | Humidity from I2C add-on |
| `ID_I2C_CO2` | `0x73` | CO2 I2C channel |
| `ID_I2C_IN2` | `0x74` | Two-input I2C channel |
| `ID_I2C_VOC` | `0x75` | VOC I2C channel |
| `ID_IR` | `0x81` | Infrared request; response payload not decoded yet |
| `ID_AUDIO_VOLUME` | `0x91` | Master volume on the tested V2.32 device |
| `ID_AUDIO_STOP` | `0x92` | Stop audio on the tested V2.32 device |
| `ID_AUDIO_PLAYLOCAL` | `0x98` | Play a local sound index |
| `ID_AUDIO_PLAYREMOTE` | `0x99` | Remote audio stream/control channel |
| `ID_VIDEO_STATE` | `0xA1` | Video capability/state query |
| `ID_VIDEO_START` | `0xA2` | Start video session |

The screenshots also show the TestCenter can enable individual state and
control flags for LightSensor, ProximitySensor, MotionDetector, LUX,
I2C-Temperature, I2C-Humidity, I2C-CO2, I2C-IN2, and I2C-VOC. These checkboxes
select reporting capabilities; they do not add hardware to the Switch.

### Additional V2.32 observations

- `ID_I2C_IN2 (0x74)` responded with `InputState=0x00, Valid=0`.
- `ID_I2C_VOC (0x75)` responded with `VOC=0 ppm, Valid=0`.
- `ID_AUDIO_VOLUME (0x91)` responded with `Lautstaerke=100`.
- `ID_VIDEO_STATE (0xA1)` responded with `StateFlags=0x0` and display bounds
  `Left=0, Top=0, Right=0, Bottom=0` while no video session was active.
- `ID_VIDEO_START (0xA2)` is accepted as a request by the TestCenter; the
  visible exchange does not yet prove a complete image-stream session.
- `ID_IR (0x81)` was sent, but no decoded IR response is visible in this
  capture.

### Text layout evidence

The u::lux configuration screenshots show `Funktionslayout 2` assigned to
`Actor-ID 23`. That layout contains a field named `Text`. The visible `23` is
therefore the actor ID, not the UMP text-field index. The separate UMP text
index is not displayed in the configuration view and remains a small index
(`0..9`) in the current builder. The configured layout should therefore be
tested with its assigned actor `23`, while the independent TestCenter probe
below must use its explicitly shown actor `1` and text ID `2`.

The TestCenter text probe additionally shows `Actor-ID=1`, `Text-ID=2`, text
`TEXT ID2_RANDOM1076!`, and an inner message length of 34 bytes. The bridge
builder now includes the observed trailing padding byte and encodes the
four-byte color area as RGB565 plus reserved bytes; white is `0xFFFF`, matching
the TestCenter display.

---

### Inbound Message Telegram Decoding

Each message inside a received UMP frame starts with a 4-byte header:
`[Length_LE: 2 bytes] [MessageID: 1 byte] [ActorID: 1 byte] [Payload: N bytes]`

#### 1. StateFlags (`0x01`)
The 32-bit state word exposes both operational states and hardware sensor flags:
- `bit 0`: `light` (threshold reached)
- `bit 1`: `proximity` (near-field detection)
- `bit 2`: `display_active` (0 = standby/screensaver, 1 = awake)
- `bit 3`: `audio_active` (chime currently playing)
- `bit 4`: `intro_active` (boot/splash sequence running)
- `bit 5`: `time_request` (switch requires `0x2F DateTime`)
- `bit 6`: `init_request` (switch requires `0x21 Control`)
- `bit 7`: `device_error` (hardware fault detected)
- `bit 11`: `motion_detector` (motion detector currently active)
- `bit 12`: `lux_valid` (light sensor hardware present and valid)
- `bit 24`: `temperature_valid` (temperature sensor present and valid)
- `bit 25`: `humidity_valid` (humidity sensor present and valid)
- `bit 26`: `co2_valid` (CO2 sensor present and valid)
- `bit 27`: `in2_valid` (binary inputs IN2 present and valid)
- `bit 28`: `voc_valid` (VOC sensor present and valid)
- `bit 29`: `motion_detector_valid` (motion detector hardware present and valid)

#### 2. Sensors
- **Temperature (`0x71`)**: Signed 16-bit little-endian divided by 10.0 (e.g. `257` = 25.7 °C).
- **Humidity (`0x72`)**: Unsigned 16-bit little-endian divided by 10.0 (e.g. `588` = 58.8 % rH).
- **CO2 (`0x73`)**: Signed 16-bit integer in ppm (`400..4000`). Values `-1` indicate sensor warmup, `-2` sensor error.
- **VOC (`0x75`)**: Signed 16-bit integer in ppb/ppm (`125..600`). Values `-1` warmup, `-2` error.
- **Ambient Light (`0x03`)**: Unsigned 16-bit integer in lux.
- **Binary Inputs IN2 (`0x74`)**: Bit 0 = Input 1, Bit 1 = Input 2.

#### 3. Navigation & Pages
- **PageIndex (`0x2E`)**: Payload contains 2-byte word: active page (1-based index).
- **PageCount (`0x0E`)**: Payload contains 2-byte word: total number of pages configured on device.
- **IdList (`0x0F`)**: Payload contains an array of 2-byte actor IDs configured on the active page.

#### 4. Actor Values
- **EditValue (`0x42`)**: Actor ID at byte offset 3, 32-bit signed integer value at offset 4..7.
- **RealValue (`0x43`)**: Actor ID at byte offset 3, IEEE 754 32-bit single-precision float.
- **IdValue (`0x41`)**: Actor ID at byte offset 3, 32-bit signed integer.

#### 5. Initialization and tested V2.32 audio

The TestCenter sends `ID_INIT (0x02)` with `InitFlags=0x0003` and
`InitCode=0x5AA5` before activation and later control actions. For the tested
V2.32 switch, the confirmed audio IDs are `0x91` volume, `0x92` stop,
`0x98` local playback, `0x99` remote playback, and `0x9A` recording.

`ID_INIT` is a separate UMP telegram. It must not be concatenated into the
same telegram as `ID_ACTIVATE`, `ID_PAGEINDEX`, or audio messages; the
TestCenter uses separate six-/16-byte control packets for those commands.

#### 6. Text Overlay (`0x45`)

The TestCenter capture confirms an outbound `ID_TEXT` message to Actor `1`
with `TextID=5` and a variable-length text payload (`TEXT ID5_RANDOM70862`).
The message contains color bytes, text/visibility flags, and a null-terminated
text string. This matches the bridge `buildTextMessage()` layout and confirms
that text overlays are a separate UMP actor feature, not part of page rendering.

#### 7. Video State (`0xA1`)
- State flags: 32-bit LE word at offset 4..7.
- Bounds: Left (X1, Int16LE), Top (Y1, Int16LE), Right (X2, Int16LE), Bottom (Y2, Int16LE).
- Total dimensions: `Width = Right - Left`, `Height = Bottom - Top`.

---

### Outbound Telegram Builders (`src/ump/builder.js`)

All outbound telegrams are formatted inside the 16-byte UMP header using `buildTelegramForDevice(deviceId, frameVersion, ...messageBuffers)`.

- `buildPageIndexMessage(pageIndex)`: Sets the current active page (`0x2E`).
- `buildActivateMessage({ activate, deactivate })`: Activates display or puts into standby (`0x2D`).
- `buildIdInitMessage()`: Sends `InitFlags=0x0003`, `InitCode=0x5AA5` (`0x02`).
- `buildEditValueMessage(actorId, editValue)`: Updates an actor's edit value (`0x42`).
- `buildRealValueMessage(actorId, realValues)`: Sends 1 to 4 16-bit signed real values (`0x43`).
- `buildLedMessage(actorId, leds)`: Controls the 4 status LEDs (`0x44`).
- `buildTextMessage(actorId, textId, text, options)`: Sends or removes a custom text overlay (`0x45`).
- `buildAudioPlayLocalMessage({ soundIndex, volume, ... })`: Plays internal chime (`0x98` on V2.32).
- `buildAudioPlayRemoteMessage(...)`: Configures remote audio playback (`0x99`).
- `buildAudioRecordMessage(...)`: Configures microphone recording (`0x9A`).
- `buildAudioStopMessage({ stopNormal, stopAlarm })`: Stops normal playback and recording (`0x92` on V2.32).
- `buildAudioVolumeMessage(volume)`: Sets master volume 0..100 (`0x91` on V2.32).
- `buildVideoStateRequest(actorId)`: Requests video capability bounds (`0xA1`).
- `buildVideoStartMessage(sequenceId, actorId)`: Starts video stream session (`0xA2`), default actor `1`.
- `buildVideoStopMessage(sequenceId)`: Stops video streaming session (`0xA4`).
- `buildVideoStreamTelegram(...)`: Sends the reference 12-byte stream metadata
  header with sequence, line range, and RGB565 payload. The ACK request is
  stream flag bit 0; a descriptor-only 16-byte `0x8602` telegram is the ACK.
- Sensor & diagnostic queries: `buildTemperatureRequest()`, `buildHumidityRequest()`, `buildCO2Request()`, `buildVOCRequest()`, `buildIN2Request()`, `buildLuxRequest()`, `buildIRRequest(actorId)`, `buildPageCountRequest()`, `buildPageIndexRequest()`, `buildIdListRequest()`.

---

### Home Assistant Events

When UMP packets arrive on UDP `34988`, the bridge fires the following HA events:
- `ulux_state`: `{ switch_id, state_flags, is_active, proximity, light, audio, init_request, time_request, raw_flags }`
- `ulux_sensor`: `{ switch_id, sensor_type, value, unit }`
- `ulux_page`: `{ switch_id, page, page_count }`
- `ulux_value`: `{ switch_id, actor_id, value, value_type }`
- `ulux_action`: `{ switch_id, key, action }`
- `ulux_key_action`: `{ switch_id, key, action, press_duration_ms }`, where
  `action` is `hit`, `make`, or `break`.

The bridge publishes `ulux_sensor`, `ulux_event`, and `ulux_key` immediately
when the device sends corresponding telegrams. The HA integration consumes
these events directly. Temperature, humidity, and motion may therefore come
from an external sensor integrated into the u::lux/Loxone setup; they are not
assumed to be physically measured by the Switch itself. The Lux value is the
separate ambient-light sensor message (`0x03`) from the Switch.

For outbound `ID_LED (0x44)`, the u::lux switch accepts one four-channel
message containing one color byte per LED slot:

```text
ActorID=<actor>&LEDColor[0..3]=<combined byte>
```

On the wire the message stores the four combined color bytes at offsets 4-7.
Each combined color value is interpreted as:

```text
bits 0..2  color code (0..7)
bits 4..6  blink mode (0..7)
bit 7      UMP override flag
```

The TestCenter LED sequence changes the LED byte values, but the color-name
mapping for codes `0..7` still needs one controlled test per color. The bridge
exposes the raw byte and decoded fields so that mapping can be completed
without losing information.

The IR request is `ID_IR (0x81)` with Actor-ID `1`. The bridge sends this
request during polling and emits any response as `ulux_ir` with raw hexadecimal
payload until its response layout is confirmed.

The TestCenter key test confirms `ID_EVENT (0x51)` as the physical key-state
message. For Actor `0x14`, `KeyState=0x01` means the first key is pressed and
`KeyState=0x00` means it is released. The corresponding `State` frames also
toggle the display-active bit (`0x23000004` versus `0x23000000`).

The microphone stream is directed, not broadcast by default: `AudioRecord`'s
`IPAddress` determines the receiving host. Configure `audio_target_ip` as the
reachable HA/add-on host address. Audio packets arrive on the add-on's
UMP audio port `0x88A4` (UDP `34980`); the UMP control messages and key events
continue to use UDP port `34988`.

The tested V2.32 device is an exception to the generic RealValue description:
the TestCenter reports four values such as `0.3`, `1.4`, `2.5`, and `3.6`,
which are encoded as signed 16-bit fixed-point values in tenths. The bridge
decodes these V2.32 values accordingly.

The Bridge UI accepts human page numbers starting at 1 and converts them to
the zero-based UMP page index. HA `page_index` requests use the zero-based
form explicitly.

Key presses are exposed as `ulux_key` edge events and as HA binary sensors
`Key 1` through `Key 4`. LED output commands are implemented, but the current
UMP input decoder now handles the confirmed inbound `ID_LED (0x44)` response.
HA exposes `LED 1` through `LED 4` with color code, blink mode, override,
active, and raw-byte attributes.

---

### MQTT Interface

When MQTT mode is enabled (`mode.mqtt: true`), the bridge publishes telemetry and accepts commands.

#### Telemetry Topics
- `<base_topic>/<device_key>/state` & `.../event/state`: Device registry / decoded state JSON.
- `<base_topic>/<device_key>/sensor/<type>`: Sensor values (`temperature`, `humidity`, `co2`, `voc`, `in2`, `lux`).
- `<base_topic>/<device_key>/page` & `.../page/state`: Current page payload and index.
- `<base_topic>/<device_key>/actor/<actor_id>/value` (plus `.../edit_value`, `.../real_value`): Individual actor values.
- `<base_topic>/<device_key>/led` & `.../event/{key,key_action,ir,video_state,raw}`: Hardware LED, key, IR, video, and raw events.

#### Command Topics (wildcard subscription `<base_topic>/+/cmd/#`, using `mqttDeviceKey()` = `serial_number` / `serial_number_candidate` / `unresolved`)
- `<base_topic>/<device_key>/cmd/display/image` (and `cmd/video` alias): Stream a single image (`url`, `base64`, `path`, or `solid_color`)
- `<base_topic>/<device_key>/cmd/display/video`: Stream a local file or network video URL via FFmpeg
- `<base_topic>/<device_key>/cmd/page` (or `cmd/set_page`): Payload `{"page_index": 1}` or plain string `"1"`
- `<base_topic>/<device_key>/cmd/activate` (or `cmd/set_active`): Payload `{"active": true}`
- `<base_topic>/<device_key>/cmd/set_led`: Payload with `actor_id` and `leds` array
- `<base_topic>/<device_key>/cmd/text` (or `cmd/set_text`): Payload `{"actor_id": 1, "text_id": 0, "text": "Hello"}`
- `<base_topic>/<device_key>/cmd/value`: Payload `{"actor_id": 5, "edit_value": 42}`
- `<base_topic>/<device_key>/cmd/audio/play` (or `cmd/play_sound`): Payload `{"sound_index": 1, "volume": 80}`
- `<base_topic>/<device_key>/cmd/audio/stop` (or `cmd/stop_audio`): Empty payload or `{}`
- `<base_topic>/<device_key>/cmd/audio/volume` (or `cmd/set_volume`): Payload `{"volume": 75}`
- `<base_topic>/<device_key>/cmd/audio/record/start` & `cmd/audio/record/stop`: Start/stop UMP microphone recording
- `<base_topic>/<device_key>/cmd/raw`: Payload `{"hex": "0186..."}`

