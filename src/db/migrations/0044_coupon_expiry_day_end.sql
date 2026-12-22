-- 이미 준 쿠폰의 기한을 그날(한국 날짜) 끝인 23:59:59로 늘린다(12/19 회의, #931).
-- 새로 주는 쿠폰은 couponExpiresAt(src/server/policy/owner-fault.ts)이 이미 이렇게 정한다. 예전 쿠폰은 받은 시각에 끝났다.
-- 날짜는 그대로 두고 시각만 늘린다. 이미 그날 끝이거나 더 늦은 쿠폰은 바꾸지 않아서 기한이 줄어드는 쿠폰은 없고, 다시 돌려도 같다.
-- 쓴 쿠폰도 늘린다: 원장님 사정으로 취소되면 원래 기한 그대로 돌려주기 때문이다(#419).
-- 표 구조는 바꾸지 않는다(점검 없이 적용)
UPDATE "coupons"
SET "expires_at" = (("expires_at" AT TIME ZONE 'Asia/Seoul')::date + time '23:59:59') AT TIME ZONE 'Asia/Seoul'
WHERE "expires_at" < (("expires_at" AT TIME ZONE 'Asia/Seoul')::date + time '23:59:59') AT TIME ZONE 'Asia/Seoul';
