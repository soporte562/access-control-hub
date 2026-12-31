# Integraciones con hardware y servicios externos

ACCESS CONTROL HUB no simula hardware. Cada equipo físico se integra mediante una **API documentada** autenticada con una llave por dispositivo, o mediante un **puente local** que traduce protocolos del fabricante (Wiegand, OSDP, SDK) a esa API.

## 1. Registro de un dispositivo

1. **Configuración › Dispositivos › Registrar dispositivo**.
2. Elija el tipo (kiosco, lector QR, lector RFID/NFC, torniquete, cerradura, controlador, barrera vehicular, biométrico), la **zona** y la **dirección** (entrada, salida o ambas).
3. Marque *Autorizado como reloj checador* solo si el equipo debe registrar asistencia.
4. Copie la llave `achd_…`. Se muestra **una sola vez**; se guarda como hash SHA-256. Si se compromete, use *Rotar llave*.

Todas las llamadas usan HTTPS y el encabezado `X-Device-Key: achd_…`. Las llaves de dispositivos inactivos son rechazadas (HTTP 401).

## 2. API para dispositivos

| Método y ruta | Uso |
|---|---|
| `GET /api/device/me` | Configuración del dispositivo, métodos habilitados, hora y zona horaria del servidor |
| `POST /api/device/heartbeat` | Latido; actualiza "última conexión" y devuelve la hora oficial |
| `POST /api/device/identify` | (Checador) Identifica al empleado y sugiere el siguiente movimiento |
| `POST /api/device/punch` | (Checador) Registra entrada, salida, comida o turno |
| `POST /api/device/access` | (Control de acceso) Decide si abre o no, y registra el evento |

### Formatos de identificación

| `method` | Campos | Origen |
|---|---|---|
| `qr` | `identifier`: texto leído del QR (`ACH-E.…` empleado, `ACH-V.…` visitante) | Lector QR o cámara |
| `rfid` | `identifier`: UID de la tarjeta en hexadecimal (sin separadores) | Lector RFID/NFC |
| `nip` | `empNo`, `pin` | Teclado del kiosco |
| `biometrico` | `identifier`: ID de usuario **en el equipo biométrico** tras una coincidencia | Terminal biométrica |

### Ejemplo: torniquete o cerradura

```http
POST /api/device/access
X-Device-Key: achd_xxxxxxxx
Content-Type: application/json

{ "method": "rfid", "identifier": "04A1B2C3", "direction": "entrada" }
```

Respuesta:

```json
{ "granted": true, "reason": null, "event_id": 1532, "open_ms": 3000, "display_name": "Ana López" }
```

- Si `granted` es `true`, el controlador activa el relé durante `open_ms` milisegundos (configurable en *Seguridad y datos*).
- Si es `false`, `reason` explica el rechazo (credencial bloqueada, fuera de horario, pase vencido…). En los rechazos no se devuelve el nombre.
- Si el dispositivo tiene dirección fija, `direction` se ignora. Si la zona es perimetral, el evento actualiza "personas dentro de las instalaciones".
- Diseñe el controlador para **fallar cerrado** (sin respuesta del servidor = no abrir), salvo puertas de evacuación, que deben abrir por normativa de protección civil independientemente del sistema.

### Ejemplo: checador

```bash
curl -s https://acceso.miempresa.mx/api/device/punch \
  -H "X-Device-Key: achd_xxxxxxxx" -H "Content-Type: application/json" \
  -d '{"method":"qr","identifier":"ACH-E.Xyz...","kind":"entrada"}'
```

`kind`: `entrada`, `salida`, `salida_comida`, `regreso_comida`, `inicio_turno`, `fin_turno`. **La hora siempre es la del servidor**; cualquier campo de hora enviado por el equipo se ignora.

## 3. Hardware por tipo

| Equipo | Integración recomendada |
|---|---|
| **Lectores QR/RFID USB** (modo teclado) | Sin programación: conectar a la PC o tableta con `/kiosco` abierto. |
| **Kiosco en tableta** | Navegador en modo quiosco (Chrome `--kiosk https://…/kiosco`, Android "Fijar pantalla" o iPad "Acceso guiado"). |
| **Controladores con API HTTP** | Configurar el webhook del controlador para llamar a `/api/device/access` y usar `granted` para el relé. |
| **Lectores Wiegand / OSDP** | Un **puente local** (Raspberry Pi o PC industrial con interfaz Wiegand/RS-485) lee la credencial, llama a la API y conmuta el relé. |
| **Torniquetes y barreras vehiculares** | Igual que controladores: entrada de contacto seco a la salida de relé del controlador o puente. |
| **Cerraduras electrónicas** | Relé del controlador. Para cerraduras con nube propia, puente que invoque el SDK del fabricante cuando `granted` sea `true`. |

### Puente local (pseudocódigo)

```js
// Recibe UID de un lector Wiegand y decide la apertura
lector.on('tarjeta', async (uid) => {
  try {
    const r = await fetch(`${SERVIDOR}/api/device/access`, {
      method: 'POST', headers: { 'X-Device-Key': LLAVE, 'Content-Type': 'application/json' },
      body: JSON.stringify({ method: 'rfid', identifier: uid.toString(16).toUpperCase() }),
      signal: AbortSignal.timeout(2500),
    }).then((x) => x.json());
    if (r.granted) rele.pulso(r.open_ms); else led.rojo();
  } catch { led.rojo(); }  // falla cerrado
});
```

Use siempre las APIs o protocolos **documentados por el fabricante** y su SDK oficial. No se incluyen ni se deben usar métodos no autorizados para controlar equipos de terceros.

## 4. Biométricos (huella o rostro)

El sistema **no captura, procesa ni almacena** plantillas biométricas, y no simula reconocimiento.

Arquitectura:

1. El **equipo o servicio biométrico certificado** enrola al empleado y guarda la plantilla, idealmente en el propio dispositivo.
2. En el expediente (*Identificación en checador › Biométrico › Vincular*) se registra solamente el **ID de usuario del equipo** (cifrado con AES-256-GCM) y la confirmación del **consentimiento expreso y por escrito** del titular.
3. Tras una coincidencia, el equipo llama a `/api/device/punch` o `/api/device/access` con `method: "biometrico"` e `identifier: <ID del equipo>`.
4. Sin consentimiento registrado el acceso se rechaza. Al desvincular, se borra la referencia; elimine también la plantilla en el equipo.
5. El método se habilita en *Configuración › Reglas de asistencia › Métodos* (desactivado de forma predeterminada).

Requisitos legales: los datos biométricos son **datos personales sensibles** (LFPDPPP). Se requiere consentimiento expreso y por escrito, aviso de privacidad específico, medidas de seguridad reforzadas y una alternativa no biométrica para quien no consienta (QR, tarjeta o NIP).

## 5. Notificaciones externas

`NOTIFY_WEBHOOK_URL` recibe un `POST` JSON por cada notificación:

```json
{ "event": "acceso_rechazado", "title": "Acceso rechazado · Almacén", "body": "Juan Pérez: Sin permiso…", "link": "#/accesos", "recipients": [3, 7] }
```

Úselo con un servicio intermedio (Power Automate, n8n, Zapier o un microservicio propio) para enviar correo, Teams, Slack o WhatsApp Business. Las notificaciones dentro de la plataforma y en tiempo real funcionan sin configuración adicional.

## 6. Nómina y otros sistemas

- Exporte los reportes de **horas trabajadas**, **horas extra**, **faltas** e **incidencias** en Excel o CSV para su sistema de nómina.
- Todas las pantallas consumen la API REST interna (`/api/...`) con sesión por cookie. Para integraciones de sistema a sistema, cree un usuario de servicio con el rol mínimo necesario.
