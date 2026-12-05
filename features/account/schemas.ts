import { z } from "zod";

// Esquemas de `/account`, compartidos con sus formularios.

/** El id de una sesión propia, para "Cerrar". */
export const sessionIdSchema = z.uuid("invalid");
