'use strict';

/**
 * Device registry schema and record definition.
 * 
 * A device record represents a u::Lux Switch that has been discovered or
 * manually registered. Records persist across addon restarts and track both
 * device state (online/offline, last_seen) and Home Assistant linkage (linked_entry_id).
 *
 * Schema versioning: Allows safe migrations when the record structure changes.
 */

const REGISTRY_VERSION = 1;

/**
 * Create a new device record.
 * @param {object} data - Device data: { switch_id, name?, ip?, port? }
 * @returns {object} Device record with metadata
 */
function createDeviceRecord(data) {
  const now = new Date().toISOString();
  return {
    switch_id: (data.switch_id || '').toUpperCase(),
    name: data.name || `u::Lux Switch (${data.switch_id})`,
    ip: data.ip || '',
    port: data.port || 34988,
    geekmagic_port: data.geekmagic_port ?? null,
    discovery_port: data.discovery_port || 34984,
    mac_address: data.mac_address || data.switch_id || '',
    protocol_id: data.protocol_id || '',
    ump_device_id: data.ump_device_id ?? null,
    ump_frame_version: data.ump_frame_version ?? 0x0232,
    ump_project_id: data.ump_project_id ?? null,
    ump_firmware_version: data.ump_firmware_version ?? null,
    ump_switch_id: data.ump_switch_id ?? null,
    ump_design_id: data.ump_design_id ?? null,
    serial_number: data.serial_number || null,
    serial_number_candidate: data.serial_number_candidate || null,
    serial_number_source: data.serial_number_source || null,
    sync_detail: data.sync_detail || null,
    mqtt_discovery: Boolean(data.mqtt_discovery),
    ha_delete_requested: Boolean(data.ha_delete_requested),
    ump_device_address: data.ump_device_address || null,
    ump_packet_id: data.ump_packet_id ?? null,
    ump_message_ids: data.ump_message_ids || [],
    ump_state_flags: data.ump_state_flags ?? null,
    ump_control_flags: data.ump_control_flags ?? null,
    ump_page_count: data.ump_page_count ?? null,
    ump_page_index: data.ump_page_index ?? null,
    ump_last_seen: data.ump_last_seen || null,
    ump_probe_status: data.ump_probe_status || 'not tested',
    ump_probe_requested_at: data.ump_probe_requested_at || null,
    ump_probe_error: data.ump_probe_error || null,
    ump_tx_hex: data.ump_tx_hex || null,
    ump_rx_hex: data.ump_rx_hex || null,
    sensors: data.sensors || {},
    state: data.state || null,
    current_page: data.current_page ?? null,
    page_count: data.page_count ?? null,
    actor_ids: data.actor_ids || [],
    video_state: data.video_state || null,
    leds: data.leds || [],
    keys: data.keys || null,
    ir: data.ir || null,
    online_status: 'unknown',
    last_seen: null,
    discovered_at: now,
    created_at: now,
    linked_entry_id: null, // Home Assistant config entry ID when linked
    metadata: {}, // Extensible for future fields (model, firmware, etc.)
  };
}

/**
 * Validate a device record.
 * @param {object} record
 * @returns {{ valid: boolean, errors: string[] }}
 */
function validateDeviceRecord(record) {
  const errors = [];

  if (!record.switch_id) {
    errors.push('switch_id is required');
  } else if (!/^[0-9A-F]{2}(:[0-9A-F]{2}){5}$/i.test(record.switch_id)) {
    errors.push('switch_id must be a valid MAC address (XX:XX:XX:XX:XX:XX)');
  }

  if (!record.name || typeof record.name !== 'string') {
    errors.push('name must be a non-empty string');
  }

  if (record.ip && !/^(\d{1,3}\.){3}\d{1,3}$/.test(record.ip)) {
    errors.push('ip must be a valid IPv4 address');
  }

  if (record.port && (typeof record.port !== 'number' || record.port < 1 || record.port > 65535)) {
    errors.push('port must be a number between 1 and 65535');
  }

  if (
    record.geekmagic_port !== null &&
    record.geekmagic_port !== undefined &&
    (!Number.isInteger(record.geekmagic_port) || record.geekmagic_port < 1 || record.geekmagic_port > 65535)
  ) {
    errors.push('geekmagic_port must be a number between 1 and 65535');
  }

  return {
    valid: errors.length === 0,
    errors,
  };
}

/**
 * Normalize a device record to the current schema version.
 * Used for migrations when the schema changes.
 * @param {object} record
 * @param {number} fromVersion
 * @returns {object} Migrated record
 */
function migrateDeviceRecord(record, fromVersion) {
  const migrated = { ...record };
  const name = String(migrated.name || '').trim();
  const lowerName = name.toLowerCase();
  const generatedMacName = /^u::lux [0-9a-f]{2}(:[0-9a-f]{2}){5}$/i.test(name);
  const generatedName = !name
    || lowerName === 'unknown'
    || lowerName.startsWith('u::lux device (')
    || lowerName.startsWith('u::lux switch (')
    || generatedMacName;

  if (migrated.serial_number && generatedName) {
    migrated.name = `u::lux Switch (${migrated.serial_number})`;
  }
  return migrated;
}

module.exports = {
  REGISTRY_VERSION,
  createDeviceRecord,
  validateDeviceRecord,
  migrateDeviceRecord,
};
