-- A-115 AI 입점 심사(#660 12/7 nnoinn 승인, 고를 것 둘 다 (가))와 AI 호출 기록(연결 30).
-- shop_reviews: 입점 신청(다시 신청 포함) 한 번에 한 줄. 자동 승인이면 걸린 이유가 없고 운영자 확인이면 하나 이상이다.
--   AI가 실패하거나 한도에 걸린 것은 결과가 아니라 걸린 이유 한 줄이다. 읽은 값이 있으면 모델도 있고, 탈퇴 정리로 지웠으면 읽은 값이 비어 있다.
-- admin_actions.admin_id: AI 자동 승인(shop.auto_approve)일 때만 비울 수 있다. 고치거나 지울 수 없는 트리거(0016)는 그대로다.
-- ai_calls: AI API를 실제로 부를 때마다 한 줄. 모든 원장님 합계 월 한도와 원장님 한 명의 하루·한 달 한도를 센다.
CREATE TABLE "ai_calls" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"purpose" text NOT NULL,
	"owner_id" uuid NOT NULL,
	"model" text NOT NULL,
	"ok" boolean NOT NULL,
	"error" text,
	"input_tokens" integer DEFAULT 0 NOT NULL,
	"output_tokens" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "ai_calls_purpose_check" CHECK ("ai_calls"."purpose" in ('menu_photo', 'business_doc')),
	CONSTRAINT "ai_calls_error_check" CHECK ("ai_calls"."ok" = ("ai_calls"."error" is null)),
	CONSTRAINT "ai_calls_tokens_check" CHECK ("ai_calls"."input_tokens" >= 0 and "ai_calls"."output_tokens" >= 0)
);
--> statement-breakpoint
ALTER TABLE "ai_calls" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "shop_reviews" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_id" uuid NOT NULL,
	"applied_at" timestamp with time zone NOT NULL,
	"result" text NOT NULL,
	"read_values" jsonb,
	"issues" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"model" text,
	"checked_at" timestamp with time zone NOT NULL,
	"erased_at" timestamp with time zone,
	CONSTRAINT "shop_reviews_shop_id_applied_at_unique" UNIQUE("shop_id","applied_at"),
	CONSTRAINT "shop_reviews_result_check" CHECK ("shop_reviews"."result" in ('auto_approved', 'needs_admin')),
	CONSTRAINT "shop_reviews_issues_check" CHECK (jsonb_typeof("shop_reviews"."issues") = 'array'),
	CONSTRAINT "shop_reviews_result_issues_check" CHECK (("shop_reviews"."result" = 'auto_approved') = ("shop_reviews"."issues" = '[]'::jsonb)),
	CONSTRAINT "shop_reviews_read_values_check" CHECK ("shop_reviews"."read_values" is null or (jsonb_typeof("shop_reviews"."read_values") = 'object' and "shop_reviews"."model" is not null)),
	CONSTRAINT "shop_reviews_erased_check" CHECK ("shop_reviews"."erased_at" is null or "shop_reviews"."read_values" is null)
);
--> statement-breakpoint
ALTER TABLE "shop_reviews" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "admin_actions" ALTER COLUMN "admin_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "ai_calls" ADD CONSTRAINT "ai_calls_owner_id_owners_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."owners"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shop_reviews" ADD CONSTRAINT "shop_reviews_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."shops"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "ai_calls_purpose_created_at_idx" ON "ai_calls" USING btree ("purpose","created_at");--> statement-breakpoint
CREATE INDEX "ai_calls_owner_id_created_at_idx" ON "ai_calls" USING btree ("owner_id","created_at");--> statement-breakpoint
CREATE INDEX "shop_reviews_result_checked_at_idx" ON "shop_reviews" USING btree ("result","checked_at");--> statement-breakpoint
ALTER TABLE "admin_actions" ADD CONSTRAINT "admin_actions_admin_id_check" CHECK ("admin_actions"."admin_id" is not null or "admin_actions"."action" in ('shop.auto_approve'));