import { CURRENT_USER_ID } from "@/features/users/constants";

// localStorage: la sesión simulada (JSON de AuthSession).
export const SESSION_STORAGE_KEY = "crm:session:v1";
// localStorage: el correo recordado, como texto.
export const REMEMBERED_EMAIL_KEY = "crm:remembered-email:v1";
// localStorage: JSON de TrustedDevices.
export const TRUSTED_DEVICES_KEY = "crm:trusted-devices:v1";
// sessionStorage: JSON de PendingLogin.
export const PENDING_LOGIN_KEY = "crm:login-pending:v1";

// La contraseña de todas las cuentas de ejemplo.
export const DEMO_PASSWORD = "crm-demo-2026";
export const DEMO_TOTP_CODE = "123456";
export const DEMO_BACKUP_CODES = ["ABCD-1234", "EFGH-5678", "JKLM-9012"];

// Las cuentas con passkey de ejemplo.
export const PASSKEY_USER_IDS = [CURRENT_USER_ID];

export const TRUST_DEVICE_DAYS = 30;

// Duración de los estados de carga simulados.
export const AUTH_DELAY_MS = 800;

export const LOGIN_STEPS = ["Cuenta", "Contraseña", "Código"] as const;

export const DEMO_HINT =
  "Datos de ejemplo: contraseña crm-demo-2026 · código 123456 · respaldo ABCD-1234";
