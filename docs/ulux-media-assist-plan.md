# u::lux Media, Streaming und Assist

- [x] Wyoming-TCP-Satellit mit `describe`, `run-pipeline`, Audioeingang und Audioausgang bereitstellen.
- [ ] `assist_satellite`-Entitaet in HA als zusaetzliche native Darstellung anbinden.

## Ziel

Der u::lux soll in Home Assistant als Medienausgabe und als Push-to-talk-Assist-Satellit nutzbar werden:

- Audio und Radio ueber eine `media_player`-Entitaet.
- Video- und Kamerastreams ueber denselben Medienpfad, sofern das UMP-Videoformat unterstuetzt wird.
- Mikrofonsteuerung ueber eine `assist_satellite`-Entitaet.
- Aktivierung des Mikrofons per u::lux-Taste oder Home-Assistant-Ereignis, nicht dauerhaft.
- Seitengebundene Streams: Beim Wechsel auf eine konfigurierte Seite startet ein Stream; beim Verlassen endet er.
- Die normale Dashboard-Renderpipeline und der UMP-Stream duerfen sich nicht gegenseitig ueberschreiben.

## Zielarchitektur

```text
Home Assistant Assist / Music Assistant
                |
       media_player / assist_satellite
                |
        u::lux Display Integration
                |
         HTTP/WebSocket Bridge API
                |
          u::lux UMP Bridge
                |
       UMP audio/video over UDP
                |
              u::lux
```

Die Bridge bleibt der einzige Besitzer der UMP-/UDP-Kommunikation. Die Home-Assistant-Integration steuert Entitaeten, Services und Zustandsabbildung.

## Audio-Netzwerkarchitektur (Steuerpfad bestaetigt, Datenpaket-Header noch unbestaetigt)

- UMP-Steuerkanal: UDP `34988` fuer `AudioRecord` (`0x9A`), `AudioPlayRemote`
  (`0x99`), `AudioVolume` (`0x91`) und `AudioStop` (`0x92`).
- Audio-Datenkanal: UDP `34980` (`0x88A4`). Die Bridge verwendet aktuell als
  **vorlaeufige, unbestaetigte Arbeitsannahme** einen 8-Byte-Header
  (`SequenceID` + `AMSNetID`) vor 882 Bytes 22.05-kHz-Mono-PCM; im Test am
  u::lux liefern sowohl Wiedergabe (`AudioPlayRemote`) als auch Aufnahme
  (`AudioRecord`) bisher noch kein funktionierendes Audio. Eine separate
  USP-Spezifikation liegt nicht vor und wird nicht vorausgesetzt — die
  Pruefung erfolgt direkt ueber `0x99`/`0x9A` und reale `34980`-Pakete.
- `AudioRecord` traegt die Ziel-IP, aber keinen Ziel-Port. Die Ziel-IP muss
  ueber `audio_target_ip` auf den erreichbaren HA-/Add-on-Host zeigen; der
  Bridge-Empfangsport ist `audio_port` (`34980`).
- `AudioStop` mit `StopNormal` beendet sowohl normale Wiedergabe als auch
  Mikrofonaufnahme.

Der Bridge-Audiotransport ist ein separater UDP-Socket auf Port `34980`. Er
dekodiert neben generischen PCM-/A-Law-Formaten aktuell den vorlaeufigen
8-Byte-Header. Wyoming nimmt fuer u::lux nur Stream-ID `1` an und sendet
Lautsprecher-PCM mit demselben unbestaetigten Header zurueck.

Home Assistant kann die Aufnahme ueber `ulux_display.configure_audio`
steuern. Die fruehere proprietaere 16-Byte-`ULUX`-ControlMessage auf UDP
`35004` wird nicht mehr verwendet. Die projektgebundene
`assist_mic_security_id` ist fuer `AudioRecord` erforderlich; UMP unterstuetzt
nur normale oder hohe Mikrofonempfindlichkeit, keinen kontinuierlichen Gain.

## Umsetzungsstand

### Erledigt: Media-Player-Ausgabe

Die Integration stellt jetzt pro u::lux eine `media_player`-Entitaet bereit. Sie nutzt die vorhandenen Bridge-Endpunkte fuer:

- `sound://<index>` zur Wiedergabe eines lokal im u::lux gespeicherten Sounds.
- Direkte HTTP(S)-Audioquellen ueber `AudioPlayRemote`; die Bridge uebernimmt
  das FFmpeg-Decoding und den UMP/UDP-Transport.
- Stop der normalen Audiowiedergabe.
- Master-Lautstaerke von 0 bis 100 Prozent.

HA-interne `media-source://`-IDs, Pause/Resume, Wiedergabestatus-Rueckmeldung
und native Video-Mediensteuerung sind noch nicht angebunden. Die Remote-Audio-
Wiedergabe ist experimentell und muss auf dem echten u::lux bestaetigt werden.
Die Bridge bleibt aktuell der UMP-Sender; HA waehlt die Quelle und steuert den
Stream ueber die Integration.

Der `AudioPlayRemote`-Befehl wird erst gesendet, wenn FFmpeg den ersten PCM-Chunk
geliefert hat. Beim Video folgt das erste Datenpaket direkt auf `VideoStart`;
die Wiedergabe auf dem echten u::lux muss weiterhin bestaetigt werden.

### Erledigt: selektives GeekMagic-Update und u::lux-Seitenstream

Kompatible Upstream-Verbesserungen wurden ohne Austausch des bestehenden
Pillow-Renderers uebernommen. Dazu gehoeren das Date/Time-Widget sowie
zusaetzliche Konfigurations-/Entity-Muster und die neuen Themes watchOS,
StandBy, Night, Blueprint, Ink, Aurora und Brutal. Der u::lux kann nun eine physische
`Stream Page` mit einer begrenzten Bildrate von bis zu 5 FPS bedienen.

## Home-Assistant-Geraet

Pro u::lux werden schrittweise folgende Plattformen ergaenzt:

- `media_player`: Wiedergabe, Lautstaerke, Stop und spaeter Pause/Resume.
- `assist_satellite`: Push-to-talk-Aufnahme und Audioantwort.
- `sensor`: Seitenindex, Seitenanzahl, Audio-/Videostatus und erkannte Videodimensionen.
- `binary_sensor`: Video verfuegbar, Stream aktiv und Mikrofon aktiv.
- `number`: Lautstaerke und gegebenenfalls Helligkeit.
- `button`: Stream stoppen, Push-to-talk starten/stoppen und Seitennavigation.
- `image`: letzter gerenderter Displayinhalt als Vorschau.

Nicht jede Entitaet wird sofort aktiviert. UMP-Faehigkeiten werden aus dem Bridge-Status abgeleitet, damit nicht unterstuetzte Funktionen als nicht verfuegbar erscheinen.

## Streammodell

Ein `StreamManager` verwaltet pro Geraet exklusiv den aktiven Modus:

```text
NORMAL_RENDERING -> STARTING -> STREAMING -> STOPPING -> NORMAL_RENDERING
```

Ein Streamprofil enthaelt mindestens:

- Geraet und Seite
- Quelle und Medientyp
- Audio-/Videoformat
- Zielaufloesung und Framerate
- Verhalten bei Seitenwechsel und Fehler

Seitenbindungen werden zuerst als Bridge-/HA-Konfiguration umgesetzt. Der Stream wird nur gestartet, wenn das Geraet die Seite aktiv meldet oder die Seite explizit gesetzt wurde.

## UMP-Bezug

Bereits dokumentierte beziehungsweise im Repository vorhandene Punkte:

- `AudioPlayLocal`: lokaler Klangindex.
- `AudioPlayRemote (0x99)`: Audio vom Host zum u::lux.
- `AudioRecord (0x9A)`: dokumentierter Host-zu-Switch-Aufnahmebefehl mit
  SequenceID, Framegroesse, Ziel-IP und projektgebundener
  MicrophoneSecurityID. Die Bridge sendet und dekodiert diesen UMP-Pfad.
- `AudioPlayRemote` und `AudioRecord` sind getrennte 32-Byte-Nachrichten; ihre
  Felddefinitionen und Flags sind in
  [`ulux-ump-protocol-notes.md`](./ulux-ump-protocol-notes.md) transkribiert.
- `VideoState (0xA1)`, `VideoStart (0xA2)` und Video-Daten: Faehigkeit, Grenzen und Streaming.
- `ID-Event (0x51)`: im Bridge-Code bereits dekodiert; erzeugt `ulux_key`-Events fuer Tastenflanken.
- `KeyAction (0xB1)`: in der Protokolltabelle erwaehnt, aber in den vorhandenen Beispielen und im aktuellen Decoder noch nicht bestaetigt.

Die fruehere experimentelle 16-Byte-`ULUX`-Control-Message auf Port 35004 wurde
durch UMP `AudioRecord` ersetzt. Die Add-on-Option
`assist_mic_security_id` muss der projektgebundenen MicrophoneSecurityID
entsprechen; `audio_target_ip` muss auf den erreichbaren HA-/Add-on-Host zeigen.
`AudioStop` (`StopNormal`) beendet Aufnahme und normale Wiedergabe. Die
Implementierung ist automatisiert getestet, die Aufnahme/Wiedergabe muss noch
am realen u::lux bestaetigt werden.

## Phasen

### Phase 1: Vertrag und Status

- [ ] Bridge-Antwort fuer Geraetefaehigkeiten, Seitenzustand und Streamzustand definieren.
- HA-seitige Zustandsmodelle ergaenzen.
- Audio-/Video- und Mikrofonfaehigkeit korrekt als verfuegbar/nicht verfuegbar abbilden.

### Phase 2: Sichere Steuerung

- [x] lokale Sounds, Lautstaerke und Stop als HA-`media_player` anbinden.
- [x] Experimentelles `ULUX`-Audio-Control-Frame durch UMP ersetzen.
- [x] PCM-/A-Law-Audioframes mit optionalem 4-Byte-Header dekodieren.
- [ ] `AudioRecord` (`0x9A`) und eingehende UDP-`34980`-Audiodatagramme auf dem echten u::lux verifizieren (Bridge-Code vorhanden, am Geraet noch nicht bestaetigt).
- [x] UMP-Steuertelegramm `AudioStop` (`StopNormal`) senden.
- [x] 60-ms-Jitterpuffer und 20-ms-PCM-Ausgang in der Bridge implementieren.
- [ ] Seitenwechsel als Streamvorbereitung anbinden.
- [x] exklusiven Bildstreammodus in der Bridge einfuehren.
- Bildfolgen als Teststream stabilisieren.

### Phase 3: `media_player`

- [x] `play_media` fuer lokale Sounds und direkte HTTP(S)-Audioquellen.
- [ ] HA-`media-source://`-Quellen aufloesen und sicher an die Bridge weitergeben.
- Videoquelle ueber Bridge dekodieren und in UMP-Frames umwandeln.
- Status, Fehler, Lautstaerke und Seitenbindung abbilden.

### Phase 4: Push-to-talk-Assist

- [x] `ulux_key`-Events als ersten Push-to-talk-Trigger anbinden.
- [ ] `KeyAction` erst nach bestaetigtem Payload als alternativen Trigger ergaenzen.
- [ ] UMP `AudioRecord` (`0x9A`) am echten u::lux bestaetigen (Telegrammversand in Bridge implementiert, UDP-`34980`-Antwortpaket noch unbestaetigt).
- [x] Normalisierte Audioframes ueber einen bidirektionalen Bridge-WebSocket bereitstellen (Bridge-intern).
- [ ] u::lux-Mikrofon als native HA-`assist_satellite`-Entitaet bereitstellen (Wyoming-Protokoll aktuell optional).
- `assist_satellite` an die HA-Assist-Pipeline anbinden.
- [ ] Audioantwort ueber UDP `34980` nach `AudioPlayRemote` (`0x99`) am echten u::lux verifizieren (bisher keine Audioausgabe am Schalter).
- Aufnahme nach Abschluss, Timeout oder Stop-Taste sicher beenden.

### Phase 5: Music Assistant

- Nach stabilem `media_player` einen Music-Assistant-Player-Provider erstellen.
- Player-Faehigkeiten und Formatgrenzen melden.
- Radio, Playlists und Multiroom nur mit getesteter Audio-Synchronisierung freischalten.

## Akzeptanzkriterien

- Ein u::lux kann in HA als `media_player` angesprochen werden.
- Ein Push-to-talk-Ereignis startet genau eine Assist-Unterhaltung.
- Das Mikrofon ist ausserhalb einer Unterhaltung geschlossen.
- Ein Seitenwechsel beendet einen Seitenstream deterministisch.
- Dashboard-Rendering und Streambetrieb konkurrieren nicht um das Geraet.
- Ein nicht bestaetigtes UMP-Format fuehrt zu einem klaren Fehlerzustand statt zu endlosen Wiederholungen.
- Alle neuen Bridge-Endpunkte und HA-Entitaeten besitzen Tests fuer Offline-, Timeout- und Abbruchfaelle.
