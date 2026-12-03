-- AlterTable
ALTER TABLE "services" ADD COLUMN     "auto_renew" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "cancel_reason" VARCHAR(150),
ADD COLUMN     "created_at" TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "end_date" DATE,
ADD COLUMN     "notes" VARCHAR(1000),
ADD COLUMN     "period" VARCHAR(5) NOT NULL,
ADD COLUMN     "provider" VARCHAR(60) NOT NULL,
ADD COLUMN     "state" VARCHAR(20) NOT NULL,
ADD COLUMN     "type_service" VARCHAR(30) NOT NULL,
DROP COLUMN "expiration_days",
ADD COLUMN     "expiration_days" SMALLINT NOT NULL;

-- CreateTable
CREATE TABLE "service_charge" (
    "id_charge" UUID NOT NULL DEFAULT gen_random_uuid(),
    "id_services" UUID NOT NULL,
    "period" DATE NOT NULL,
    "amount" INTEGER NOT NULL,
    "cost" INTEGER NOT NULL,
    "paid_at" DATE,

    CONSTRAINT "service_charge_pkey" PRIMARY KEY ("id_charge")
);

-- CreateTable
CREATE TABLE "service_activity" (
    "id_activity" UUID NOT NULL DEFAULT gen_random_uuid(),
    "id_services" UUID NOT NULL,
    "action" VARCHAR(20) NOT NULL,
    "text" VARCHAR(255) NOT NULL,
    "created_at" TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "service_activity_pkey" PRIMARY KEY ("id_activity")
);

-- CreateIndex
CREATE UNIQUE INDEX "service_charge_id_services_period_key" ON "service_charge"("id_services", "period");

-- CreateIndex
CREATE INDEX "service_activity_id_services_created_at_idx" ON "service_activity"("id_services", "created_at");

-- AddForeignKey
ALTER TABLE "service_charge" ADD CONSTRAINT "service_charge_id_services_fkey" FOREIGN KEY ("id_services") REFERENCES "services"("id_services") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "service_activity" ADD CONSTRAINT "service_activity_id_services_fkey" FOREIGN KEY ("id_services") REFERENCES "services"("id_services") ON DELETE NO ACTION ON UPDATE NO ACTION;

