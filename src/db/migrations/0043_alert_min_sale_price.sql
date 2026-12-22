-- 조건 알림 최저가(C-604, #932 12/22 nnoinn 승인).
-- alert_conditions.min_sale_price: 최소 판매가(원). 비우면 상관없음이고, 0보다 크고 최대 판매가보다 크지 않다.
-- 이미 있는 조건은 비워 둔다. 비울 수 있는 칸만 더해서 점검 없이 적용한다.
ALTER TABLE "alert_conditions" ADD COLUMN "min_sale_price" integer;--> statement-breakpoint
ALTER TABLE "alert_conditions" ADD CONSTRAINT "alert_conditions_min_sale_price_check" CHECK ("alert_conditions"."min_sale_price" is null or "alert_conditions"."min_sale_price" > 0);--> statement-breakpoint
ALTER TABLE "alert_conditions" ADD CONSTRAINT "alert_conditions_sale_price_range_check" CHECK ("alert_conditions"."min_sale_price" is null or "alert_conditions"."max_sale_price" is null or "alert_conditions"."min_sale_price" <= "alert_conditions"."max_sale_price");