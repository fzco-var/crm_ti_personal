"use client";

import { useId, useState, useTransition } from "react";
import { deleteUser } from "@/features/users/actions";

/**
 * Desactivar actúa al instante. Eliminar pide escribir el usuario guardado y
 * llama a `deleteUser`. En la cuenta propia, ninguna de las dos se permite.
 * `canToggleActive` y `canDelete` muestran cada fila; sin ninguna, no hay
 * zona de peligro.
 */
export function UserDangerZone({
  userId,
  active,
  username,
  isCurrentUser,
  disabled,
  canToggleActive,
  canDelete,
  onToggleActive,
  onDeleteStart,
  onDeleted,
  onDeleteError,
}: {
  userId: string;
  active: boolean;
  username: string;
  isCurrentUser: boolean;
  /** Tras eliminar, o mientras espera otra acción, todo queda bloqueado. */
  disabled: boolean;
  canToggleActive: boolean;
  canDelete: boolean;
  onToggleActive: () => void;
  onDeleteStart: () => void;
  /** Solo si `deleteUser` responde `ok`. */
  onDeleted: () => void;
  onDeleteError: (formError: string) => void;
}) {
  const id = useId();
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [confirmation, setConfirmation] = useState("");
  const [deleting, startTransition] = useTransition();
  const locked = isCurrentUser || disabled || deleting;

  function toggleConfirm() {
    setConfirmOpen(!confirmOpen);
    setConfirmation("");
  }

  function handleDelete() {
    onDeleteStart();
    startTransition(async () => {
      const result = await deleteUser(userId);
      if (!result.ok) {
        // Se conserva la confirmación: la pantalla no cambia.
        onDeleteError(result.formError ?? "");
        return;
      }
      setConfirmOpen(false);
      setConfirmation("");
      onDeleted();
    });
  }

  if (!canToggleActive && !canDelete) return null;

  return (
    <section
      aria-labelledby={`${id}-heading`}
      className="flex flex-col overflow-hidden rounded-card border border-tone-red-line bg-surface"
    >
      <h2
        id={`${id}-heading`}
        className="border-b border-tone-red-line px-7 py-5 text-lg font-bold text-tone-red-fg"
      >
        Zona de peligro
      </h2>
      {canToggleActive && (
        <div
          className={`flex flex-wrap items-center justify-between gap-4 px-7 py-5 ${canDelete ? "border-b border-tone-red-line" : ""}`}
        >
          <div className="flex min-w-0 flex-[1_1_320px] flex-col gap-1">
            <span className="text-field font-bold">
              {active ? "Desactivar cuenta" : "Reactivar cuenta"}
            </span>
            <span className="text-sm text-ink-muted">
              {active
                ? "No podrá iniciar sesión, pero se conservan sus datos. Puedes reactivarla cuando quieras."
                : "La cuenta está desactivada. Al reactivarla podrá volver a iniciar sesión."}
            </span>
          </div>
          <button
            type="button"
            className="crm-btn crm-btn-danger h-10 px-4 text-compact"
            disabled={locked}
            onClick={onToggleActive}
          >
            {active ? "Desactivar" : "Reactivar"}
          </button>
        </div>
      )}
      {canDelete && (
        <div className="flex flex-col gap-3.5 px-7 py-5">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex min-w-0 flex-[1_1_320px] flex-col gap-1">
              <span className="text-field font-bold">Eliminar usuario</span>
              <span className="text-sm text-ink-muted">
                Borra la cuenta para siempre. Sus tickets y notas quedan, con su
                nombre marcado como «(eliminado)».
              </span>
            </div>
            <button
              type="button"
              className="crm-btn crm-btn-danger-solid h-10 px-4 text-compact"
              aria-expanded={confirmOpen}
              disabled={locked}
              onClick={toggleConfirm}
            >
              Eliminar…
            </button>
          </div>
          {confirmOpen && (!locked || deleting) && (
            <div className="flex flex-col gap-2.5 rounded-xl border border-tone-red-line bg-tone-red-bg p-4">
              <label
                htmlFor={`${id}-confirm`}
                className="text-sm text-tone-red-fg"
              >
                Para confirmar, escribe{" "}
                <strong className="font-mono">{username}</strong>
              </label>
              <div className="flex flex-wrap gap-2.5">
                <input
                  id={`${id}-confirm`}
                  type="text"
                  autoComplete="off"
                  spellCheck={false}
                  className="crm-field crm-field-sm flex-[1_1_220px] border-danger-line font-mono"
                  value={confirmation}
                  disabled={deleting}
                  onChange={(event) => setConfirmation(event.target.value)}
                />
                <button
                  type="button"
                  className="crm-btn crm-btn-danger-solid"
                  disabled={confirmation !== username || deleting}
                  onClick={handleDelete}
                >
                  {deleting ? "Eliminando…" : "Eliminar definitivamente"}
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
