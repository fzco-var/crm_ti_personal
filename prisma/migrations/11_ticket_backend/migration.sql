-- AlterTable
ALTER TABLE "ticket_activity" ADD COLUMN     "id_client" UUID,
ADD COLUMN     "kind" VARCHAR(20) NOT NULL,
ALTER COLUMN "action" SET DATA TYPE VARCHAR(255),
ALTER COLUMN "text" SET DATA TYPE VARCHAR(1000),
ALTER COLUMN "created_at" SET NOT NULL;

-- AlterTable
ALTER TABLE "tickets" ADD COLUMN     "reported_by_me" BOOLEAN NOT NULL DEFAULT false,
ALTER COLUMN "priority" SET NOT NULL,
ALTER COLUMN "priority" SET DATA TYPE VARCHAR(10),
ALTER COLUMN "state_ticket" SET NOT NULL,
ALTER COLUMN "created_at" SET NOT NULL,
ALTER COLUMN "description" SET DATA TYPE VARCHAR(2000),
ALTER COLUMN "resolution" SET DATA TYPE VARCHAR(1000),
ALTER COLUMN "type_ticket" SET NOT NULL;

-- CreateIndex
CREATE INDEX "ticket_activity_id_ticket_created_at_idx" ON "ticket_activity"("id_ticket", "created_at");

-- AddForeignKey
ALTER TABLE "ticket_activity" ADD CONSTRAINT "ticket_activity_id_client_fkey" FOREIGN KEY ("id_client") REFERENCES "client"("id_client") ON DELETE NO ACTION ON UPDATE NO ACTION;

