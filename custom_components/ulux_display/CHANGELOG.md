# u::lux Display HACS Integration Changelog

## 0.2.51

- Allow the media player to stream direct HTTP(S) audio URLs through the bridge.

## 0.2.50

- Add a Devices-panel button for the bundled Centaur MPG video stream.

## 0.2.49

- Add a Video stream test button to each device card in the Devices panel.

## 0.2.48

- Poll the bridge registry for physical page changes independently of HA events.

## 0.2.47

- Recalculate layout slots from the renderer dimensions before every draw.

## 0.2.46

- Preserve stream settings when migrating entries without configured display views.

## 0.2.45

- Render the fallback clock across the complete display instead of the welcome tiles.
- Use Home Assistant's configured timezone for the clock.

## 0.2.44

- Prevent the regular renderer from overwriting the active video test stream.
- Ensure the test stream's first frame is sent without per-packet ACK delays.

## 0.2.43

- Preserve existing integration options when saving the options form.
- Apply the video-test setting immediately to an active stream.

## 0.2.42

- Added an animated video test pattern with a frame-changing color-bar pattern.
- Added page-triggered and service-triggered video test controls.

## 0.2.41

- Replace the Home Assistant interval callback with a dedicated stream task so
  periodic image uploads continue after the initial snapshot.

## 0.2.40

- Run configured stream uploads directly instead of through the coordinator
  polling lifecycle, which could stop after the first image.

## 0.2.39

- Bypass the coordinator request debouncer for configured display streams so
  the refresh rate is applied reliably.

## 0.2.38

- Updated Marketplace installation documentation for Home Assistant 2026.11.
- Documented the configurable bridge hook for page-change event testing.

## 0.2.37

- Use Home Assistant's scheduled interval helper for reliable periodic snapshot refreshes.

## 0.2.36

- Use the Home Assistant coordinator scheduler for reliable periodic snapshots.

## 0.2.35

- Start the configured snapshot stream automatically when the integration loads.

## 0.2.34

- Remove the modulo-based actor-to-key heuristic that incorrectly mapped actor 10 to Key 2.

## 0.2.33

- Include the configured physical stream page and display activation with every HACS snapshot upload.

## 0.2.32

- Preserve `assigned_views` when updating config-entry options instead of falling back to the legacy clock view.

## 0.2.31

- Keep the `Display Preview` image entity synchronized with periodic stream snapshots.

## 0.2.30

- Keep the HACS renderer active on Stream Page instead of falling back to the device built-in clock/theme.

## 0.2.29

- Render HACS views at the actual 176x184 HA Stream frame size instead of 240x240.

## 0.2.28

- Start a real periodic snapshot refresh loop while the configured Stream Page is active.

## 0.2.27

- Setting `Stream Page` now selects the physical page immediately and starts or stops periodic snapshot streaming.

## 0.2.26

- Added Home Assistant services for local sound, volume, page, active state, LEDs, and text overlays.
- Added the confirmed LED color/blink encoding to the service surface.
- Documented `ulux_key_action` events for `hit`, `make`, and `break` with press duration.

## 0.2.25

- Fixed `ulux_event` key snapshots being discarded before updating HA Key 1-4 sensors.

## 0.2.24

- Applied first-packet key snapshots so the initial physical key press is visible in HA.
- Matched bridge events by MAC switch ID or configured IP.

## 0.2.23

- Added event-driven LED 1-4 sensors with color, blink-mode, override, active, and raw attributes.

## 0.2.22

- Added event-driven `Key 1` through `Key 4` binary sensors.
- Fixed physical next/previous page fallback when no local HA views are configured.
- Applied physical Active wake/standby and page control through the learned UMP device parameters.

## 0.2.21

- Switched UMP sensor and state updates to the bridge's event bus events.
- Kept the bridge registry request only as an initial startup snapshot.
- Motion, proximity, inputs, display state, audio state, and sensor values now update immediately when events arrive.

## 0.2.20

- Fixed physical Active wake/standby control.
- Added live UMP sensor and binary-state entities backed by bridge registry polling.
- Added physical page navigation support through the bridge control path.

## 0.2.19

- Added UMP sensors for temperature, humidity, CO2, VOC, and illuminance.
- Added binary sensors for motion, proximity, light state, audio activity, and display activity.
- Connected the Active control to physical u::lux wake/standby commands.
- Added bridge-registry state polling for live UMP values.

## 0.2.18

- Added the newer GeekMagic-compatible themes: watchOS, StandBy, Night, Blueprint, Ink, Aurora, and Brutal.
- Kept all themes on the existing Pillow renderer and u::lux transport.

## 0.2.17

- Fixed integration startup on Home Assistant versions without `async_track_event` by using the native event bus listener API.

## 0.2.16

- Ported compatible non-rendering GeekMagic updates without replacing the existing Pillow renderer.
- Added the Date / Time widget with relative, date, time, datetime, custom, and entity-attribute formats.
- Added configurable Stream Page and Stream Refresh Rate entities.
- Added page-event-driven image streaming through the u::lux UMP Bridge with rate limiting up to 5 FPS.

## 0.2.15

- Added a `media_player` entity for local u::lux sounds, stop, and volume control.
- Added the `ulux_display.configure_audio` service for microphone and speaker control through the bridge.
- Added documented integration points for the bridge audio WebSocket and future Assist Satellite support.

## 0.2.14

- Process bridge-requested HA deletions through a separate pending-deletions endpoint while keeping Discovery visible.

## 0.2.12

- Clear stale bridge deletion requests when a device is linked to a newly created HA config entry.
- Prevent newly created HA devices from being removed by an earlier deletion request.

## 0.2.11

- Removing a Home Assistant config entry now unlinks it from the Bridge Registry instead of deleting the registry device.
- Discovery and imported Bridge Registry devices remain available for later HA setup.

## 0.2.10

- Process bridge-requested HA deletions immediately at integration startup and with a named periodic callback.
- Added explicit logging after a requested HA config entry is removed.

## 0.2.9

- Added HA-side processing of bridge-requested device deletions.
- Removed automatic creation of all bridge registry devices at integration startup.
- Added wizard support for manual setup, selecting one registry device, or importing all unconfigured registry devices.
- Registry metadata is used for serial-based device names, MAC addresses, and protocol IDs.
- Added per-device MQTT Discovery option in the Home Assistant device settings.

## 0.2.8

- Enriched manual setup from an existing bridge registry record when available.
- Manual setup now retains registry serial number, MAC address, and protocol metadata.

## 0.2.7

- Removed the unverified software database ID from device metadata.
- Kept the confirmed discovery metadata and serial-number inference explicit.

## 0.2.6

- Added wizard-only Home Assistant device creation.
- Prevented automatic creation of all bridge registry devices during integration startup.

## 0.2.5

- Exposed discovered MAC and serial information in Home Assistant DeviceInfo.
- Improved serial number handling for Home Assistant device metadata.

## 0.2.4

- Added per-device MQTT Discovery configuration support.
- Added Home Assistant device linking to the bridge registry.
