-- AlterTable
ALTER TABLE "settings" ALTER COLUMN "min_password_length" SET DEFAULT 12;

-- Las filas con el antiguo valor por defecto pasan a 12; otro valor elegido desde la app se respeta.
UPDATE "settings" SET "min_password_length" = 12 WHERE "min_password_length" = 8;
