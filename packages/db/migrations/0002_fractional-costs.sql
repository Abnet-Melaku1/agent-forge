ALTER TABLE "node_execution" ALTER COLUMN "cost_cents" SET DATA TYPE numeric(14, 6);--> statement-breakpoint
ALTER TABLE "run" ALTER COLUMN "cost_cents" SET DATA TYPE numeric(14, 6);