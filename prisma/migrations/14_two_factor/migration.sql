-- AlterTable
ALTER TABLE "users" ADD COLUMN     "totp_last_step" INTEGER,
ADD COLUMN     "totp_secret" VARCHAR(255),
ADD COLUMN     "two_factor_reset_at" TIMESTAMP(6);

-- Añadido a mano: ninguna cuenta tiene secreto TOTP, así que ninguna 2FA
-- "Activa" es real. Todas pasan a "Pendiente".
UPDATE "users" SET "two_factor_active" = false;

-- CreateTable
CREATE TABLE "user_backup_code" (
    "id_backup_code" UUID NOT NULL DEFAULT gen_random_uuid(),
    "id_user" UUID NOT NULL,
    "code_hash" CHAR(64) NOT NULL,
    "used_at" TIMESTAMP(6),
    "created_at" TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "user_backup_code_pkey" PRIMARY KEY ("id_backup_code")
);

-- CreateIndex
CREATE INDEX "user_backup_code_id_user_idx" ON "user_backup_code"("id_user");

-- CreateIndex
CREATE UNIQUE INDEX "user_backup_code_id_user_code_hash_key" ON "user_backup_code"("id_user", "code_hash");

-- AddForeignKey
ALTER TABLE "user_backup_code" ADD CONSTRAINT "user_backup_code_id_user_fkey" FOREIGN KEY ("id_user") REFERENCES "users"("id_user") ON DELETE NO ACTION ON UPDATE NO ACTION;

