-- CreateTable
CREATE TABLE "login_rate_limit" (
    "id_rate_limit" UUID NOT NULL DEFAULT gen_random_uuid(),
    "key" VARCHAR(80) NOT NULL,
    "window_start" TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "count" INTEGER NOT NULL DEFAULT 0,
    "failed_login_count" SMALLINT NOT NULL DEFAULT 0,
    "locked_until" TIMESTAMP(6),
    "updated_at" TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "login_rate_limit_pkey" PRIMARY KEY ("id_rate_limit")
);

-- CreateIndex
CREATE UNIQUE INDEX "login_rate_limit_key_key" ON "login_rate_limit"("key");

-- CreateIndex
CREATE INDEX "login_rate_limit_updated_at_idx" ON "login_rate_limit"("updated_at");
