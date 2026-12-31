# ACCESS CONTROL HUB

Plataforma web empresarial de **control de accesos y reloj checador**: empleados y expedientes, asistencia con hora del servidor, control de zonas físicas, visitantes con pases QR temporales, horarios y turnos, incidencias, permisos y vacaciones, reportes exportables, notificaciones en tiempo real y bitácora de auditoría inalterable. Todo en español.

> **Sin dependencias externas.** Corre con Node.js 22.5+ únicamente (servidor HTTP, SQLite, scrypt y AES-GCM integrados en Node). No requiere `npm install`.

---

## 1. Requisitos

| Componente | Versión |
|---|---|
| Node.js | **22.5 o superior** (usa `node:sqlite`, `zlib.crc32`) |
| Sistema operativo | Linux, Windows o macOS |
| Navegador | Chrome, Edge, Firefox o Safari recientes |
| Hardware opcional | Lectores QR/RFID USB (modo teclado), tabletas para kiosco, controladores de acceso con API |

## 2. Instalación rápida

```bash
# 1) Copiar el proyecto y entrar a la carpeta
cd access-control-hub

# 2) Configurar variables de entorno
cp .env.example .env
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"   # pegue el resultado en APP_ENCRYPTION_KEY

# 3) Crear el superadministrador (interactivo)
npm run setup

# 4) Iniciar
npm start          # http://localhost:3000
```

### Datos de demostración (opcional)

```bash
npm run seed:demo
```

Carga 24 empleados ficticios, 3 semanas de asistencia, visitantes, incidencias, dispositivos y cuentas por rol. **Todo queda marcado como DEMO** (números `DEMO-xxxx`, correos `@demo.local`, etiqueta visible en la interfaz y un aviso permanente). Contraseña de las cuentas demo: `Demo-Acceso-2026`.

| Cuenta | Rol |
|---|---|
| `admin@demo.local` | Administrador |
| `rh@demo.local` | Recursos Humanos |
| `seguridad@demo.local` | Seguridad / Recepción |
| `empleado@demo.local` | Empleado |
| `superadmin@demo.local` | Superadministrador (solo si no existía uno) |

Elimínelos en **Configuración › Seguridad y datos › Eliminar datos demo** o con `npm run seed:demo -- --purge`. Los datos reales no se tocan.

## 3. Variables de entorno

| Variable | Descripción | Predeterminado |
|---|---|---|
| `PORT` / `HOST` | Puerto y host de escucha | `3000` / `0.0.0.0` |
| `DB_PATH` | Archivo de base de datos | `./data/ach.db` |
| `APP_ENCRYPTION_KEY` | **Clave maestra** de 64 caracteres hex. Cifra CURP, identificaciones e IDs biométricos y deriva los índices de credenciales. **Guárdela fuera del servidor; sin ella no se recuperan los datos cifrados.** | (se genera en `data/.encryption-key` solo en desarrollo) |
| `TZ_DEFAULT` | Zona horaria inicial | `America/Mexico_City` |
| `COOKIE_SECURE` | `true` en producción con HTTPS | `false` |
| `TRUST_PROXY` | `true` detrás de Nginx/Caddy para leer la IP real | `false` |
| `SESSION_IDLE_MINUTES` | Cierre por inactividad | `30` |
| `SESSION_MAX_HOURS` | Duración máxima de sesión | `12` |
| `UPLOADS_DIR` | Fotografías (servidas solo a usuarios autenticados) | `./data/uploads` |
| `BACKUP_DIR` | Respaldos | `./data/backups` |
| `NOTIFY_WEBHOOK_URL` | (Opcional) POST JSON por cada notificación, para reenviar a correo/Teams/Slack mediante un servicio intermedio | — |
| `SETUP_ADMIN_EMAIL` / `SETUP_ADMIN_PASSWORD` | Para `npm run setup` no interactivo | — |

## 4. Base de datos

- **Motor incluido: SQLite** (archivo único, modo WAL, claves foráneas activas). El esquema está en `db/schema.sql` y se aplica automáticamente al iniciar.
- Protección a nivel de base de datos mediante **triggers**: los registros de asistencia, eventos de acceso, correcciones, historial de autorizaciones y bitácora **no se pueden modificar ni borrar**. Las correcciones se hacen con movimientos justificados que conservan el original.
- La bitácora está **encadenada con SHA-256**; *Auditoría › Verificar integridad* detecta cualquier alteración hecha por fuera de la aplicación.
- **PostgreSQL**: `db/postgres/schema.sql` contiene el esquema equivalente con **Row Level Security** por rol, triggers de inmutabilidad y funciones auxiliares, listo para Supabase o un PostgreSQL administrado. Ver `docs/POSTGRESQL.md` para la ruta de migración.

### Relaciones principales

```
departments ─┬─< positions
             ├─< employees >── positions, supervisor (employees)
             └─< schedule_assignments >── shifts (o rotación de turnos)
employees ──┬─< credentials (QR / RFID)        users ──< sessions
            ├─< attendance_records ──< attendance_adjustments
            ├─< access_events >── zones, devices, visitors
            ├─< incidents ──< incident_history
            ├─< zone_permissions >── zones
            └─< visitors (anfitrión)
users ──< notifications, notification_prefs     audit_log (encadenada)
```

## 5. Pruebas

```bash
npm test
```

62 pruebas de extremo a extremo levantan el servidor real con una base temporal y recorren por HTTP: autenticación y bloqueo, CSRF, permisos por rol, matriz de roles, alta de empleados con CURP cifrada, kiosco (QR, NIP), hora del servidor, retardos, comida, geocerca, inmutabilidad y correcciones, torniquete con zonas y horarios, RFID y bloqueo, suspensión, visitantes (pendiente → aprobación del anfitrión → entrada → salida → no reingreso → vencimiento), vacaciones con saldo LFT, segregación de funciones, cierre de día y faltas automáticas, los 11 reportes con filtros, exportación Excel/CSV/PDF, importación CSV, dashboard, bitácora y detección de alteraciones, preferencias de notificación por departamento, respaldos, política de conservación y persistencia.

## 6. Despliegue en producción

### Servidor Linux con systemd

```ini
# /etc/systemd/system/ach.service
[Unit]
Description=ACCESS CONTROL HUB
After=network.target

[Service]
WorkingDirectory=/opt/access-control-hub
EnvironmentFile=/opt/access-control-hub/.env
ExecStart=/usr/bin/node --disable-warning=ExperimentalWarning src/server.js
Restart=always
User=ach
# Endurecimiento
NoNewPrivileges=true
ProtectSystem=strict
ReadWritePaths=/opt/access-control-hub/data
PrivateTmp=true

[Install]
WantedBy=multi-user.target
```

```bash
sudo useradd -r -s /usr/sbin/nologin ach && sudo chown -R ach:ach /opt/access-control-hub/data
sudo systemctl enable --now ach
```

### HTTPS con Nginx (obligatorio en producción)

```nginx
server {
  listen 443 ssl http2;
  server_name acceso.miempresa.mx;
  ssl_certificate     /etc/letsencrypt/live/acceso.miempresa.mx/fullchain.pem;
  ssl_certificate_key /etc/letsencrypt/live/acceso.miempresa.mx/privkey.pem;
  add_header Strict-Transport-Security "max-age=31536000" always;
  client_max_body_size 15m;
  location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $remote_addr;
    proxy_set_header X-Forwarded-Proto https;
  }
  location /api/events {               # tiempo real (Server-Sent Events)
    proxy_pass http://127.0.0.1:3000;
    proxy_buffering off; proxy_read_timeout 1h;
    proxy_set_header X-Forwarded-For $remote_addr;
  }
}
```

En `.env`: `COOKIE_SECURE=true`, `TRUST_PROXY=true`, `HOST=127.0.0.1`.

### Docker

```dockerfile
FROM node:22-alpine
WORKDIR /app
COPY . .
RUN addgroup -S ach && adduser -S ach -G ach && mkdir -p data && chown -R ach:ach data
USER ach
EXPOSE 3000
CMD ["node", "--disable-warning=ExperimentalWarning", "src/server.js"]
```

```bash
docker build -t ach .
docker run -d --name ach -p 3000:3000 --env-file .env -v ach-data:/app/data ach
docker exec -it ach node scripts/setup.js
```

### Respaldos

- Desde la interfaz: **Configuración › Respaldos** (superadministrador).
- Programado: `0 2 * * * cd /opt/access-control-hub && npm run backup` (conserva los últimos 30; `BACKUP_KEEP` para cambiarlo).
- Copie los respaldos fuera del servidor y **guarde `APP_ENCRYPTION_KEY` por separado**.
- Restaurar: detenga el servicio, reemplace `DB_PATH` por el respaldo, inicie.

## 7. Kiosco checador y hardware

1. **Configuración › Dispositivos › Registrar dispositivo** → tipo *Kiosco checador*, zona *Entrada principal*, marque *Autorizado como reloj checador*. Copie la llave (se muestra una sola vez).
2. En la tableta o PC del kiosco abra `https://su-servidor/kiosco` y pegue la llave.
3. Lectores **QR o RFID USB** (que emulan teclado) funcionan sin configuración: el kiosco tiene el foco en el campo de lectura.
4. Torniquetes, cerraduras, barreras y controladores: ver **`docs/INTEGRACIONES.md`** (API `X-Device-Key`, ejemplos y puente para Wiegand/OSDP/SDK).

## 8. Documentación adicional

| Archivo | Contenido |
|---|---|
| `docs/ARQUITECTURA.md` | Módulos, flujo de datos, reglas de cálculo de asistencia |
| `docs/INTEGRACIONES.md` | API para dispositivos, hardware de acceso, biométricos, webhooks |
| `docs/SEGURIDAD_Y_PRIVACIDAD.md` | Controles de seguridad, LFPDPPP, LFT, retención, aviso de privacidad |
| `docs/POSTGRESQL.md` | Migración a PostgreSQL / Supabase con RLS |
| `docs/MANUAL_DE_USO.md` | Guía rápida por rol |

## 9. Estructura del proyecto

```
src/server.js            Servidor HTTP, sesiones, CSRF, enrutador
src/lib/                 db, seguridad, permisos, asistencia, accesos, auditoría, tiempo real, exportación
src/routes/              API REST por módulo
public/                  Interfaz web (SPA sin compilación), kiosco y pase de visitante
db/schema.sql            Esquema SQLite (se aplica solo)
db/postgres/schema.sql   Esquema PostgreSQL con RLS
scripts/                 setup, seed-demo, backup
tests/                   Pruebas de extremo a extremo
```
