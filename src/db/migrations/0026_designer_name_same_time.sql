-- S-110 1번 PR(칸만) (#615, 11/26 제안·11/29 nnoinn 승인). 메뉴·매물·시간대 서비스의 디자이너 이름(선택), 마감 사유 same_time_booked(같은 시간 예약),
-- 예약의 같은 시간 매물 다시 연 시각을 더한다. 겹침 규칙(slots_no_overlap, 0011 트리거)은 그대로이고 2번 PR에서 바꾼다. 지금 있는 줄은 모두 빈 값이다
ALTER TABLE "slot_windows" DROP CONSTRAINT "slot_windows_close_reason_check";--> statement-breakpoint
ALTER TABLE "slots" DROP CONSTRAINT "slots_close_reason_check";--> statement-breakpoint
ALTER TABLE "reservations" ADD COLUMN "same_time_reopened_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "menus" ADD COLUMN "designer_name" text;--> statement-breakpoint
ALTER TABLE "slot_window_menus" ADD COLUMN "designer_name" text;--> statement-breakpoint
ALTER TABLE "slots" ADD COLUMN "designer_name" text;--> statement-breakpoint
ALTER TABLE "menus" ADD CONSTRAINT "menus_designer_name_check" CHECK ("menus"."designer_name" is null or ("menus"."designer_name" = btrim("menus"."designer_name") and "menus"."designer_name" <> ''));--> statement-breakpoint
ALTER TABLE "slot_window_menus" ADD CONSTRAINT "slot_window_menus_designer_name_check" CHECK ("slot_window_menus"."designer_name" is null or ("slot_window_menus"."designer_name" = btrim("slot_window_menus"."designer_name") and "slot_window_menus"."designer_name" <> ''));--> statement-breakpoint
ALTER TABLE "slot_windows" ADD CONSTRAINT "slot_windows_close_reason_check" CHECK ("slot_windows"."close_reason" is null or "slot_windows"."close_reason" in ('other_channel', 'mistake', 'other', 'hold_released', 'admin', 'account_withdrawal', 'same_time_booked'));--> statement-breakpoint
ALTER TABLE "slots" ADD CONSTRAINT "slots_designer_name_check" CHECK ("slots"."designer_name" is null or ("slots"."designer_name" = btrim("slots"."designer_name") and "slots"."designer_name" <> ''));--> statement-breakpoint
ALTER TABLE "slots" ADD CONSTRAINT "slots_close_reason_check" CHECK ("slots"."close_reason" is null or "slots"."close_reason" in ('other_channel', 'mistake', 'other', 'hold_released', 'admin', 'account_withdrawal', 'same_time_booked'));