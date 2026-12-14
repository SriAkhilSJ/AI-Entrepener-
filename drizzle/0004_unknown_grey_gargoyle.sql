CREATE TABLE "run_lease" (
	"lease_id" text PRIMARY KEY DEFAULT 'primary' NOT NULL,
	"holder" text NOT NULL,
	"acquired_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
