'use strict';
// Catálogo de permisos del sistema. Los roles (salvo superadmin) son configurables por el superadministrador.
const PERMISSIONS = {
  'dashboard.view': 'Ver dashboard general',
  'employees.view': 'Consultar directorio de empleados',
  'employees.manage': 'Registrar, editar, dar de baja y reactivar empleados',
  'employees.sensitive': 'Ver datos sensibles (CURP, NIP, biométricos)',
  'employees.import': 'Importar y exportar empleados',
  'attendance.view_all': 'Consultar asistencia de todos',
  'attendance.correct': 'Realizar correcciones justificadas de asistencia',
  'attendance.punch_self': 'Registrar su propia entrada/salida desde el portal',
  'access.view': 'Supervisar accesos e historial',
  'access.register': 'Registrar accesos manualmente (recepción)',
  'access.manage': 'Administrar zonas y permisos de acceso',
  'credentials.view': 'Consultar estado de credenciales',
  'credentials.manage': 'Emitir, bloquear y revocar credenciales',
  'visitors.view': 'Consultar visitantes',
  'visitors.manage': 'Registrar visitantes, entradas y salidas',
  'visitors.approve': 'Aprobar o rechazar cualquier visita',
  'schedules.view': 'Consultar horarios y turnos',
  'schedules.manage': 'Crear y asignar horarios, turnos y festivos',
  'incidents.view_all': 'Consultar incidencias de todos',
  'incidents.manage': 'Aprobar, rechazar y registrar incidencias',
  'incidents.request_self': 'Solicitar permisos, vacaciones e incidencias propias',
  'reports.view': 'Consultar centro de reportes',
  'reports.export': 'Exportar reportes (Excel, CSV, PDF)',
  'audit.view': 'Consultar bitácora de auditoría',
  'users.manage': 'Administrar cuentas de usuario (excepto administradores)',
  'users.manage_admins': 'Crear y eliminar administradores',
  'settings.view': 'Consultar configuración',
  'settings.manage': 'Configurar la empresa y políticas',
  'roles.manage': 'Configurar roles y permisos',
  'devices.manage': 'Administrar dispositivos conectados',
  'backups.manage': 'Crear y descargar respaldos',
};

const ROLES = {
  superadmin: 'Superadministrador',
  admin: 'Administrador',
  rh: 'Recursos Humanos',
  seguridad: 'Seguridad / Recepción',
  empleado: 'Empleado',
};

const DEFAULTS = {
  admin: ['dashboard.view', 'employees.view', 'employees.manage', 'employees.sensitive', 'employees.import',
    'attendance.view_all', 'attendance.correct', 'attendance.punch_self', 'access.view', 'access.register', 'access.manage',
    'credentials.view', 'credentials.manage', 'visitors.view', 'visitors.manage', 'visitors.approve',
    'schedules.view', 'schedules.manage', 'incidents.view_all', 'incidents.manage', 'incidents.request_self',
    'reports.view', 'reports.export', 'audit.view', 'users.manage', 'settings.view', 'devices.manage'],
  rh: ['dashboard.view', 'employees.view', 'employees.manage', 'employees.sensitive', 'employees.import',
    'attendance.view_all', 'attendance.correct', 'attendance.punch_self', 'schedules.view',
    'incidents.view_all', 'incidents.manage', 'incidents.request_self', 'reports.view', 'reports.export'],
  seguridad: ['dashboard.view', 'employees.view', 'access.view', 'access.register', 'credentials.view',
    'visitors.view', 'visitors.manage', 'attendance.punch_self', 'incidents.request_self', 'reports.view', 'reports.export'],
  empleado: ['attendance.punch_self', 'incidents.request_self'],
};

// Permisos que nunca se otorgan a roles distintos de superadmin
const SUPER_ONLY = new Set(['users.manage_admins', 'settings.manage', 'roles.manage', 'backups.manage']);

let cache = null;
function load(db) {
  const map = {};
  for (const r of Object.keys(ROLES)) map[r] = new Set();
  map.superadmin = new Set(Object.keys(PERMISSIONS));
  for (const row of db.prepare('SELECT role, permission FROM role_permissions').all()) {
    if (row.role !== 'superadmin' && PERMISSIONS[row.permission] && !SUPER_ONLY.has(row.permission)) map[row.role].add(row.permission);
  }
  cache = map;
  return map;
}
function invalidate() { cache = null; }
function permsFor(role) {
  if (!cache) load(require('./db').get());
  return cache[role] || new Set();
}
function can(user, perm) { return !!user && permsFor(user.role).has(perm); }

module.exports = { PERMISSIONS, ROLES, DEFAULTS, SUPER_ONLY, permsFor, can, invalidate, load };
