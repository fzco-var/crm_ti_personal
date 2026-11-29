-- AlterTable
ALTER TABLE "rol" ADD COLUMN     "created_at" TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "system" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "updated_at" TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- CreateTable
CREATE TABLE "rol_permission" (
    "id_rol" UUID NOT NULL,
    "permission" VARCHAR(30) NOT NULL,

    CONSTRAINT "rol_permission_pkey" PRIMARY KEY ("id_rol","permission")
);

-- CreateIndex
CREATE UNIQUE INDEX "rol_intern_key_key" ON "rol"("intern_key");

-- AddForeignKey
ALTER TABLE "rol_permission" ADD CONSTRAINT "rol_permission_id_rol_fkey" FOREIGN KEY ("id_rol") REFERENCES "rol"("id_rol") ON DELETE NO ACTION ON UPDATE NO ACTION;

