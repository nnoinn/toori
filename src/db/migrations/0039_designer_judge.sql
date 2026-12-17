-- 디자이너 목록 ②(S-414, 연결 33, #793 12/8 nnoinn 승인). 같은 시간 매물 묶음(S-110)을 이름 대신 디자이너(designer_id)로 판단한다.
-- 규칙은 그대로다: 같은 샵에서 시간이 겹치고, 디자이너가 같거나 둘 중 하나라도 비어 있으면('정하지 않음') 같은 묶음이다.
-- 1) 바꾸기 직전에 옮기기를 한 번 더 한다(① 0035 뒤 이름만 저장된 줄). 그리고 한 샵에서 이름이 같은 줄은 모두 같은 디자이너를 가리키게 맞춘다.
--    그래서 바꾸기 전(이름이 같다)과 바꾼 뒤(디자이너가 같다)의 묶음이 똑같다(DESIGNER-05)
-- 2) 예약 안전장치(slots_same_time_reserved)와 시간대 겹침 막기(slot_windows_no_overlap)의 비교를 designer_id로 바꾼다. 오류 이름은 그대로다
-- 3) 마감 사유에 '디자이너 숨김'(designer_hidden)을 더한다. 디자이너를 숨기는 함수(다음 PR)가 쓴다
-- 옮기는 동안 새 줄이 끼어들지 않게 네 표를 처음부터 끝까지 잠근다(아래 트리거·check 바꾸기가 어차피 이 잠금을 쓴다.
-- 도중에 잠금을 올리면 저장 중인 요청과 서로 기다릴 수 있어서 처음에 잡는다). 표가 작아 1초 안에 끝나므로 점검 없이 적용한다
LOCK TABLE "menus", "slot_window_menus", "slot_window_blocks", "slots" IN ACCESS EXCLUSIVE MODE;--> statement-breakpoint
SELECT "designers_backfill_from_names"();--> statement-breakpoint
-- 이름마다 이을 디자이너(보이는 디자이너 먼저, 그다음 먼저 만든 디자이너. 옮기기 함수와 같은 순서)와 다른 줄만 고친다.
-- 이름만 바뀌고 디자이너가 예전 것인 줄(① 뒤 이름만 저장하던 동안 메뉴 이름을 바꾼 경우)도 여기서 맞는다
UPDATE "menus" m SET "designer_id" = p."id"
FROM (
  SELECT DISTINCT ON (d."shop_id", d."name") d."shop_id", d."name", d."id"
  FROM "designers" d
  ORDER BY d."shop_id", d."name", (d."hidden_at" IS NULL) DESC, d."created_at", d."id"
) p
WHERE p."shop_id" = m."shop_id" AND p."name" = m."designer_name" AND m."designer_id" IS DISTINCT FROM p."id";--> statement-breakpoint
UPDATE "slots" s SET "designer_id" = p."id"
FROM (
  SELECT DISTINCT ON (d."shop_id", d."name") d."shop_id", d."name", d."id"
  FROM "designers" d
  ORDER BY d."shop_id", d."name", (d."hidden_at" IS NULL) DESC, d."created_at", d."id"
) p
WHERE p."shop_id" = s."shop_id" AND p."name" = s."designer_name" AND s."designer_id" IS DISTINCT FROM p."id";--> statement-breakpoint
UPDATE "slot_window_menus" wm SET "designer_id" = p."id"
FROM "slot_windows" w, (
  SELECT DISTINCT ON (d."shop_id", d."name") d."shop_id", d."name", d."id"
  FROM "designers" d
  ORDER BY d."shop_id", d."name", (d."hidden_at" IS NULL) DESC, d."created_at", d."id"
) p
WHERE w."id" = wm."window_id" AND p."shop_id" = w."shop_id" AND p."name" = wm."designer_name"
  AND wm."designer_id" IS DISTINCT FROM p."id";--> statement-breakpoint
UPDATE "slot_window_blocks" b SET "designer_id" = p."id"
FROM "slot_windows" w, (
  SELECT DISTINCT ON (d."shop_id", d."name") d."shop_id", d."name", d."id"
  FROM "designers" d
  ORDER BY d."shop_id", d."name", (d."hidden_at" IS NULL) DESC, d."created_at", d."id"
) p
WHERE w."id" = b."window_id" AND p."shop_id" = w."shop_id" AND p."name" = b."designer_name"
  AND b."designer_id" IS DISTINCT FROM p."id";--> statement-breakpoint
-- 이름이 빈 줄은 '정하지 않음'이다
UPDATE "menus" SET "designer_id" = NULL WHERE "designer_name" IS NULL AND "designer_id" IS NOT NULL;--> statement-breakpoint
UPDATE "slots" SET "designer_id" = NULL WHERE "designer_name" IS NULL AND "designer_id" IS NOT NULL;--> statement-breakpoint
UPDATE "slot_window_menus" SET "designer_id" = NULL WHERE "designer_name" IS NULL AND "designer_id" IS NOT NULL;--> statement-breakpoint
UPDATE "slot_window_blocks" SET "designer_id" = NULL WHERE "designer_name" IS NULL AND "designer_id" IS NOT NULL;--> statement-breakpoint
-- 이제 앱이 늘 이름과 디자이너를 같이 저장해서 옮기기 함수는 다시 쓰지 않는다. 디자이너 이름을 바꾼 뒤 부르면 지난 매물의 예전 이름으로 새 디자이너를 만들게 되므로 지운다
DROP FUNCTION "designers_backfill_from_names"();--> statement-breakpoint
-- 같은 묶음의 예약은 하나만(0028의 3)): 비교만 designer_id로 바꾼다
CREATE OR REPLACE FUNCTION "slots_block_same_time_reserved"() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
BEGIN
  PERFORM 1 FROM "shops" WHERE "id" = NEW."shop_id" FOR NO KEY UPDATE;
  IF EXISTS (
    SELECT 1 FROM "slots" s
    WHERE s."shop_id" = NEW."shop_id"
      AND s."id" <> NEW."id"
      AND s."status" = 'reserved'
      AND tstzrange(s."start_at", s."end_at") && tstzrange(NEW."start_at", NEW."end_at")
      AND (s."designer_id" IS NULL OR NEW."designer_id" IS NULL OR s."designer_id" = NEW."designer_id")
  ) THEN
    RAISE EXCEPTION '같은 시간에 이미 예약된 매물이 있어요'
      USING ERRCODE = 'exclusion_violation', CONSTRAINT = 'slots_same_time_reserved';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
DROP TRIGGER "slots_same_time_reserved" ON "slots";--> statement-breakpoint
CREATE TRIGGER "slots_same_time_reserved"
  BEFORE INSERT OR UPDATE OF "shop_id", "start_at", "end_at", "status", "designer_id", "window_id" ON "slots"
  FOR EACH ROW
  WHEN (
    NEW."end_at" > NEW."start_at"
    AND (NEW."status" = 'reserved' OR (NEW."window_id" IS NULL AND NEW."status" IN ('scheduled', 'published')))
  )
  EXECUTE FUNCTION "slots_block_same_time_reserved"();--> statement-breakpoint
-- 같은 디자이너가 든 시간대끼리 겹침 막기(0028의 4)): 비교만 designer_id로 바꾼다
CREATE OR REPLACE FUNCTION "slot_windows_designer_overlap"("target_id" uuid) RETURNS boolean
  LANGUAGE sql
  STABLE
  AS $$
  SELECT EXISTS (
    SELECT 1
    FROM "slot_windows" w
    JOIN "slot_windows" o
      ON o."shop_id" = w."shop_id"
      AND o."id" <> w."id"
      AND o."status" IN ('scheduled', 'published')
      AND tstzrange(o."start_at", o."end_at") && tstzrange(w."start_at", w."end_at")
    JOIN "slot_window_menus" wm ON wm."window_id" = w."id"
    JOIN "slot_window_menus" om ON om."window_id" = o."id"
    WHERE w."id" = "target_id"
      AND w."status" IN ('scheduled', 'published')
      AND w."end_at" > w."start_at"
      AND (wm."designer_id" IS NULL OR om."designer_id" IS NULL OR wm."designer_id" = om."designer_id")
  );
$$;--> statement-breakpoint
DROP TRIGGER "slot_window_menus_no_overlap" ON "slot_window_menus";--> statement-breakpoint
CREATE TRIGGER "slot_window_menus_no_overlap"
  AFTER INSERT OR UPDATE OF "designer_id", "window_id" ON "slot_window_menus"
  FOR EACH ROW
  EXECUTE FUNCTION "slot_window_menus_block_overlap"();--> statement-breakpoint
ALTER TABLE "slot_windows" DROP CONSTRAINT "slot_windows_close_reason_check";--> statement-breakpoint
ALTER TABLE "slots" DROP CONSTRAINT "slots_close_reason_check";--> statement-breakpoint
ALTER TABLE "slot_windows" ADD CONSTRAINT "slot_windows_close_reason_check" CHECK ("slot_windows"."close_reason" is null or "slot_windows"."close_reason" in ('other_channel', 'mistake', 'other', 'hold_released', 'admin', 'account_withdrawal', 'same_time_booked', 'designer_hidden'));--> statement-breakpoint
ALTER TABLE "slots" ADD CONSTRAINT "slots_close_reason_check" CHECK ("slots"."close_reason" is null or "slots"."close_reason" in ('other_channel', 'mistake', 'other', 'hold_released', 'admin', 'account_withdrawal', 'same_time_booked', 'designer_hidden'));
