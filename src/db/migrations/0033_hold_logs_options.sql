-- 3-B 남은 표(#720 12/6 nnoinn 승인, 고를 것 셋 모두 (가))와 S-111 ② 고른 옵션의 결제·환불·정산(#659 12/6 승인, 고를 것 셋 모두 (가)).
-- slot_hold_logs(X-305): 홀딩마다 한 줄. 누가 했는지는 남기지 않는다. 시간이 다 돼 끝난 홀딩은 줄을 고치지 않고 expires_at으로 계산한다.
-- reservations.new_customer(X-209): 결제 확정 때 그 샵 첫 예약인지. 이미 있는 예약은 비워 둔다(가산하지 않음).
-- menu_price_changes(A-113): menus.list_price가 바뀔 때 아래 트리거가 저절로 남긴다. 메뉴를 처음 만들 때는 남기지 않는다.
-- orders.extra_options·options_amount: 손님이 고른 옵션(결제 시작 때 매물 값을 복사)과 금액 합. 이미 있는 주문은 빈 목록·0이라 예약 금액 = 판매가.
-- reservations.skipped_option_ids·skipped_options_amount: 원장님이 방문 처리 때 뺀 옵션. 방문(visited)일 때만, 둘은 같이 비거나 같이 찬다.
-- refunds.reason에 option_skipped(하지 않은 옵션 돌려주기)를 더하고, 예약 하나에 하나만 둔다(refunds_option_skipped_unique).
CREATE TABLE "menu_price_changes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"menu_id" uuid NOT NULL,
	"previous_list_price" integer NOT NULL,
	"list_price" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "menu_price_changes_price_check" CHECK ("menu_price_changes"."previous_list_price" > 0 and "menu_price_changes"."list_price" > 0 and "menu_price_changes"."previous_list_price" <> "menu_price_changes"."list_price")
);
--> statement-breakpoint
ALTER TABLE "menu_price_changes" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "slot_hold_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"slot_id" uuid NOT NULL,
	"window_id" uuid,
	"started_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"ended_at" timestamp with time zone,
	"end_reason" text,
	CONSTRAINT "slot_hold_logs_end_reason_check" CHECK ("slot_hold_logs"."end_reason" is null or "slot_hold_logs"."end_reason" in ('paid', 'released')),
	CONSTRAINT "slot_hold_logs_ended_check" CHECK (("slot_hold_logs"."ended_at" is null) = ("slot_hold_logs"."end_reason" is null)),
	CONSTRAINT "slot_hold_logs_expires_check" CHECK ("slot_hold_logs"."expires_at" > "slot_hold_logs"."started_at")
);
--> statement-breakpoint
ALTER TABLE "slot_hold_logs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "refunds" DROP CONSTRAINT "refunds_reason_check";--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "extra_options" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "options_amount" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "reservations" ADD COLUMN "new_customer" boolean;--> statement-breakpoint
ALTER TABLE "reservations" ADD COLUMN "skipped_option_ids" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "reservations" ADD COLUMN "skipped_options_amount" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "menu_price_changes" ADD CONSTRAINT "menu_price_changes_menu_id_menus_id_fk" FOREIGN KEY ("menu_id") REFERENCES "public"."menus"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "slot_hold_logs" ADD CONSTRAINT "slot_hold_logs_slot_id_slots_id_fk" FOREIGN KEY ("slot_id") REFERENCES "public"."slots"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "slot_hold_logs" ADD CONSTRAINT "slot_hold_logs_window_id_slot_windows_id_fk" FOREIGN KEY ("window_id") REFERENCES "public"."slot_windows"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "menu_price_changes_menu_id_created_at_idx" ON "menu_price_changes" USING btree ("menu_id","created_at");--> statement-breakpoint
CREATE INDEX "slot_hold_logs_started_at_idx" ON "slot_hold_logs" USING btree ("started_at");--> statement-breakpoint
CREATE INDEX "slot_hold_logs_slot_id_started_at_idx" ON "slot_hold_logs" USING btree ("slot_id","started_at");--> statement-breakpoint
CREATE UNIQUE INDEX "refunds_option_skipped_unique" ON "refunds" USING btree ("reservation_id") WHERE "refunds"."reason" = 'option_skipped';--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_extra_options_check" CHECK (jsonb_typeof("orders"."extra_options") = 'array' and jsonb_array_length("orders"."extra_options") <= 10);--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_options_amount_check" CHECK ("orders"."options_amount" >= 0);--> statement-breakpoint
ALTER TABLE "reservations" ADD CONSTRAINT "reservations_skipped_options_amount_check" CHECK ("reservations"."skipped_options_amount" >= 0);--> statement-breakpoint
ALTER TABLE "reservations" ADD CONSTRAINT "reservations_skipped_options_check" CHECK ((cardinality("reservations"."skipped_option_ids") = 0) = ("reservations"."skipped_options_amount" = 0));--> statement-breakpoint
ALTER TABLE "reservations" ADD CONSTRAINT "reservations_skipped_options_visited_check" CHECK (cardinality("reservations"."skipped_option_ids") = 0 or "reservations"."visit_result" is not distinct from 'visited');--> statement-breakpoint
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_reason_check" CHECK ("refunds"."reason" in ('customer_cancel', 'owner_fault', 'auto_cancel', 'admin_exception', 'agreed_cancel', 'void', 'option_skipped'));--> statement-breakpoint
-- 정가 변경 기록(A-113, #720 고를 것 3 (가)): 메뉴 정가가 바뀔 때만 한 줄 남긴다. 메뉴를 고치는 길이 늘어도 빠지지 않는다
CREATE FUNCTION "menus_record_list_price_change"() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  INSERT INTO "public"."menu_price_changes" ("menu_id", "previous_list_price", "list_price")
  VALUES (NEW."id", OLD."list_price", NEW."list_price");
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "menus_list_price_change" AFTER UPDATE OF "list_price" ON "menus" FOR EACH ROW WHEN (OLD."list_price" IS DISTINCT FROM NEW."list_price") EXECUTE FUNCTION "menus_record_list_price_change"();