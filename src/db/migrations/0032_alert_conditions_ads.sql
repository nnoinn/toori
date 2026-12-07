-- C-604 조건 알림·밤에도 받기와 A-110 광고(#720 12/4 nnoinn 승인, 고를 것 넷 모두 (가)).
-- alert_conditions: 손님이 정한 조건(요일·시간대·최대 판매가·동네·업종·최소 할인율). 비운 조건은 상관없음. 한 사람 개수는 저장 함수가 본다.
-- terms_agreements.terms_type에 night_alert(밤 9시~아침 8시 광고성 알림 수신)를 더한다.
-- ads: 운영자가 넣는 광고(대상·자리·그림·제목·설명(목록 사이 카드, 선택, #751)·주소·기간·순서·켜기). 그림은 공개 버킷 ad-images(적용할 때 콘솔에서 만든다).
-- ad_daily_stats: 광고 × 한국 날짜마다 보인 수·누른 수.
-- 같은 매물 한 번·하루 최대 횟수는 notifications로, 밤에 게시된 매물은 아침 8시 작업이 다시 맞춰서 센다(새 표 없음).
-- cron_runs.job에 condition-alerts(조건 알림, 5분마다)를 더한다(#750 12/6 nnoinn Q4 (가)). 작업 주소·pg_cron 등록은 함수 PR에서 만든다.
CREATE TABLE "ad_daily_stats" (
	"ad_id" uuid NOT NULL,
	"stat_date" date NOT NULL,
	"impressions" integer DEFAULT 0 NOT NULL,
	"clicks" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "ad_daily_stats_ad_id_stat_date_pk" PRIMARY KEY("ad_id","stat_date"),
	CONSTRAINT "ad_daily_stats_counts_check" CHECK ("ad_daily_stats"."impressions" >= 0 and "ad_daily_stats"."clicks" >= 0)
);
--> statement-breakpoint
ALTER TABLE "ad_daily_stats" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "ads" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"audience" text NOT NULL,
	"placement" text NOT NULL,
	"image_path" text NOT NULL,
	"title" text NOT NULL,
	"description" text,
	"link_url" text NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ads_audience_check" CHECK ("ads"."audience" in ('customer', 'owner')),
	CONSTRAINT "ads_placement_check" CHECK (("ads"."audience" = 'customer' and "ads"."placement" in ('home_banner', 'list_card')) or ("ads"."audience" = 'owner' and "ads"."placement" in ('dashboard_banner', 'owner_benefit'))),
	CONSTRAINT "ads_title_check" CHECK (btrim("ads"."title") <> ''),
	CONSTRAINT "ads_description_check" CHECK ("ads"."description" is null or btrim("ads"."description") <> ''),
	CONSTRAINT "ads_period_check" CHECK ("ads"."ends_at" > "ads"."starts_at")
);
--> statement-breakpoint
ALTER TABLE "ads" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "alert_conditions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"customer_id" uuid NOT NULL,
	"weekdays" smallint[] DEFAULT '{}'::smallint[] NOT NULL,
	"time_ranges" text[] DEFAULT '{}'::text[] NOT NULL,
	"max_sale_price" integer,
	"sigungu_code" text,
	"category" text,
	"min_discount_rate" smallint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "alert_conditions_weekdays_check" CHECK ("alert_conditions"."weekdays" <@ array[0, 1, 2, 3, 4, 5, 6]::smallint[]),
	CONSTRAINT "alert_conditions_time_ranges_check" CHECK ("alert_conditions"."time_ranges" <@ array['morning', 'afternoon', 'evening']::text[]),
	CONSTRAINT "alert_conditions_max_sale_price_check" CHECK ("alert_conditions"."max_sale_price" is null or "alert_conditions"."max_sale_price" > 0),
	CONSTRAINT "alert_conditions_category_check" CHECK ("alert_conditions"."category" is null or "alert_conditions"."category" in ('hair', 'nail_lash')),
	CONSTRAINT "alert_conditions_min_discount_rate_check" CHECK ("alert_conditions"."min_discount_rate" is null or "alert_conditions"."min_discount_rate" between 10 and 50)
);
--> statement-breakpoint
ALTER TABLE "alert_conditions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "terms_agreements" DROP CONSTRAINT "terms_agreements_terms_type_check";--> statement-breakpoint
ALTER TABLE "cron_runs" DROP CONSTRAINT "cron_runs_job_check";--> statement-breakpoint
ALTER TABLE "ad_daily_stats" ADD CONSTRAINT "ad_daily_stats_ad_id_ads_id_fk" FOREIGN KEY ("ad_id") REFERENCES "public"."ads"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "ads" ADD CONSTRAINT "ads_created_by_profiles_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."profiles"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "alert_conditions" ADD CONSTRAINT "alert_conditions_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ads_live_idx" ON "ads" USING btree ("audience","placement","enabled","starts_at");--> statement-breakpoint
CREATE INDEX "alert_conditions_customer_id_idx" ON "alert_conditions" USING btree ("customer_id");--> statement-breakpoint
ALTER TABLE "terms_agreements" ADD CONSTRAINT "terms_agreements_terms_type_check" CHECK ("terms_agreements"."terms_type" in ('service', 'privacy', 'location', 'supplier', 'marketing', 'age14', 'interest_alert', 'night_alert'));--> statement-breakpoint
ALTER TABLE "cron_runs" ADD CONSTRAINT "cron_runs_job_check" CHECK ("cron_runs"."job" in ('payments-sweep', 'reminders', 'settlement-batch', 'slot-digest', 'weekly-suggest', 'condition-alerts'));