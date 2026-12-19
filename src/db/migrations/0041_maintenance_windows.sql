-- 서비스 점검(A-117, #881 12/17 nnoinn 승인, 0041). 점검 하나가 한 줄이고 새 표만 더해서 점검 없이 적용한다.
-- 점검 중인지는 저장하지 않고 starts_at·ends_at으로 계산한다(끝 시각이 되면 따로 도는 작업 없이 저절로 열린다).
-- 끝나지 않은(ended_at이 빈) 점검은 하나만 둔다(maintenance_windows_open_unique).
CREATE TABLE "maintenance_windows" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"mode" text NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"message" text,
	"created_by" uuid NOT NULL,
	"ended_at" timestamp with time zone,
	"ended_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "maintenance_windows_mode_check" CHECK ("maintenance_windows"."mode" in ('payments_only', 'full')),
	CONSTRAINT "maintenance_windows_period_check" CHECK ("maintenance_windows"."ends_at" > "maintenance_windows"."starts_at"),
	CONSTRAINT "maintenance_windows_message_check" CHECK ("maintenance_windows"."message" is null or btrim("maintenance_windows"."message") <> ''),
	CONSTRAINT "maintenance_windows_ended_by_check" CHECK ("maintenance_windows"."ended_by" is null or "maintenance_windows"."ended_at" is not null)
);
--> statement-breakpoint
ALTER TABLE "maintenance_windows" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "maintenance_windows" ADD CONSTRAINT "maintenance_windows_created_by_profiles_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."profiles"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "maintenance_windows" ADD CONSTRAINT "maintenance_windows_ended_by_profiles_id_fk" FOREIGN KEY ("ended_by") REFERENCES "public"."profiles"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "maintenance_windows_open_unique" ON "maintenance_windows" USING btree (("ended_at" is null)) WHERE "maintenance_windows"."ended_at" is null;