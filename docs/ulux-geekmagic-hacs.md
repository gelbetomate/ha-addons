# GeekMagic HACS und u::lux: Was kann ersetzt werden?

## Kurzantwort

**GeekMagic HACS kann die Dashboard- und Rendering-Aufgabe der bisherigen
`ulux_display`-Integration übernehmen, aber nicht deren u::lux-Hardwarefunktionen.**
Die Bridge stellt dafür je u::lux-Schalter einen GeekMagic-kompatiblen
SmallTV-Ultra-Endpunkt bereit. GeekMagic rendert seine Ansichten in Home
Assistant und schickt Bilder beziehungsweise GIFs an diesen Endpunkt; die
Bridge streamt sie per UMP zum Schalter.

Das Installieren von GeekMagic entfernt oder verkleinert
`custom_components/ulux_display` **nicht automatisch**. Die alte Integration
bleibt als installierbares Paket bestehen, bis ihr Rendering gezielt
herausgelöst oder die Integration deinstalliert wird.

## Was die beiden Integrationen jeweils übernehmen

| Aufgabe | GeekMagic HACS | `ulux_display` |
|---|---|---|
| Home-Assistant-Dashboards, Widgets und Layouts rendern | Ja | Ja, bisheriger Pillow-Renderer |
| Bilder/GIFs an die Bridge übergeben und auf dem u::lux anzeigen | Ja, über den GeekMagic-Port der Bridge | Ja, über die Bridge-API |
| u::lux-UMP-Sensoren und Tasten-Entitäten in HA | Nein | Ja |
| u::lux-Tastenereignisse und Zustands-/Seiteninformationen in HA nutzen | Nicht als u::lux-Entitäten | Ja |
| u::lux-LEDs, Text, physische Seiten und Aktivzustand steuern | Nein | Ja, über die vorhandenen Services/Entitäten |
| u::lux-Audio/Media-Player und gerätespezifische UMP-Funktionen | Nein | Ja |
| Bridge-Registry, UMP-Transport und Gerätestreaming betreiben | Nein | Nein, dafür ist das Add-on zuständig |

Die Bridge kann optional einige Registry-Werte via MQTT Discovery veröffentlichen.
Das ist kein gleichwertiger Ersatz für die u::lux-Entitäten und Services von
`ulux_display`; die Bridge-Events allein erzeugen diese HA-Entitäten nicht.

## Welche Installationen sind möglich?

### A. GeekMagic für Ansichten, `ulux_display` für u::lux-Funktionen (empfohlen zum Testen)

Beide HA-Integrationen bleiben installiert. GeekMagic übernimmt die Ansichten;
`ulux_display` bleibt für Sensoren, Tasten, LEDs, Text, Audio und physische
Seitensteuerung verfügbar. Damit ist der alte Renderer zunächst noch im
`ulux_display`-Paket vorhanden, wird aber für die GeekMagic-Ansichten nicht
benötigt.

Um parallele Bildstreams zu vermeiden, `Stream Page` in `ulux_display` auf `0`
setzen und dort keinen eigenen Pillow-View-Stream aktivieren. So bleiben die
Gerätefunktionen verfügbar, ohne dass dessen Renderer GeekMagic-Bilder
überschreibt.

### B. GeekMagic HACS plus Bridge, ohne `ulux_display`

Das ist möglich, wenn nur GeekMagic-Dashboards auf dem Display gebraucht werden
und auf die von `ulux_display` bereitgestellten u::lux-Entitäten, Services und
Media-Player-Funktionen verzichtet werden kann. Das Bridge-Add-on muss
installiert und aktiv bleiben: Es stellt den GeekMagic-Endpunkt bereit und
überträgt die Bilder per UMP.

Vor dem Deinstallieren prüfen, ob Automationen, Dashboards oder Skripte
`ulux_display`-Entitäten und Services verwenden. GeekMagic ersetzt diese nicht.

### C. Den alten Renderer aus `ulux_display` entfernen, Hardwareteil behalten

Das ist eine mögliche spätere Code-Aufräumung, aber kein Effekt der
GeekMagic-Installation. Dafür müsste `ulux_display` gezielt in einen schlanken
u::lux-Hardwareteil und den bisherigen Pillow-Renderer/UI aufgeteilt werden.
Die Hardware-Entitäten und Services müssten dabei erhalten bleiben. Das wäre
eine bewusste Refaktorierung und keine Voraussetzung, um GeekMagic über die
Bridge auszuprobieren.

## GeekMagic mit der Bridge verbinden

1. Im Bridge-Web-UI den u::lux-Schalter bearbeiten und einen freien,
   eindeutigen **GeekMagic HTTP Port** setzen, zum Beispiel `8101`.
2. In GeekMagic HACS ein Gerät mit der **IP-Adresse des Bridge-Hosts und dem
   Port** hinzufügen, zum Beispiel `192.168.1.20:8101`.
3. Für jeden weiteren u::lux-Schalter einen anderen Port konfigurieren.
4. Den Port von Home Assistant aus erreichbar machen. In Docker muss die Bridge
   wie in der Add-on-Konfiguration mit Host-Netzwerk laufen.

Ein leerer GeekMagic-Port lässt den Kompatibilitätsserver für diesen Schalter
aus. Die Endpunkte sind ungeschützt und sollten nur in einem vertrauenswürdigen
Netzwerk freigegeben werden.

## GeekMagic-Gerätefunktionen an der Bridge

Die aktuelle GeekMagic-HACS-Version rendert animierte Ansichten als GIF. Die
Bridge nimmt diese GIFs über denselben Upload- und Bildauswahlpfad an wie
statische Bilder, dekodiert sie mit FFmpeg und streamt die Frames per UMP zum
u::lux. Der HACS-Schalter **Animations** steuert die HA-seitige GIF-Erzeugung;
dafür ist kein eigener u::lux-Befehl nötig.

Der HACS-Schalter **Active** dimmt ein GeekMagic-Gerät beim Ausschalten auf
Helligkeit `0` und stellt beim Einschalten den vorherigen positiven Wert
wieder her. Die Bridge übersetzt diesen Zustandswechsel in den u::lux-Befehl
`ID_ACTIVATE`: `0` versetzt das Display in Standby, ein positiver Wert weckt es
wieder. Eine echte Helligkeitsstufe gibt es dabei nicht. Deshalb bleibt eine
Helligkeitsänderung bei bereits aktivem Display ausdrücklich nicht unterstützt;
`/brt.json` meldet weiterhin, dass keine Helligkeit abrufbar ist. Da GeekMagic
für Active und Brightness denselben `brt`-Befehl nutzt, schaltet ein Wert von
`0` auch dann in Standby, wenn er direkt über den Helligkeitsregler gesetzt
wird.

Die Firmware-Version `1.7.0` und die SmallTV-Weboberfläche im gezeigten
Screenshot passen sehr wahrscheinlich zu
[aydarik/geekmagic-tv-esp8266](https://github.com/aydarik/geekmagic-tv-esp8266),
einer Community-Firmware für ESP8266-basierte SmallTV-Geräte. Diese Firmware
hat eine echte Backlight-Steuerung; das ist eine Eigenschaft des SmallTV und
nicht des u::lux. Der u::lux-UMP-Befehl `ID_LUX` bezeichnet die
Umgebungslichtmessung, nicht Displayhelligkeit. `ID_ACTIVATE` kann den
u::lux-Bildschirm dagegen ein- und ausschalten.

## Aktueller Umfang und Grenzen

- Die Bridge emuliert die für den SmallTV-Ultra-Pfad benötigten
  Identifikations-/Statusrouten sowie Upload und Bildauswahl.
- `aydarik/hass-geekmagic` v2.1.6 fragt beim Setup `app.json`, `brt.json` und
  `v.json` ab. Da u::lux keine Displayhelligkeit bereitstellt, antwortet die
  Bridge auf `brt.json` mit HTTP 404; diese Integration behandelt den Endpunkt
  als optional. Die Bildliste wird über `/filelist` abgefragt.
- JPEG/PNG-Bilder werden an den bestehenden UMP-Bildstreamer weitergegeben;
  GIF-Uploads werden mit dem vorhandenen FFmpeg-Streamer animiert. Der HACS-
  Schalter **Animations** steuert, ob GeekMagic diese GIFs erzeugt.
- Auf derselben u::lux-Seite bleiben aufeinanderfolgende Standbilder in einer
  UMP-Videositzung, damit GeekMagic-Bildaktualisierungen sichtbar werden. Ein
  Wechsel der physischen Seite startet beim nächsten Bild eine neue Sitzung.
- Beim ersten Standbild startet die Bridge eine Videositzung mit einer neuen
  SequenceID. Weitere Standbilder auf derselben Seite senden ihre Bildpakete
  mit derselben SequenceID und ohne erneutes `VideoStart`; ein erkannter
  Seitenwechsel oder ein geändertes Stream-Ziel verwirft die gespeicherte
  Sitzung. Die Aktualisierung aufeinanderfolgender Bilder wurde am Gerät
  bestätigt.
- UMP verwendet `0x8601` für die Steuertelegramme `VideoStart`/`VideoStop` und
  `0x8602` für Video-Frames. Standardmäßig werden vier RGB565-Zeilen pro Paket
  und 1 ms Abstand verwendet; vier Zeilen bei 176 Pixeln ergeben 1408 Byte
  Bilddaten. Eine gelegentlich genannte Grenze von 1404 Byte ist für dieses
  Gerät anhand der verfügbaren Protokollinformationen nicht bestätigt. Da die
  Aktualisierung funktioniert, wurde daraus keine weitere Änderung abgeleitet.
- Die Bridge nutzt ihre konfigurierte u::lux-Streamauflösung, derzeit
  standardmäßig 176×184. GeekMagic rendert selbst weiterhin in seinem eigenen
  Format; die Bridge skaliert nicht durch eine Änderung am GeekMagic-Renderer,
  sondern verarbeitet das Bild mit der bestehenden Bildstream-Pipeline.

### Steuerungen und Sensoren aus der GeekMagic-Geräteansicht

Die Bedienelemente in Home Assistant sind nicht alle Befehle an das Display:
GeekMagic steuert viele davon selbst und überträgt das fertige Bild danach an
die Bridge. Damit ergeben sich folgende Zuordnungen:

| GeekMagic-Funktion | Verhalten mit der Bridge |
|---|---|
| Active | Unterstützt: Standby/Aktivieren über u::lux `ID_ACTIVATE`; stoppt beim Ausschalten laufende Streams. |
| Animations | Unterstützt: GeekMagic rendert GIFs; die Bridge streamt diese über FFmpeg/UMP. |
| Display, Refresh Display, Next/Previous Screen | Benutzerdefinierte Views werden von GeekMagic gerendert und als Bild/GIF hochgeladen. Next/Previous ändern die View-Auswahl in GeekMagic, nicht die physische u::lux-Seite. |
| View Cycling und View Cycle Interval | Werden von GeekMagic in Home Assistant ausgeführt; jedes neue Bild wird an die Bridge übertragen. Beim View-Wechsel beendet die Bridge den vorherigen GIF-Stream und zeigt die nächste View. |
| Refresh Interval, Display Rotation, Image Quality | GeekMagic wendet diese Einstellungen beim Rendern/Übertragen an; die Bridge verarbeitet das resultierende Bild. |
| Status, Display Preview | Status/Preview stammen aus GeekMagic; die Bridge beantwortet die Geräteabfragen und liefert hochgeladene Bilder aus. |
| Storage Free/Used | `/space.json` meldet die Bildzwischenspeicherung der Bridge im Arbeitsspeicher, nicht Flash-Speicher im u::lux. |
| Brightness | Keine echte Helligkeit. `brt=0` schaltet in Standby, positive Änderungen im aktiven Zustand liefern HTTP 501; `/brt.json` liefert HTTP 404. |
| GeekMagic-Built-in-Display-Modi | Nicht auf u::lux abbildbar; nur der Custom-Image-Modus ist unterstützt. |
| Reboot | Nicht unterstützt: `/set?reboot=1` liefert HTTP 501, da kein u::lux-UMP-Reboot-Befehl bekannt ist. |

Damit sind View-Wechsel, Aktualisierung, Rotation, Qualität und Animations-
Optionen nutzbar, ohne sie als zusätzliche u::lux-Befehle zu simulieren.
Helligkeit, integrierte GeekMagic-Themes und Reboot bleiben explizit
nicht unterstützt, statt einen nicht vorhandenen Hardwareeffekt vorzutäuschen.
Soll eine Animation länger laufen, View Cycling deaktivieren oder das
View-Cycle-Intervall entsprechend verlängern; GIFs werden bis zum nächsten
Bildwechsel geloopt.

- Nur der Custom-Image-Modus ist implementiert. u::lux hat keine entsprechende
  GeekMagic-Display-Helligkeitsfunktion; solche Anfragen werden ausdrücklich
  als nicht unterstützt beantwortet.
- Uploads werden nur im Arbeitsspeicher zwischengespeichert (maximal 50 MiB je
  Gerät und 25 MiB pro Upload) und beim Neustart der Bridge gelöscht.
- GIF-Streams werden beendet, wenn der u::lux auf eine andere physische Seite
  wechselt.

Die Bridge-Implementierung und Einrichtung stehen außerdem in der
[Add-on-Dokumentation](../addons/ulux/README.md#geekmagic-hacs-compatibility).
