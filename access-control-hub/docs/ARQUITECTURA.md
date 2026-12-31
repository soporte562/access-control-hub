# Arquitectura

```
Navegador (SPA, módulos ES)       Kiosco /kiosco        Torniquetes, lectores, cerraduras
        │  cookie de sesión            │ X-Device-Key            │ X-Device-Key (o puente local)
        ▼                              ▼                         ▼
┌──────────────────────── Node.js 22 · src/server.js ─────────────────────────┐
│ Enrutador · sesiones · CSRF · encabezados de seguridad · límites de frecuencia │
│ routes/: auth, employees, attendance, access, visitors, schedules, incidents,  │
│          reports, dashboard, notifications(+auditoría), settings               │
│ lib/: attendance (horarios y cálculos) · access (decisiones) · security        │
│       audit (cadena SHA-256) · realtime (SSE + notificaciones) · export        │
│       jobs (cierre de día, vencimientos, retención)                            │
└──────────────────────────────┬──────────────────────────────────────────────┘
                               ▼
                 SQLite (WAL) · db/schema.sql · triggers de inmutabilidad
                 (opcional) PostgreSQL con RLS · db/postgres/schema.sql
```

- **Sin compilación ni dependencias**: la interfaz son módulos ES servidos tal cual. Gráficas SVG, generador QR, exportación XLSX, PDF y CSV, e importación XLSX propios.
- **Tiempo real**: Server-Sent Events (`/api/events`). Cada cambio emite un tema (`attendance`, `access`, `visitors`, `incidents`…) solo a usuarios con permiso; las pantallas abiertas se recargan.
- **Tareas programadas** (cada 5 min): cierre de días pendientes, vencimiento de pases no usados, limpieza de sesiones y retención.

## Reglas de cálculo de asistencia

**Horario efectivo de un empleado en una fecha** (primera regla que aplique):

1. Día festivo de la empresa o de su departamento → descanso. Jornada especial → usa el turno de la jornada.
2. Asignación individual vigente (fija o rotativa).
3. Asignación vigente de su departamento (fija o rotativa).
4. Turno predeterminado del departamento.
5. Sin horario: se registran movimientos pero no se calculan retardos ni faltas.

Si el día de la semana no está marcado como laborable en el turno, es día de descanso. En las **rotaciones**, el turno = `rotación[⌊días desde inicio / días por rotación⌋ mod n]`.

**Por día:**

| Concepto | Regla |
|---|---|
| Retardo | Primera entrada después de `inicio + tolerancia`. Se cuenta desde la hora de inicio. Genera incidencia automática "pendiente". |
| Horas trabajadas | Suma de intervalos entrada→salida, excluyendo el tiempo entre salida y regreso de comida. |
| Horas extra | Trabajado − programado, si supera el umbral del turno (15 min por defecto). Todo lo trabajado en descanso o festivo cuenta como extra. |
| Salida anticipada | Última salida antes del fin del turno. |
| Registro incompleto | Entrada sin salida, comida sin regreso o salida sin entrada (en días cerrados). |
| Falta | Día laborable cerrado sin registros y sin permiso, vacaciones, incapacidad o trabajo fuera de oficina aprobados. |
| Turnos nocturnos | Si el turno cruza la medianoche, las salidas hasta 6 h después del fin se asignan al día en que inició. |

**Cierre de día**: a partir de las 06:00 del día siguiente se generan faltas, omisiones y salidas anticipadas como incidencias automáticas. Una corrección posterior que resuelva el problema las marca como justificadas, con historial.

**Correcciones**: nunca se edita un registro. Se crea un movimiento justificado (*anular* o *agregar*, mínimo 10 caracteres de justificación) que queda en la bitácora con usuario, fecha e IP. El original permanece visible como "anulado".

## Decisión de acceso

1. Identificar al titular (QR de empleado, pase de visitante, RFID, NIP o ID biométrico).
2. **Empleado**: activo, credencial activa y vigente. En zonas restringidas, permiso individual o del departamento con día y franja horaria vigente. Las salidas siempre se permiten.
3. **Visitante**: visita aprobada, dentro de la vigencia del pase, no utilizado previamente; zonas adicionales solo si fueron autorizadas y ya ingresó por el perímetro.
4. Se registra el evento (permitido o rechazado). Los rechazos notifican a seguridad y quedan en la bitácora.
5. "Personas dentro" = último movimiento perimetral o de checador de cada empleado en las últimas 20 h, más los visitantes con estado "dentro".
