-- CreateTable
CREATE TABLE "settings" (
    "id_settings" UUID NOT NULL,
    "time_zone" VARCHAR(40) NOT NULL DEFAULT 'America/Santiago',
    "date_format" VARCHAR(10) NOT NULL DEFAULT 'short',
    "require_two_factor" BOOLEAN NOT NULL DEFAULT true,
    "min_password_length" SMALLINT NOT NULL DEFAULT 8,
    "idle_timeout_minutes" SMALLINT NOT NULL DEFAULT 30,
    "updated_at" TIMESTAMP(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "settings_pkey" PRIMARY KEY ("id_settings")
);
