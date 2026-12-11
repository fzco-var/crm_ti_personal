-- AlterTable
ALTER TABLE "users" DROP COLUMN "trust_reset_at";

-- CreateTable
CREATE TABLE "trusted_device" (
    "id_trusted_device" UUID NOT NULL DEFAULT gen_random_uuid(),
    "id_user" UUID NOT NULL,
    "token_hash" CHAR(64) NOT NULL,
    "ip" VARCHAR(45),
    "user_agent" VARCHAR(255),
    "created_at" TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_used_at" TIMESTAMP(6),
    "expires_at" TIMESTAMP(6) NOT NULL,

    CONSTRAINT "trusted_device_pkey" PRIMARY KEY ("id_trusted_device")
);

-- CreateIndex
CREATE UNIQUE INDEX "trusted_device_token_hash_key" ON "trusted_device"("token_hash");

-- CreateIndex
CREATE INDEX "trusted_device_id_user_idx" ON "trusted_device"("id_user");

-- AddForeignKey
ALTER TABLE "trusted_device" ADD CONSTRAINT "trusted_device_id_user_fkey" FOREIGN KEY ("id_user") REFERENCES "users"("id_user") ON DELETE NO ACTION ON UPDATE NO ACTION;

