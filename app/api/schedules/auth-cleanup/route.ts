import { handleSchedule } from "@vercel/schedules";
import { cleanupAuthRows } from "@/features/auth/verification";

// Limpieza diaria de login_rate_limit y trusted_device (schedule `auth-cleanup`
// de vercel.json). Solo la invoca el scheduler: handleSchedule responde 400 a
// lo demás. No lee cookies ni sesión, ni devuelve datos.
export const POST = handleSchedule(async () => {
  const { rateLimits, trustedDevices } = await cleanupAuthRows(new Date());
  // cleanupAuthRows ya registró el error; la ejecución queda como fallida.
  if (rateLimits === null || trustedDevices === null) {
    throw new Error("limpieza programada incompleta");
  }
  console.log(
    `[auth] limpieza programada: ${rateLimits} filas de login_rate_limit y ${trustedDevices} de trusted_device`,
  );
});
