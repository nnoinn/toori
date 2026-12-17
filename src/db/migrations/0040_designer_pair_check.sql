-- 디자이너 이름(designer_name)과 디자이너(designer_id)는 둘 다 있거나 둘 다 비어 있다(S-414, 연결 33, #793).
-- 같은 시간 묶음을 designer_id로 보므로(0039), 이름만 저장되면 화면에는 디자이너가 있는데 같은 시간의 모든 매물과 묶인다.
-- 0039가 네 표의 모든 줄을 이 규칙에 맞춘 뒤라 지금 데이터는 걸리지 않는다. 표가 작아서 점검 없이 적용한다
ALTER TABLE "menus" ADD CONSTRAINT "menus_designer_pair_check" CHECK (("menus"."designer_name" is null) = ("menus"."designer_id" is null));--> statement-breakpoint
ALTER TABLE "slot_window_blocks" ADD CONSTRAINT "slot_window_blocks_designer_pair_check" CHECK (("slot_window_blocks"."designer_name" is null) = ("slot_window_blocks"."designer_id" is null));--> statement-breakpoint
ALTER TABLE "slot_window_menus" ADD CONSTRAINT "slot_window_menus_designer_pair_check" CHECK (("slot_window_menus"."designer_name" is null) = ("slot_window_menus"."designer_id" is null));--> statement-breakpoint
ALTER TABLE "slots" ADD CONSTRAINT "slots_designer_pair_check" CHECK (("slots"."designer_name" is null) = ("slots"."designer_id" is null));
