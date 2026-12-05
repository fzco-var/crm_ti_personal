-- AlterTable
ALTER TABLE "ticket_activity" ADD COLUMN     "author_name" VARCHAR(61);

-- AlterTable
ALTER TABLE "tickets" ADD COLUMN     "id_user_requester" UUID,
ADD COLUMN     "requester_name" VARCHAR(61);

-- CreateIndex
CREATE INDEX "tickets_id_user_requester_idx" ON "tickets"("id_user_requester");

-- AddForeignKey
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_id_user_requester_fkey" FOREIGN KEY ("id_user_requester") REFERENCES "users"("id_user") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- Añadido a mano: los tickets "Yo" pasan al autor de su entrada `opened`
-- más antigua.
UPDATE "tickets" AS t
SET "id_user_requester" = (
  SELECT a."id_user"
  FROM "ticket_activity" AS a
  WHERE a."id_ticket" = t."id_ticket"
    AND a."kind" = 'opened'
  ORDER BY a."created_at" ASC, a."id_activity" ASC
  LIMIT 1
)
WHERE t."reported_by_me" = true;

-- Añadido a mano: los tickets "Yo" sin autor conocido quedan como
-- "Usuario eliminado".
UPDATE "tickets"
SET "requester_name" = ''
WHERE "reported_by_me" = true
  AND "id_user_requester" IS NULL;

-- AlterTable
ALTER TABLE "tickets" DROP COLUMN "reported_by_me";

-- Añadido a mano: Prisma no modela este CHECK. Un ticket tiene como mucho un
-- solicitante: un contacto o un usuario del CRM.
ALTER TABLE "tickets" ADD CONSTRAINT "tickets_requester_check" CHECK ("id_client" IS NULL OR "id_user_requester" IS NULL);
