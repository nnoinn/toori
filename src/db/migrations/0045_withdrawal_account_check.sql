-- 서브관리자·샵 없는 계정도 탈퇴 기록을 남길 수 있게 규칙 하나를 푼다(S-415, #935 12/22 nnoinn 승인).
-- 원장님 쪽 탈퇴에서 shop_status_before(되살릴 때 돌려놓을 샵 상태)가 꼭 있어야 한다는 것만 뺀다. 돌려놓을 샵이 없는 계정은 비운다.
-- 샵 주인은 서버(withdrawOwner)가 지금처럼 꼭 채운다. 고객 규칙과 나머지 칸 규칙은 그대로다.
-- 규칙이 느슨해지기만 해서 이미 있는 줄은 모두 맞고, 예전 코드도 그대로 돈다(점검 없이 적용)
ALTER TABLE "account_withdrawals" DROP CONSTRAINT "account_withdrawals_account_check";--> statement-breakpoint
ALTER TABLE "account_withdrawals" ADD CONSTRAINT "account_withdrawals_account_check" CHECK (("account_withdrawals"."account_type" = 'customer' and "account_withdrawals"."customer_id" is not null and "account_withdrawals"."owner_id" is null and "account_withdrawals"."shop_status_before" is null) or ("account_withdrawals"."account_type" = 'owner' and "account_withdrawals"."owner_id" is not null and "account_withdrawals"."customer_id" is null and "account_withdrawals"."shop_status_before" is not null) or ("account_withdrawals"."account_type" = 'owner' and "account_withdrawals"."owner_id" is null and "account_withdrawals"."customer_id" is null));
