"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState, useTransition } from "react";
import { Alert } from "@/components/alert";
import { Breadcrumb } from "@/components/breadcrumb";
import { TextField } from "@/components/form-field";
import { CheckIcon, KeyIcon, MailIcon } from "@/components/icons";
import { useNow, useToday } from "@/components/use-today";
import { OUTRANKED_USER_TEXT, READ_ONLY_TEXT } from "@/features/auth/constants";
import { can, includesAll } from "@/features/auth/utils";
import { PasswordField } from "@/features/users/components/password-field";
import { RolePicker } from "@/features/users/components/role-picker";
import { UserDangerZone } from "@/features/users/components/user-danger-zone";
import { UserSecurity } from "@/features/users/components/user-security";
import { UserStatusBadge } from "@/features/users/components/user-status-badge";
import { UsernameField } from "@/features/users/components/username-field";
import type { PermissionKey, Role } from "@/features/roles/types/role";
import { getRoleName } from "@/features/roles/utils";
import {
  resetTwoFactor,
  revokeUserSession,
  revokeUserSessions,
  revokeUserTrustedDevice,
  revokeUserTrustedDevices,
  setUserActive,
  updateUser,
} from "@/features/users/actions";
import type {
  TrustedDevice,
  TrustedDevicesResult,
  User,
  UserActionField,
  UserActionResult,
  UserFormValues,
  UserSession,
  UserSessionsResult,
} from "@/features/users/types/user";
import {
  type UserField,
  type UserFieldError,
  daysSince,
  formatLastAccess,
  formatPasswordAge,
  getFullName,
  getPasswordError,
  getRevokedDevicesText,
  getUserFieldErrors,
  getUserRole,
  isTemporaryPasswordExpired,
  toLocalDateKey,
} from "@/features/users/utils";
import { formatDate } from "@/features/tickets/utils";
import { getInitials } from "@/lib/text";

type ChangeKey = keyof UserFormValues;

// En el orden en que se listan los cambios sin guardar.
const CHANGE_LABELS: [ChangeKey, string][] = [
  ["firstName", "nombre"],
  ["lastName", "apellido"],
  ["username", "usuario"],
  ["email", "email"],
  ["roleId", "rol"],
];

// Mensajes de la plantilla de edición, más los de repetidos del alta, que
// solo da el servidor.
const FIELD_MESSAGES: Record<
  UserField,
  Partial<Record<UserFieldError, string>>
> = {
  firstName: {
    empty: "El nombre no puede quedar vacío.",
    tooLong: "Máximo 30 caracteres.",
  },
  lastName: {
    empty: "El apellido no puede quedar vacío.",
    tooLong: "Máximo 30 caracteres.",
  },
  username: {
    empty: "De 3 a 24 caracteres: minúsculas, números, punto o guion bajo.",
    invalid: "De 3 a 24 caracteres: minúsculas, números, punto o guion bajo.",
    taken: "Ese nombre de usuario ya existe.",
  },
  email: {
    empty: "Ese email no parece válido.",
    invalid: "Ese email no parece válido.",
    tooLong: "Máximo 255 caracteres.",
    taken: "Ese email ya está en uso.",
  },
};

type EditErrors = Partial<
  Record<UserField | "roleId" | "tempPassword", string>
>;

// Lo que respondió el servidor, junto con los valores que se le enviaron.
interface ServerResult {
  submitted: UserFormValues & { tempPassword: string };
  fieldErrors: Partial<Record<UserActionField, string>>;
}

const SERVER_FIELDS: [UserActionField, keyof EditErrors][] = [
  ["firstName", "firstName"],
  ["lastName", "lastName"],
  ["username", "username"],
  ["email", "email"],
  ["roleId", "roleId"],
  ["temporaryPassword", "tempPassword"],
];

function getServerMessage(
  field: keyof EditErrors,
  code: string,
  minPasswordLength: number,
) {
  if (field === "roleId") return "Elige un rol válido.";
  if (field === "tempPassword") {
    return code === "tooLong"
      ? "Máximo 128 caracteres."
      : `Necesita al menos ${minPasswordLength} caracteres.`;
  }
  return (
    FIELD_MESSAGES[field][code as UserFieldError] ??
    FIELD_MESSAGES[field].invalid ??
    FIELD_MESSAGES[field].empty
  );
}

/**
 * El texto de la tarjeta Contraseña. `now` sale de `useNow`: sin la hora del
 * navegador, una temporal todavía no se muestra vencida.
 */
function getPasswordText(
  { passwordTemporary, passwordChangedAt }: User,
  today: string,
  now: number | null,
) {
  if (!passwordTemporary) {
    return `Cambiada ${formatPasswordAge(daysSince(today, passwordChangedAt))}. Por seguridad no se puede ver.`;
  }
  const expired =
    now !== null &&
    isTemporaryPasswordExpired(true, passwordChangedAt, new Date(now));
  return expired
    ? "Temporal, vencida. Define otra contraseña temporal para que pueda entrar."
    : "Temporal, aún sin cambiar.";
}

/** Un error del servidor se muestra mientras su campo siga con el valor enviado. */
function getServerErrors(
  result: ServerResult | null,
  current: ServerResult["submitted"],
  minPasswordLength: number,
): EditErrors {
  const errors: EditErrors = {};
  if (!result) return errors;
  for (const [serverField, field] of SERVER_FIELDS) {
    const code = result.fieldErrors[serverField];
    if (code && current[field] === result.submitted[field]) {
      errors[field] = getServerMessage(field, code, minPasswordLength);
    }
  }
  return errors;
}

function toFormValues(user: User): UserFormValues {
  return {
    firstName: user.firstName,
    lastName: user.lastName,
    username: user.username,
    email: user.email,
    roleId: user.roleId,
  };
}

function getChanges(
  roles: Role[],
  values: UserFormValues,
  original: UserFormValues,
  hasTempPassword: boolean,
) {
  const changes = CHANGE_LABELS.filter(
    ([key]) => values[key] !== original[key],
  ).map(([key, label]) =>
    key === "roleId"
      ? `rol (${getRoleName(roles, original.roleId)} → ${getRoleName(roles, values.roleId)})`
      : label,
  );
  return hasTempPassword ? [...changes, "contraseña temporal"] : changes;
}

/** Una contraseña temporal vacía no cuenta; más corta que el mínimo, impide guardar. */
function getErrors(
  values: UserFormValues,
  tempPassword: string,
  minPasswordLength: number,
): EditErrors {
  const errors: EditErrors = {};
  const fieldErrors = getUserFieldErrors(values);
  for (const field of Object.keys(fieldErrors) as UserField[]) {
    const error = fieldErrors[field];
    if (error) errors[field] = FIELD_MESSAGES[field][error];
  }
  const passwordError = tempPassword
    ? getPasswordError(tempPassword, minPasswordLength)
    : null;
  if (passwordError === "tooShort") {
    errors.tempPassword = `Necesita al menos ${minPasswordLength} caracteres.`;
  } else if (passwordError === "tooLong") {
    errors.tempPassword = "Máximo 128 caracteres.";
  }
  return errors;
}

/**
 * `bfcacheId` reinicia la edición al entrar por un enlace, no con atrás.
 * Las fechas dependen del día del navegador: sin él, no hay formulario.
 */
export function UserEditForm({
  user,
  roles,
  sessionUserId,
  sessions,
  trustedDevices,
  minPasswordLength,
  created = false,
  permissions,
}: {
  user: User;
  roles: Role[];
  /** El usuario de la sesión: marca la cuenta propia. */
  sessionUserId: string;
  /** Las sesiones vigentes del usuario. */
  sessions: UserSession[];
  /** Sus dispositivos de confianza vigentes. */
  trustedDevices: TrustedDevice[];
  /** El de la política de Seguridad; el servidor vuelve a comprobarlo. */
  minPasswordLength: number;
  /** Viene del alta: muestra "Usuario @… creado con el rol …". */
  created?: boolean;
  /** Los permisos del usuario de la sesión. */
  permissions: PermissionKey[];
}) {
  const { bfcacheId } = useRouter();
  const today = useToday();

  if (!today) {
    return (
      <div className="crm-content">
        <p role="status" className="text-sm text-ink-muted">
          Cargando usuario…
        </p>
      </div>
    );
  }
  return (
    <EditForm
      key={bfcacheId}
      user={user}
      roles={roles}
      sessionUserId={sessionUserId}
      sessions={sessions}
      trustedDevices={trustedDevices}
      minPasswordLength={minPasswordLength}
      today={today}
      created={created}
      permissions={permissions}
    />
  );
}

function EditForm({
  user,
  roles,
  sessionUserId,
  sessions: initialSessions,
  trustedDevices: initialTrustedDevices,
  minPasswordLength,
  today,
  created,
  permissions,
}: {
  user: User;
  roles: Role[];
  sessionUserId: string;
  sessions: UserSession[];
  trustedDevices: TrustedDevice[];
  minPasswordLength: number;
  today: string;
  created: boolean;
  permissions: PermissionKey[];
}) {
  const id = useId();
  const now = useNow();
  // El usuario guardado. Las acciones inmediatas lo cambian sin pasar por "Guardar".
  const [account, setAccount] = useState(user);
  // Las sesiones vigentes; "Cerrar" las reemplaza por la lista devuelta.
  const [sessions, setSessions] = useState(initialSessions);
  // Los dispositivos de confianza; "Revocar" los reemplaza por la lista devuelta.
  const [trustedDevices, setTrustedDevices] = useState(initialTrustedDevices);
  const original = toFormValues(account);
  const [values, setValues] = useState(original);
  const [tempOpen, setTempOpen] = useState(false);
  const [tempPassword, setTempPassword] = useState("");
  const [tried, setTried] = useState(false);
  const [notice, setNotice] = useState("");
  const [deleted, setDeleted] = useState(false);
  // El aviso del alta se cierra al cambiar cualquier campo.
  const [createdOpen, setCreatedOpen] = useState(created);
  const [serverResult, setServerResult] = useState<ServerResult | null>(null);
  const [formError, setFormError] = useState("");
  const [pending, startTransition] = useTransition();

  const isCurrentUser = account.id === sessionUserId;
  // Regla contra la escalada: su rol guardado tiene permisos que yo no tengo.
  const outranked = !includesAll(
    permissions,
    getUserRole(roles, account)?.permissions ?? [],
  );
  const canEdit = can(permissions, "usuarios.editar") && !outranked;
  let readOnlyText = "";
  if (!can(permissions, "usuarios.editar")) readOnlyText = READ_ONLY_TEXT;
  else if (outranked) readOnlyText = OUTRANKED_USER_TEXT;
  const activeTempPassword = tempOpen ? tempPassword : "";
  const changes = getChanges(
    roles,
    values,
    original,
    Boolean(activeTempPassword),
  );
  const allErrors = getErrors(values, activeTempPassword, minPasswordLength);
  const isValid = Object.keys(allErrors).length === 0;
  const serverErrors = getServerErrors(
    serverResult,
    { ...values, tempPassword: activeTempPassword },
    minPasswordLength,
  );
  const errors = { ...serverErrors, ...(tried ? allErrors : {}) };
  const hasFieldErrors = Object.keys(errors).length > 0;
  const fullName = getFullName(account);

  function change(patch: Partial<UserFormValues>) {
    setValues((current) => ({ ...current, ...patch }));
    setCreatedOpen(false);
  }

  function closeTempPassword() {
    setTempOpen(false);
    setTempPassword("");
  }

  /** Al guardar, el usuario que devuelve el servidor pasa a ser el guardado. */
  function save() {
    if (!isValid) {
      setTried(true);
      return;
    }
    if (pending) return;
    const submitted = { ...values, tempPassword: activeTempPassword };
    const count = changes.length;
    setFormError("");
    startTransition(async () => {
      const result = await updateUser({
        id: account.id,
        ...values,
        ...(activeTempPassword && { temporaryPassword: activeTempPassword }),
      });
      if (!result.ok) {
        setServerResult({ submitted, fieldErrors: result.fieldErrors ?? {} });
        setFormError(result.formError ?? "");
        setTried(true);
        return;
      }
      if (result.user) {
        setAccount(result.user);
        setValues(toFormValues(result.user));
      }
      // La contraseña temporal borró sus dispositivos de confianza.
      if (activeTempPassword) setTrustedDevices([]);
      setServerResult(null);
      setNotice(`Cambios guardados (${count}).`);
      closeTempPassword();
      setTried(false);
    });
  }

  /**
   * Acciones que no pasan por "Guardar". El aviso solo aparece si responden
   * `ok`; si fallan, se muestra su `formError` y la pantalla no cambia.
   */
  function runImmediate(
    action: () => Promise<UserActionResult>,
    successNotice: string,
    // Desactivar y restablecer la 2FA también borran sus sesiones y sus
    // dispositivos de confianza.
    closesSessions = false,
    // Recibe el resultado, también si falla (los errores de campo del panel).
    onResult?: (result: UserActionResult) => void,
  ) {
    if (pending) return;
    setFormError("");
    startTransition(async () => {
      const result = await action();
      onResult?.(result);
      if (!result.ok) {
        setFormError(result.formError ?? "");
        return;
      }
      if (result.user) setAccount(result.user);
      if (closesSessions) {
        setSessions([]);
        setTrustedDevices([]);
      }
      setNotice(successNotice);
    });
  }

  /**
   * "Revocar" un dispositivo de confianza o todos: inmediato, sin pasar por
   * "Guardar". Pinta la lista devuelta y el aviso.
   */
  function runTrustedDevices(
    action: () => Promise<TrustedDevicesResult>,
    getNotice: (revoked: number) => string,
  ) {
    if (pending) return;
    setFormError("");
    startTransition(async () => {
      const result = await action();
      if (!result.ok) {
        setFormError(result.formError);
        return;
      }
      const revoked = Math.max(
        0,
        trustedDevices.length - result.trustedDevices.length,
      );
      setTrustedDevices(result.trustedDevices);
      setNotice(getNotice(revoked));
    });
  }

  /**
   * "Cerrar" una sesión o todas: inmediato, sin pasar por "Guardar". Pinta la
   * lista devuelta y el aviso, que puede depender de cuántas se cerraron.
   */
  function runSessions(
    action: () => Promise<UserSessionsResult>,
    getNotice: (closed: number) => string,
  ) {
    if (pending) return;
    setFormError("");
    startTransition(async () => {
      const result = await action();
      if (!result.ok) {
        setFormError(result.formError);
        return;
      }
      const closed = Math.max(0, sessions.length - result.sessions.length);
      setSessions(result.sessions);
      setNotice(getNotice(closed));
    });
  }

  function discard() {
    setValues(original);
    closeTempPassword();
    setTried(false);
    setServerResult(null);
  }

  return (
    <form
      className="crm-content"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
    >
      <div className="flex flex-col gap-4">
        <Breadcrumb
          items={[
            { label: "Configuración" },
            { label: "Usuarios", href: "/users" },
            { label: fullName },
          ]}
        />
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex min-w-0 items-center gap-4">
            <span className="flex size-14 flex-none items-center justify-center rounded-full border border-line bg-surface font-mono text-brand font-medium text-ink-soft">
              {getInitials(values.firstName, values.lastName)}
            </span>
            <div className="flex min-w-0 flex-col gap-1.5">
              <div className="flex flex-wrap items-center gap-2.5">
                <h1 className="text-[28px] leading-tight font-bold tracking-[-0.02em]">
                  Editar usuario
                </h1>
                <UserStatusBadge active={account.active} />
              </div>
              <span className="text-sm text-ink-muted">
                {fullName} ·{" "}
                <span className="font-mono">@{account.username}</span> · creado
                el {formatDate(toLocalDateKey(account.createdAt))} · último
                acceso{" "}
                {formatLastAccess(
                  today,
                  account.lastAccessAt === null
                    ? null
                    : daysSince(today, account.lastAccessAt),
                )}
              </span>
            </div>
          </div>
          <div className="flex flex-wrap gap-2.5">
            <Link href="/users" className="crm-btn crm-btn-secondary">
              Volver
            </Link>
            {canEdit && (
              <button
                type="submit"
                className="crm-btn crm-btn-primary"
                disabled={changes.length === 0 || deleted || pending}
              >
                <CheckIcon />
                {pending ? "Guardando…" : "Guardar cambios"}
              </button>
            )}
          </div>
        </div>
      </div>

      {readOnlyText && <Alert variant="neutral">{readOnlyText}</Alert>}

      {canEdit && changes.length > 0 && (
        <div
          role="status"
          className="flex flex-wrap items-center gap-3 rounded-control border border-line-strong bg-surface px-4 py-3 text-sm"
        >
          <span className="size-2 rounded-full bg-accent" />
          <span className="min-w-0 flex-[1_1_220px]">
            <strong>
              {changes.length === 1 ? "1 cambio" : `${changes.length} cambios`}
            </strong>{" "}
            sin guardar: {changes.join(", ")}
          </span>
          <button
            type="button"
            className="crm-btn crm-btn-sm crm-btn-secondary"
            disabled={deleted}
            onClick={discard}
          >
            Descartar
          </button>
        </div>
      )}

      {createdOpen && (
        <Alert variant="success" onClose={() => setCreatedOpen(false)}>
          Usuario @{account.username} creado con el rol{" "}
          {getRoleName(roles, account.roleId)}.
        </Alert>
      )}

      {notice && (
        <Alert
          variant="success"
          action={
            deleted && (
              <Link
                href="/users"
                className="crm-hit font-bold text-tone-green-fg underline"
              >
                Ver listado
              </Link>
            )
          }
          onClose={deleted ? undefined : () => setNotice("")}
        >
          {notice}
        </Alert>
      )}

      {formError && !pending && <Alert variant="danger">{formError}</Alert>}

      {tried && hasFieldErrors && (
        <Alert variant="danger">
          Revisa los campos marcados antes de guardar.
        </Alert>
      )}

      <div className="flex flex-wrap items-start gap-6">
        <div className="flex min-w-0 flex-[999_1_560px] flex-col gap-6">
          <fieldset
            role="presentation"
            disabled={deleted || !canEdit}
            className="flex min-w-0 flex-col gap-6"
          >
            <section aria-labelledby={`${id}-data`} className="crm-card gap-5">
              <h2 id={`${id}-data`} className="crm-heading">
                Datos y cuenta
              </h2>
              <div className="grid grid-cols-[repeat(auto-fit,minmax(min(220px,100%),1fr))] gap-5">
                <TextField
                  label="Nombre"
                  value={values.firstName}
                  error={errors.firstName}
                  modified={values.firstName !== original.firstName}
                  disabled={deleted}
                  onChange={(event) =>
                    change({ firstName: event.target.value })
                  }
                />
                <TextField
                  label="Apellido"
                  value={values.lastName}
                  error={errors.lastName}
                  modified={values.lastName !== original.lastName}
                  disabled={deleted}
                  onChange={(event) => change({ lastName: event.target.value })}
                />
                <UsernameField
                  value={values.username}
                  error={errors.username}
                  modified={values.username !== original.username}
                  disabled={deleted}
                  onChange={(username) => change({ username })}
                >
                  {values.username !== original.username && (
                    <span className="text-compact text-ink-muted">
                      Deberá entrar con el nuevo nombre de usuario.
                    </span>
                  )}
                </UsernameField>
                <TextField
                  label="Email"
                  type="email"
                  value={values.email}
                  error={errors.email}
                  modified={values.email !== original.email}
                  disabled={deleted}
                  onChange={(event) =>
                    change({ email: event.target.value.trim() })
                  }
                >
                  {values.email !== original.email && (
                    <span className="text-compact text-ink-muted">
                      Enviaremos un enlace de confirmación al email nuevo.
                    </span>
                  )}
                </TextField>
              </div>
            </section>

            <section
              aria-labelledby={`${id}-password`}
              className="crm-card gap-4"
            >
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="flex flex-col gap-1">
                  <h2 id={`${id}-password`} className="crm-heading">
                    Contraseña
                  </h2>
                  <p className="text-sm text-ink-muted">
                    {getPasswordText(account, today, now)}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    className="crm-btn crm-btn-secondary h-10 px-3.5 text-compact"
                    disabled={!account.active || deleted}
                    onClick={() =>
                      setNotice(
                        `Enviamos un enlace para restablecer la contraseña a ${account.email}.`,
                      )
                    }
                  >
                    <MailIcon size={15} />
                    Enviar enlace de restablecimiento
                  </button>
                  <button
                    type="button"
                    className="crm-btn crm-btn-secondary h-10 px-3.5 text-compact"
                    aria-expanded={tempOpen}
                    disabled={deleted || isCurrentUser}
                    onClick={() =>
                      tempOpen ? closeTempPassword() : setTempOpen(true)
                    }
                  >
                    <KeyIcon />
                    {tempOpen
                      ? "Cancelar contraseña temporal"
                      : "Definir contraseña temporal"}
                  </button>
                </div>
              </div>
              {isCurrentUser && (
                <p className="text-compact leading-[1.45] text-ink-muted">
                  Para cambiar tu contraseña, ve a{" "}
                  <Link
                    href="/account"
                    className="crm-link crm-hit text-ink-soft hover:text-ink"
                  >
                    Mi cuenta
                  </Link>
                  .
                </p>
              )}
              {tempOpen && (
                <div className="rounded-xl border border-line bg-surface-muted p-4">
                  <PasswordField
                    label="Contraseña temporal"
                    placeholder={`Mínimo ${minPasswordLength} caracteres`}
                    emptyLabel="Escribe o genera una"
                    value={tempPassword}
                    error={errors.tempPassword}
                    disabled={deleted}
                    onChange={(password) => {
                      setTempPassword(password);
                      setCreatedOpen(false);
                    }}
                  >
                    <span className="text-compact text-ink-muted">
                      Se le pedirá cambiarla en su próximo inicio de sesión y se
                      cerrarán sus sesiones abiertas.
                    </span>
                  </PasswordField>
                </div>
              )}
            </section>

            <RolePicker
              roles={roles}
              permissions={permissions}
              value={values.roleId}
              savedRoleId={original.roleId}
              error={errors.roleId}
              legend="Rol del usuario"
              disabled={isCurrentUser || deleted || !canEdit}
              onChange={(roleId) => change({ roleId })}
            >
              {isCurrentUser && (
                <p className="text-compact text-ink-muted">
                  Es tu cuenta: no puedes cambiar tu rol, desactivarla ni
                  eliminarla.
                </p>
              )}
            </RolePicker>
          </fieldset>

          <UserDangerZone
            userId={account.id}
            active={account.active}
            username={account.username}
            isCurrentUser={isCurrentUser}
            disabled={deleted || pending}
            canToggleActive={canEdit}
            canDelete={can(permissions, "usuarios.eliminar") && !outranked}
            onToggleActive={() =>
              runImmediate(
                () => setUserActive(account.id, !account.active),
                account.active
                  ? "Cuenta desactivada y sesiones cerradas."
                  : "Cuenta reactivada.",
                account.active,
              )
            }
            onDeleteStart={() => setFormError("")}
            onDeleted={() => {
              // Bloquea la pantalla y enlaza al listado.
              setDeleted(true);
              setNotice(`Usuario @${account.username} eliminado.`);
            }}
            onDeleteError={setFormError}
          />
        </div>
        <UserSecurity
          account={account}
          isCurrentUser={isCurrentUser}
          sessions={sessions}
          trustedDevices={trustedDevices}
          disabled={deleted || pending}
          canManage={canEdit}
          onRevokeSession={(sessionId) =>
            runSessions(
              () => revokeUserSession(account.id, sessionId),
              () => "Sesión cerrada.",
            )
          }
          onRevokeAllSessions={() =>
            runSessions(
              () => revokeUserSessions(account.id),
              (closed) =>
                closed === 1
                  ? "Cerramos 1 sesión."
                  : `Cerramos ${closed} sesiones.`,
            )
          }
          onRevokeTrustedDevice={(deviceId) =>
            runTrustedDevices(
              () => revokeUserTrustedDevice(account.id, deviceId),
              () => "Dispositivo revocado.",
            )
          }
          onRevokeAllTrustedDevices={() =>
            runTrustedDevices(
              () => revokeUserTrustedDevices(account.id),
              getRevokedDevicesText,
            )
          }
          minPasswordLength={minPasswordLength}
          onResetTwoFactor={(temporaryPassword, onResult) =>
            runImmediate(
              () => resetTwoFactor({ id: account.id, temporaryPassword }),
              "2FA restablecida. Envíale la contraseña temporal: al entrar configurará la 2FA y elegirá otra contraseña.",
              true,
              (result) => {
                // La contraseña temporal del formulario ya no tendría sentido.
                if (result.ok) closeTempPassword();
                onResult(result);
              },
            )
          }
        />
      </div>
    </form>
  );
}
