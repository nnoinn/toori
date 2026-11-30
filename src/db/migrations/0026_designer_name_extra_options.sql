-- S-110 1번 PR(칸만, #615)과 S-111 ① 옵션 칸(#659)을 한 마이그레이션으로(11/30 nnoinn). 메뉴·매물·시간대 서비스의 디자이너 이름(선택)과
-- 추가 요금 옵션(jsonb 배열, 기본 빈 목록, 10줄 이하), 마감 사유 same_time_booked(같은 시간 예약), 예약의 같은 시간 매물 다시 연 시각을 더한다.
-- 겹침 규칙(slots_no_overlap, 0011 트리거)은 그대로이고 S-110 2번 PR에서 바꾼다. 지금 있는 줄은 이름은 빈 값, 옵션은 빈 목록이다
ALTER TABLE "slot_windows" DROP CONSTRAINT "slot_windows_close_reason_check";--> statement-breakpoint
ALTER TABLE "slots" DROP CONSTRAINT "slots_close_reason_check";--> statement-breakpoint
ALTER TABLE "reservations" ADD COLUMN "same_time_reopened_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "menus" ADD COLUMN "designer_name" text;--> statement-breakpoint
ALTER TABLE "menus" ADD COLUMN "extra_options" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "slot_window_menus" ADD COLUMN "designer_name" text;--> statement-breakpoint
ALTER TABLE "slot_window_menus" ADD COLUMN "extra_options" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "slots" ADD COLUMN "designer_name" text;--> statement-breakpoint
ALTER TABLE "slots" ADD COLUMN "extra_options" jsonb DEFAULT '[]'::jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "menus" ADD CONSTRAINT "menus_designer_name_check" CHECK ("menus"."designer_name" is null or ("menus"."designer_name" = btrim("menus"."designer_name") and "menus"."designer_name" <> ''));--> statement-breakpoint
ALTER TABLE "menus" ADD CONSTRAINT "menus_extra_options_check" CHECK (jsonb_typeof("menus"."extra_options") = 'array' and jsonb_array_length("menus"."extra_options") <= 10);--> statement-breakpoint
ALTER TABLE "slot_window_menus" ADD CONSTRAINT "slot_window_menus_designer_name_check" CHECK ("slot_window_menus"."designer_name" is null or ("slot_window_menus"."designer_name" = btrim("slot_window_menus"."designer_name") and "slot_window_menus"."designer_name" <> ''));--> statement-breakpoint
ALTER TABLE "slot_window_menus" ADD CONSTRAINT "slot_window_menus_extra_options_check" CHECK (jsonb_typeof("slot_window_menus"."extra_options") = 'array' and jsonb_array_length("slot_window_menus"."extra_options") <= 10);--> statement-breakpoint
ALTER TABLE "slot_windows" ADD CONSTRAINT "slot_windows_close_reason_check" CHECK ("slot_windows"."close_reason" is null or "slot_windows"."close_reason" in ('other_channel', 'mistake', 'other', 'hold_released', 'admin', 'account_withdrawal', 'same_time_booked'));--> statement-breakpoint
ALTER TABLE "slots" ADD CONSTRAINT "slots_designer_name_check" CHECK ("slots"."designer_name" is null or ("slots"."designer_name" = btrim("slots"."designer_name") and "slots"."designer_name" <> ''));--> statement-breakpoint
ALTER TABLE "slots" ADD CONSTRAINT "slots_extra_options_check" CHECK (jsonb_typeof("slots"."extra_options") = 'array' and jsonb_array_length("slots"."extra_options") <= 10);--> statement-breakpoint
ALTER TABLE "slots" ADD CONSTRAINT "slots_close_reason_check" CHECK ("slots"."close_reason" is null or "slots"."close_reason" in ('other_channel', 'mistake', 'other', 'hold_released', 'admin', 'account_withdrawal', 'same_time_booked'));