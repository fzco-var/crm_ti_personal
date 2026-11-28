"use client";

import { useMemo, useSyncExternalStore } from "react";

/** Minuto local del navegador, como "2026-11-28T14:05": cambia una vez por minuto. */
function toMinuteStamp(date: Date) {
  const pad = (value: number) => String(value).padStart(2, "0");
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `T${pad(date.getHours())}:${pad(date.getMinutes())}`
  );
}

// Avisa al empezar cada minuto y al volver a la pestaña.
function subscribe(onChange: () => void) {
  let timer: ReturnType<typeof setTimeout>;
  const schedule = () => {
    const now = new Date();
    const untilNextMinute =
      (60 - now.getSeconds()) * 1000 - now.getMilliseconds();
    timer = setTimeout(() => {
      onChange();
      schedule();
    }, untilNextMinute);
  };
  schedule();
  document.addEventListener("visibilitychange", onChange);
  return () => {
    clearTimeout(timer);
    document.removeEventListener("visibilitychange", onChange);
  };
}

/**
 * La fecha y hora local del navegador, con precisión de minutos. Es nula en el
 * servidor y durante la hidratación, como `useToday`: el prerender no la conoce.
 */
export function useClock(): Date | null {
  const stamp = useSyncExternalStore(
    subscribe,
    () => toMinuteStamp(new Date()),
    () => null,
  );
  // Sin zona en el texto, `new Date` lo lee como hora local.
  return useMemo(() => (stamp ? new Date(stamp) : null), [stamp]);
}
