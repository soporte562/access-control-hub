# Seguridad y protección de datos

## Controles implementados

| Área | Control |
|---|---|
| Contraseñas y NIP | Hash **scrypt** (N=16384, r=8, p=1) con sal aleatoria. Política: mínimo 10 caracteres con mayúscula, minúscula y número (configurable). Se rechazan NIP predecibles (1234, 1111…). |
| Datos sensibles | CURP, identificación de visitantes e ID biométrico cifrados con **AES-256-GCM**. Índices HMAC para unicidad y búsqueda sin descifrar. Credenciales QR/RFID guardadas como HMAC. |
| Sesiones | Token aleatorio de 256 bits guardado como SHA-256. Cookie `HttpOnly`, `SameSite=Strict` y `Secure` en producción. Expiración por inactividad (30 min) y absoluta (12 h). Listado y cierre remoto de sesiones. Cambiar la contraseña cierra las demás sesiones. |
| Fuerza bruta | Bloqueo temporal tras 5 intentos (configurable), límites de frecuencia por IP y por cuenta, límites para NIP por dispositivo y por empleado. Mensajes genéricos que no revelan si la cuenta existe; tiempo de respuesta igualado. |
| CSRF / XSS / clickjacking | Encabezado obligatorio en mutaciones + SameSite=Strict. Escapado de toda salida. Content-Security-Policy sin scripts en línea, `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy`. |
| Autorización | Permisos verificados **en el servidor** en cada endpoint; matriz configurable por el superadministrador; permisos críticos exclusivos del superadministrador; segregación de funciones (nadie aprueba sus propias incidencias). |
| Validación | Validación de tipos, longitudes y formatos en el servidor (CURP oficial, RFC, correo, fechas, horas). Verificación de la firma real de imágenes. Protección contra inyección de fórmulas en CSV. Consultas parametrizadas. |
| Integridad | Asistencia, accesos, correcciones, historial de autorizaciones y bitácora protegidos por triggers en la base de datos. Bitácora encadenada con SHA-256 y verificación desde la interfaz. |
| Archivos | Fotografías fuera de la carpeta pública, servidas solo a usuarios autorizados. |
| Dispositivos | Llave individual por equipo (hash en BD), rotación, desactivación inmediata. Respuestas mínimas al hardware. |
| Respaldos | `VACUUM INTO` consistente, permisos 600, rotación, descarga solo para superadministrador. |

## Cumplimiento en México

> Esta sección orienta la configuración del sistema; no sustituye la asesoría de un abogado especialista.

### Ley Federal de Protección de Datos Personales en Posesión de los Particulares (LFPDPPP)

- **Aviso de privacidad**: la empresa debe ponerlo a disposición de empleados y visitantes antes de recabar datos. El formulario de visitantes muestra un aviso breve; publique el aviso integral en recepción y en el portal.
- **Datos sensibles (biométricos)**: requieren consentimiento **expreso y por escrito**. El sistema exige registrar ese consentimiento antes de vincular un ID biométrico y nunca almacena plantillas.
- **Minimización**: para visitantes solo son obligatorios nombre, anfitrión y motivo; identificación, placas y fotografía son opcionales.
- **Conservación y supresión**: los visitantes se anonimizan automáticamente tras el periodo configurado (365 días por defecto). Las notificaciones se purgan a los 90 días.
- **Derechos ARCO**: el expediente permite consultar, rectificar y exportar los datos del titular. La cancelación se ejecuta con la baja y la política de retención, respetando los plazos de conservación obligatorios.
- **Seguridad y bitácora**: los controles de la tabla anterior y la bitácora de accesos a información apoyan el deber de seguridad.

### Ley Federal del Trabajo (LFT)

- **Art. 74**: días de descanso obligatorio precargados (1 de enero, primer lunes de febrero, tercer lunes de marzo, 1 de mayo, 16 de septiembre, tercer lunes de noviembre, 25 de diciembre y 1 de octubre cada seis años).
- **Art. 76** (reforma 2023): días de vacaciones calculados según antigüedad (12 días el primer año, +2 por año hasta 20, luego +2 cada 5 años), con opción de capturar un valor mayor por contrato.
- **Arts. 804 y 805**: el patrón debe conservar controles de asistencia. Configure la retención de asistencia (5 años por defecto) en *Seguridad y datos*.
- **Jornada y horas extra**: el sistema calcula horas trabajadas y extra por día; los límites legales (art. 66-68) y su pago se validan en nómina.
- **NOM-035-STPS**: los reportes de horas extra y trabajo en días de descanso ayudan a identificar jornadas excesivas.

## Recomendaciones operativas

1. Publicar solo por **HTTPS** (`COOKIE_SECURE=true`).
2. Guardar `APP_ENCRYPTION_KEY` en un gestor de secretos y fuera de los respaldos.
3. Activar **respaldos diarios** y probar la restauración cada trimestre.
4. Revisar la bitácora y ejecutar *Verificar integridad* periódicamente.
5. Dar a cada persona el **rol mínimo** necesario; revisar la matriz de permisos semestralmente.
6. Rotar llaves de dispositivos cuando cambie el personal técnico o se reemplace un equipo.
7. Mantener Node.js actualizado (versiones LTS con parches de seguridad).
