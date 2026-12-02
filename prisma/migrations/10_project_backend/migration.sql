-- AlterTable
ALTER TABLE "project" ADD COLUMN     "archived_at" TIMESTAMP(6),
ADD COLUMN     "number_project" SERIAL NOT NULL,
ADD COLUMN     "priority" VARCHAR(10) NOT NULL,
ALTER COLUMN "description" SET DATA TYPE VARCHAR(1000),
ALTER COLUMN "state" SET NOT NULL,
ALTER COLUMN "created_at" SET NOT NULL,
ALTER COLUMN "created_at" SET DEFAULT CURRENT_TIMESTAMP;

-- CreateTable
CREATE TABLE "project_milestone" (
    "id_milestone" UUID NOT NULL DEFAULT gen_random_uuid(),
    "id_project" UUID NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "due_date" DATE NOT NULL,
    "done" BOOLEAN NOT NULL DEFAULT false,
    "position" SMALLINT NOT NULL,

    CONSTRAINT "project_milestone_pkey" PRIMARY KEY ("id_milestone")
);

-- CreateTable
CREATE TABLE "project_activity" (
    "id_activity" UUID NOT NULL DEFAULT gen_random_uuid(),
    "id_project" UUID NOT NULL,
    "action" VARCHAR(20) NOT NULL,
    "text" VARCHAR(255) NOT NULL,
    "created_at" TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "project_activity_pkey" PRIMARY KEY ("id_activity")
);

-- CreateIndex
CREATE UNIQUE INDEX "project_milestone_id_project_position_key" ON "project_milestone"("id_project", "position");

-- CreateIndex
CREATE INDEX "project_activity_id_project_created_at_idx" ON "project_activity"("id_project", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "project_number_project_key" ON "project"("number_project");

-- AddForeignKey
ALTER TABLE "project_milestone" ADD CONSTRAINT "project_milestone_id_project_fkey" FOREIGN KEY ("id_project") REFERENCES "project"("id_project") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "project_activity" ADD CONSTRAINT "project_activity_id_project_fkey" FOREIGN KEY ("id_project") REFERENCES "project"("id_project") ON DELETE NO ACTION ON UPDATE NO ACTION;

