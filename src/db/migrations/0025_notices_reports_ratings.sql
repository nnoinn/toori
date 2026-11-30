-- 공지(A-107)·신고(C-311·A-111)·이용 만족도 별점(C-508) (#616, 3단계 3-A, 11/29 nnoinn 승인). 공지 표, 알림 결과 inbox_only(알림함에만), 신고 표, 별점 표를 만든다.
-- 신고 사유에는 안내 없는 추가 요금(S-111, #659·#663)도 넣는다. 새 표라 채울 것이 없다
CREATE TABLE "reports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"customer_id" uuid NOT NULL,
	"shop_id" uuid NOT NULL,
	"slot_id" uuid,
	"window_id" uuid,
	"reason" text NOT NULL,
	"memo" text,
	"status" text DEFAULT 'open' NOT NULL,
	"handled_by" uuid,
	"handled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reports_reason_check" CHECK ("reports"."reason" in ('fake_info', 'price_inflation', 'offensive', 'undisclosed_extra_charge', 'other')),
	CONSTRAINT "reports_status_check" CHECK ("reports"."status" in ('open', 'actioned', 'dismissed')),
	CONSTRAINT "reports_target_check" CHECK ("reports"."slot_id" is null or "reports"."window_id" is null),
	CONSTRAINT "reports_memo_check" CHECK ("reports"."reason" <> 'other' or ("reports"."memo" is not null and btrim("reports"."memo") <> '')),
	CONSTRAINT "reports_handled_check" CHECK (("reports"."status" = 'open') = ("reports"."handled_at" is null) and ("reports"."handled_at" is null) = ("reports"."handled_by" is null))
);
--> statement-breakpoint
ALTER TABLE "reports" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "reservation_ratings" (
	"reservation_id" uuid PRIMARY KEY NOT NULL,
	"score" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "reservation_ratings_score_check" CHECK ("reservation_ratings"."score" between 1 and 5)
);
--> statement-breakpoint
ALTER TABLE "reservation_ratings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "notices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"title" text NOT NULL,
	"body" text NOT NULL,
	"audience" text NOT NULL,
	"banner_ends_at" timestamp with time zone NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "notices_audience_check" CHECK ("notices"."audience" in ('all', 'customer', 'owner')),
	CONSTRAINT "notices_text_check" CHECK (btrim("notices"."title") <> '' and btrim("notices"."body") <> '')
);
--> statement-breakpoint
ALTER TABLE "notices" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "notifications" DROP CONSTRAINT "notifications_status_check";--> statement-breakpoint
ALTER TABLE "reports" ADD CONSTRAINT "reports_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reports" ADD CONSTRAINT "reports_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."shops"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reports" ADD CONSTRAINT "reports_slot_id_slots_id_fk" FOREIGN KEY ("slot_id") REFERENCES "public"."slots"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reports" ADD CONSTRAINT "reports_window_id_slot_windows_id_fk" FOREIGN KEY ("window_id") REFERENCES "public"."slot_windows"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reports" ADD CONSTRAINT "reports_handled_by_profiles_id_fk" FOREIGN KEY ("handled_by") REFERENCES "public"."profiles"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reservation_ratings" ADD CONSTRAINT "reservation_ratings_reservation_id_reservations_id_fk" FOREIGN KEY ("reservation_id") REFERENCES "public"."reservations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "notices" ADD CONSTRAINT "notices_created_by_profiles_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."profiles"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "reports_customer_slot_unique" ON "reports" USING btree ("customer_id","slot_id") WHERE "reports"."slot_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "reports_customer_window_unique" ON "reports" USING btree ("customer_id","window_id") WHERE "reports"."window_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "reports_customer_shop_unique" ON "reports" USING btree ("customer_id","shop_id") WHERE "reports"."slot_id" is null and "reports"."window_id" is null;--> statement-breakpoint
CREATE INDEX "reports_status_created_at_idx" ON "reports" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "reports_shop_id_idx" ON "reports" USING btree ("shop_id");--> statement-breakpoint
CREATE INDEX "notices_banner_ends_at_idx" ON "notices" USING btree ("banner_ends_at");--> statement-breakpoint
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_status_check" CHECK ("notifications"."status" in ('sent', 'failed', 'no_device', 'inbox_only'));