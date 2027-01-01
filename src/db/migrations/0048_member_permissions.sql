-- 원장님이 매니저·디자이너 계정마다 켜고 끄는 권한 네 가지(S-415 '권한 고르기', #1197 12/29 nnoinn 승인).
-- 비어 있으면 역할의 기본값이라(정책 파일) 지금 계정은 아무것도 바뀌지 않는다. 원장님 줄은 늘 비우고,
-- 매니저는 샵 전체 예약을 늘 봐서 그 칸을 비운다. shop_members_guard(0037)는 정해 둔 칸만 막아서 새 칸은 고칠 수 있고,
-- 끝난 연결은 지금처럼 고칠 수 없다. 비울 수 있는 칸만 더해서 예전 코드도 그대로 돈다(점검 없이 적용)
ALTER TABLE "shop_members" ADD COLUMN "can_view_settlements" boolean;--> statement-breakpoint
ALTER TABLE "shop_members" ADD COLUMN "can_cancel_reservations" boolean;--> statement-breakpoint
ALTER TABLE "shop_members" ADD COLUMN "can_view_all_reservations" boolean;--> statement-breakpoint
ALTER TABLE "shop_members" ADD COLUMN "can_edit_menus" boolean;--> statement-breakpoint
ALTER TABLE "shop_members" ADD CONSTRAINT "shop_members_owner_permissions_check" CHECK ("shop_members"."role" <> 'owner' or num_nonnulls("shop_members"."can_view_settlements", "shop_members"."can_cancel_reservations", "shop_members"."can_view_all_reservations", "shop_members"."can_edit_menus") = 0);--> statement-breakpoint
ALTER TABLE "shop_members" ADD CONSTRAINT "shop_members_manager_permissions_check" CHECK (not "shop_members"."is_manager" or "shop_members"."can_view_all_reservations" is null);