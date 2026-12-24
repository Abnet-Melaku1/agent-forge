ALTER TABLE "node_execution" DROP CONSTRAINT "node_execution_run_id_run_id_fk";
--> statement-breakpoint
ALTER TABLE "run" DROP CONSTRAINT "run_workflow_version_id_workflow_version_id_fk";
--> statement-breakpoint
ALTER TABLE "workflow_version" DROP CONSTRAINT "workflow_version_workflow_id_workflow_id_fk";
--> statement-breakpoint
ALTER TABLE "node_execution" ADD CONSTRAINT "node_execution_run_id_run_id_fk" FOREIGN KEY ("run_id") REFERENCES "public"."run"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "run" ADD CONSTRAINT "run_workflow_version_id_workflow_version_id_fk" FOREIGN KEY ("workflow_version_id") REFERENCES "public"."workflow_version"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workflow_version" ADD CONSTRAINT "workflow_version_workflow_id_workflow_id_fk" FOREIGN KEY ("workflow_id") REFERENCES "public"."workflow"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ix_run_version" ON "run" USING btree ("workflow_version_id");