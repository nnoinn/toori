-- S-210 시간대 부분 마감(#616 12/2 nnoinn 승인, #707). 원장님이 시간대 안의 일부 시간을 '다른 곳 예약'으로 막은 기록이다.
-- 한 줄 = 시간대 하나 × 디자이너 하나(비우면 전체) × 이어진 시간 하나. 고치거나 지우지 않는다(되돌리기 없음).
-- 시간대 안인지·30분 단위인지·판매 전인지는 저장 함수가 본다. 새 표만 더해서 지금 있는 데이터에 영향이 없다.
CREATE TABLE "slot_window_blocks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"window_id" uuid NOT NULL,
	"designer_name" text,
	"start_at" timestamp with time zone NOT NULL,
	"end_at" timestamp with time zone NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "slot_window_blocks_designer_name_check" CHECK ("slot_window_blocks"."designer_name" is null or ("slot_window_blocks"."designer_name" = btrim("slot_window_blocks"."designer_name") and "slot_window_blocks"."designer_name" <> '')),
	CONSTRAINT "slot_window_blocks_time_order_check" CHECK ("slot_window_blocks"."end_at" > "slot_window_blocks"."start_at")
);
--> statement-breakpoint
ALTER TABLE "slot_window_blocks" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "slot_window_blocks" ADD CONSTRAINT "slot_window_blocks_window_id_slot_windows_id_fk" FOREIGN KEY ("window_id") REFERENCES "public"."slot_windows"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "slot_window_blocks" ADD CONSTRAINT "slot_window_blocks_created_by_profiles_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."profiles"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "slot_window_blocks_window_id_idx" ON "slot_window_blocks" USING btree ("window_id");
