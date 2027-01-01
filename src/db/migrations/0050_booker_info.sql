-- 예약마다 예약자 이름과 연락처를 남긴다(#1248 12/31 nnoinn 승인). 손님이 결제를 시작할 때 적은 값이라 주문(orders)에 둔다.
-- 비어 있으면 이 칸을 채우기 전에 만든 주문이고 화면은 계정의 값을 보여 준다. 비울 수 있는 칸만 더해서 점검 없이 적용한다
ALTER TABLE "orders" ADD COLUMN "booker_name" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "booker_phone" text;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_booker_name_check" CHECK ("orders"."booker_name" is null or btrim("orders"."booker_name") <> '');--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_booker_check" CHECK ("orders"."booker_phone" is null or "orders"."booker_name" is not null);