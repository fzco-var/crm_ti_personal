import Link from "next/link";

/**
 * Lo que pinta una página en lugar de su contenido si el rol del usuario de
 * la sesión no tiene el permiso de la ruta.
 */
export function ForbiddenNotice() {
  return (
    <div className="crm-content">
      <section
        aria-labelledby="forbidden-heading"
        className="crm-card max-w-xl gap-4"
      >
        <div className="flex flex-col gap-1.5">
          <h1 id="forbidden-heading" className="crm-heading">
            No tienes permiso para ver esta sección.
          </h1>
          <p className="text-sm text-ink-muted">
            Pídele a un administrador que revise tu rol.
          </p>
        </div>
        <Link
          href="/dashboard"
          className="crm-btn crm-btn-secondary self-start"
        >
          Ir al dashboard
        </Link>
      </section>
    </div>
  );
}
