import { LOGIN_STEPS } from "@/features/auth/constants";

/** Progreso de 3 pasos; `current` empieza en 0. */
export function LoginSteps({ current }: { current: number }) {
  return (
    <ol
      aria-label="Progreso del inicio de sesión"
      className="grid grid-cols-3 gap-2"
    >
      {LOGIN_STEPS.map((label, index) => {
        const isCurrent = index === current;
        const isDone = index < current;
        return (
          <li
            key={label}
            aria-current={isCurrent ? "step" : undefined}
            className="flex flex-col gap-2"
          >
            <span
              className={`h-1 rounded-sm ${
                isCurrent ? "bg-accent" : isDone ? "bg-ink" : "bg-line"
              }`}
            />
            <span
              className={`text-xs ${
                isCurrent
                  ? "font-bold text-ink"
                  : isDone
                    ? "font-semibold text-ink-soft"
                    : "font-semibold text-ink-muted"
              }`}
            >
              {index + 1} · {label}
            </span>
          </li>
        );
      })}
    </ol>
  );
}
