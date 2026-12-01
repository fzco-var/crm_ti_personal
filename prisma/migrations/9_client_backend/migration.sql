-- DropForeignKey
ALTER TABLE "client" DROP CONSTRAINT "client_id_rol_fkey";

-- AlterTable
ALTER TABLE "client" DROP COLUMN "id_rol",
ADD COLUMN     "archived_at" TIMESTAMP(6),
ADD COLUMN     "contact_role" VARCHAR(20) NOT NULL,
ADD COLUMN     "created_at" TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ALTER COLUMN "email" SET DATA TYPE VARCHAR(255),
ALTER COLUMN "notes" SET DATA TYPE VARCHAR(1000);

-- CreateTable
CREATE TABLE "client_activity" (
    "id_activity" UUID NOT NULL DEFAULT gen_random_uuid(),
    "id_client" UUID NOT NULL,
    "action" VARCHAR(20) NOT NULL,
    "text" VARCHAR(255) NOT NULL,
    "created_at" TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "client_activity_pkey" PRIMARY KEY ("id_activity")
);

-- CreateIndex
CREATE INDEX "client_activity_id_client_created_at_idx" ON "client_activity"("id_client", "created_at");

-- AddForeignKey
ALTER TABLE "client_activity" ADD CONSTRAINT "client_activity_id_client_fkey" FOREIGN KEY ("id_client") REFERENCES "client"("id_client") ON DELETE NO ACTION ON UPDATE NO ACTION;

