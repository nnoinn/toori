-- 등록증 가리기 대기(A-115, #907 12/19 nnoinn 승인, 0042). 새 표와 예약 작업 이름 하나만 더해서 점검 없이 적용한다.
-- 샵마다 한 줄이고, 주민등록번호 뒷자리를 아직 확인하지 못한 새 등록증의 원본 경로와 다음에 다시 할 시각을 둔다. 가리기를 마치면 줄을 지운다.
-- 끝내 가리지 못해 원본을 지운 줄(gave_up_at)에는 경로와 다음에 할 시각이 남지 않는다(business_doc_waits_state_check).
-- cron_runs.job에 business-doc-waits(등록증 다시 가리기, 10분마다)를 더한다. 작업 주소·pg_cron 등록은 함수 PR에서 한다.
CREATE TABLE "business_doc_waits" (
	"shop_id" uuid PRIMARY KEY NOT NULL,
	"path" text,
	"reason" text NOT NULL,
	"uploaded_at" timestamp with time zone NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"next_try_at" timestamp with time zone,
	"gave_up_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "business_doc_waits_reason_check" CHECK ("business_doc_waits"."reason" in ('reviewing', 'ai_limit', 'ai_unavailable')),
	CONSTRAINT "business_doc_waits_attempts_check" CHECK ("business_doc_waits"."attempts" >= 0),
	CONSTRAINT "business_doc_waits_state_check" CHECK (("business_doc_waits"."gave_up_at" is null) = ("business_doc_waits"."path" is not null) and ("business_doc_waits"."gave_up_at" is null) = ("business_doc_waits"."next_try_at" is not null))
);
--> statement-breakpoint
ALTER TABLE "business_doc_waits" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "cron_runs" DROP CONSTRAINT "cron_runs_job_check";--> statement-breakpoint
ALTER TABLE "business_doc_waits" ADD CONSTRAINT "business_doc_waits_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."shops"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "business_doc_waits_next_try_at_idx" ON "business_doc_waits" USING btree ("next_try_at") WHERE "business_doc_waits"."gave_up_at" is null;--> statement-breakpoint
ALTER TABLE "cron_runs" ADD CONSTRAINT "cron_runs_job_check" CHECK ("cron_runs"."job" in ('payments-sweep', 'reminders', 'settlement-batch', 'slot-digest', 'weekly-suggest', 'condition-alerts', 'business-doc-waits'));