// localStorage: el correo recordado, como texto.
export const REMEMBERED_EMAIL_KEY = "crm:remembered-email:v1";
// localStorage: la hora ISO de la última actividad, compartida por las pestañas.
export const LAST_ACTIVITY_KEY = "crm:last-activity:v1";

// Cierre por inactividad: como mucho, una escritura de la actividad cada 15 s
// y una comprobación del plazo cada 30 s.
export const ACTIVITY_WRITE_INTERVAL_MS = 15_000;
export const IDLE_CHECK_INTERVAL_MS = 30_000;

// La contraseña de todas las cuentas de ejemplo; la usa prisma/seed.ts.
export const DEMO_PASSWORD = "crm-demo-2026";

export const TRUST_DEVICE_DAYS = 30;

// 2FA: códigos de respaldo por usuario y emisor de la app
// autenticadora (lib/totp.ts lo repite, porque solo importa de node:crypto).
export const BACKUP_CODE_COUNT = 10;
export const TOTP_ISSUER = "CRM TI";

// Cookies httpOnly del servidor: la sesión, el progreso entre pasos y los
// dispositivos de confianza.
export const SESSION_COOKIE = "crm_session";
export const LOGIN_COOKIE = "crm_login";
export const TRUSTED_COOKIE = "crm_trusted";

export const SESSION_MAX_AGE_DAYS = 7;
export const LOGIN_MAX_AGE_MINUTES = 10;

// Bloqueo: fallos seguidos de contraseña o código antes del primer bloqueo.
export const MAX_FAILED_LOGINS = 5;

// Espera creciente: desde el quinto fallo seguido, cada fallo
// bloquea 1, 2, 4, 8 y luego 15 minutos como máximo.
export const LOCK_BASE_MINUTES = 1;
export const LOCK_MAX_MINUTES = 15;
// Tope del contador de fallos, por debajo del máximo de un SmallInt.
export const MAX_FAILED_COUNT = 1000;

// Tope global por cuenta: el fallo número 50 seguido, desde cualquier IP,
// bloquea 15 minutos y reinicia el contador.
export const GLOBAL_MAX_FAILED_LOGINS = 50;
export const GLOBAL_LOCK_MINUTES = 15;

// Límite por IP de las acciones del login: peticiones por ventana fija.
export const IP_LIMIT = 30;
export const IP_WINDOW_MINUTES = 15;

// Limpieza de login_rate_limit: filas sin cambios en 7 días y sin bloqueo
// vigente, como mucho una vez cada 10 minutos por proceso.
export const RATE_LIMIT_RETENTION_DAYS = 7;
export const RATE_LIMIT_CLEANUP_INTERVAL_MS = 10 * 60_000;

// Como mucho, una escritura de last_seen_at por minuto.
export const SESSION_TOUCH_INTERVAL_MS = 60_000;

export const LOGIN_STEPS = ["Cuenta", "Contraseña", "Código"] as const;

export const DEMO_HINT = "Datos de ejemplo: contraseña crm-demo-2026";

// Permisos por rol: respuestas de las Server Actions.
export const FORBIDDEN_ERROR = "No tienes permiso para hacer esto.";
export const ESCALATION_USER_ERROR =
  "No puedes cambiar a un usuario con permisos que tú no tienes.";
export const ESCALATION_ROLE_ASSIGN_ERROR =
  "No puedes asignar un rol con permisos que tú no tienes.";
export const ESCALATION_ROLE_ERROR =
  "No puedes dar ni cambiar permisos que tú no tienes.";
export const OWN_ROLE_ERROR = "No puedes cambiar tu propio rol.";

// Aviso de las ediciones que el rol de la sesión no puede guardar.
export const READ_ONLY_TEXT = "Solo lectura: tu rol no permite editar.";
// Aviso de /settings para quien edita Regional pero no Seguridad.
export const SECURITY_ADMIN_TEXT =
  "Solo un rol con todos los permisos puede cambiar Seguridad.";
// Avisos de `/users/[id]` y `/roles/[id]` cuando la regla contra la escalada
// impide cambiar el registro.
export const OUTRANKED_USER_TEXT =
  "Este usuario tiene permisos que tú no tienes: no puedes cambiarlo.";
export const OUTRANKED_ROLE_TEXT =
  "Este rol tiene permisos que tú no tienes: no puedes cambiarlo.";
export const OWN_ROLE_TEXT = "Es tu rol: no puedes cambiarlo.";
