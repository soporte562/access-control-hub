# Migración a PostgreSQL / Supabase

La versión entregada usa SQLite para funcionar sin instalar nada. Para escalar a varias instancias o centralizar sedes, use el esquema equivalente `db/postgres/schema.sql` (PostgreSQL 15+, probado en 16), que incluye:

- Tipos nativos (`timestamptz`, `date`, `time`, `inet`, arreglos).
- **Row Level Security** en todas las tablas, por rol y por empleado: cada empleado ve solo su expediente, sus asistencias y sus incidencias; RH y administración según sus permisos; nadie puede autoaprobar solicitudes.
- Triggers de inmutabilidad en asistencia, accesos, historial y bitácora.
- Hora del servidor forzada en los registros (`now()`), aunque el cliente envíe otra.
- Encadenamiento SHA-256 de la bitácora calculado en la base de datos.

## Pasos

1. Crear la base y aplicar el esquema:
   ```bash
   createdb ach
   psql -d ach -v ON_ERROR_STOP=1 -f db/postgres/schema.sql
   ```
2. Crear un usuario de conexión que herede `ach_api` (sin `BYPASSRLS`, no dueño de las tablas):
   ```sql
   CREATE ROLE ach_app LOGIN PASSWORD '…' IN ROLE ach_api;
   ```
3. En la capa de datos (`src/lib/db.js`), sustituir `node:sqlite` por un cliente PostgreSQL (`pg`) y, al inicio de cada transacción, fijar el contexto:
   ```sql
   SELECT set_config('app.user_id', $1, true), set_config('app.role', $2, true), set_config('app.employee_id', $3, true);
   ```
   Para dispositivos use `app.role = 'dispositivo'`; para tareas del sistema, `superadmin`.
4. Migrar datos: exporte cada tabla de SQLite a CSV (`sqlite3 -csv`) e impórtelas con `\copy`, en el orden de dependencias (settings, role_permissions, shifts, departments, positions, employees, users, …). Desactive temporalmente los triggers de inmutabilidad solo durante la carga inicial.
5. **Supabase**: aplique el esquema en el editor SQL. Puede reemplazar `app.uid()` por `auth.uid()` y leer el rol desde un *custom claim* del JWT. Use Supabase Storage para fotografías con políticas equivalentes a las de `employees`.

## Verificación realizada

Con PostgreSQL 16 se comprobó que: el esquema carga sin errores; un empleado solo ve su propio registro; no puede insertar asistencias de otra persona; la hora enviada por el cliente se reemplaza por la del servidor; no puede crear solicitudes ya aprobadas; RH ve y aprueba incidencias pero no lee la bitácora; los registros inmutables no se pueden alterar; y el hash de la bitácora se calcula en la base de datos.
