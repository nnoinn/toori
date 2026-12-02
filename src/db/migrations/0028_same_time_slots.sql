-- S-110 2번 PR(같은 시간 매물 연동, #615 11/29·11/30 nnoinn 승인). 같은 샵에서 시간이 겹치는 매물을 여러 개 올릴 수 있게 하고, 예약할 때 연동한다.
-- "같은 묶음"(한 사람의 시간): 같은 샵이고 시간이 겹치고, 디자이너 이름이 같거나 둘 중 하나라도 비어 있다(빈 이름은 모두와 묶인다).
-- 1) 빼는 것: 매물끼리 겹침 막기(slots_no_overlap, 0002), 매물과 시간대 사이 겹침 막기(트리거 slots_no_window_overlap·slot_windows_no_slot_overlap, 0011),
--    시간대끼리 겹침 막기 EXCLUDE(slot_windows_no_overlap, 0011. 같은 이름의 트리거로 바꾼다)
-- 2) 더하는 것: 같은 서비스·같은 시작 시각의 한 시술 매물은 하나만(slots_same_menu_start_unique),
--    같은 묶음의 예약은 하나만(slots_same_time_reserved), 같은 디자이너가 든 시간대끼리 겹침 막기(slot_windows_no_overlap)
-- 지금 있는 데이터는 예전 제약이 겹침을 모두 막아서 새 규칙을 어기지 않는다.
CREATE UNIQUE INDEX "slots_same_menu_start_unique" ON "slots" USING btree ("menu_id","start_at") WHERE "slots"."window_id" is null and "slots"."status" in ('scheduled', 'published', 'reserved');--> statement-breakpoint
-- 아래는 직접 쓴 부분. Drizzle로 표현할 수 없는 트리거다.
ALTER TABLE "slots" DROP CONSTRAINT "slots_no_overlap";--> statement-breakpoint
DROP TRIGGER "slots_no_window_overlap" ON "slots";--> statement-breakpoint
DROP FUNCTION "slots_block_window_overlap"();--> statement-breakpoint
DROP TRIGGER "slot_windows_no_slot_overlap" ON "slot_windows";--> statement-breakpoint
DROP FUNCTION "slot_windows_block_slot_overlap"();--> statement-breakpoint
ALTER TABLE "slot_windows" DROP CONSTRAINT "slot_windows_no_overlap";--> statement-breakpoint
-- 3) 같은 묶음의 예약은 하나만(마지막 안전장치, #615 3번·7번). 아래 매물이 같은 묶음의 다른 예약된 매물과 겹치면 막는다.
--    - 예약됨이 되는 매물(한 시술 매물·시간대 안 매물 모두)
--    - 판매 전(게시예정·게시중)으로 저장하는 한 시술 매물: 이미 예약이 있는 시간에 새로 올리거나 다시 열지 못한다(원장님 화면 "이미 예약이 있는 시간")
--    시간대 안에서 손님이 홀딩해 만든 칸(판매 전)은 시간대 계산이 그 시간을 이미 빼서 보지 않는다.
--    같은 샵 줄을 먼저 잠가서, 두 매물이 동시에 예약되거나 저장돼도 서로를 보고 놓치지 않는다(앱의 홀딩·결제 확정도 같은 줄을 잠근다).
--    끝이 시작보다 이르거나 같은 잘못된 값은 보지 않고 시간 순서 check 제약이 막게 둔다
CREATE FUNCTION "slots_block_same_time_reserved"() RETURNS trigger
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
      AND (s."designer_name" IS NULL OR NEW."designer_name" IS NULL OR s."designer_name" = NEW."designer_name")
  ) THEN
    RAISE EXCEPTION '같은 시간에 이미 예약된 매물이 있어요'
      USING ERRCODE = 'exclusion_violation', CONSTRAINT = 'slots_same_time_reserved';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "slots_same_time_reserved"
  BEFORE INSERT OR UPDATE OF "shop_id", "start_at", "end_at", "status", "designer_name", "window_id" ON "slots"
  FOR EACH ROW
  WHEN (
    NEW."end_at" > NEW."start_at"
    AND (NEW."status" = 'reserved' OR (NEW."window_id" IS NULL AND NEW."status" IN ('scheduled', 'published')))
  )
  EXECUTE FUNCTION "slots_block_same_time_reserved"();--> statement-breakpoint
-- 4) 같은 디자이너가 든 시간대끼리 겹침 막기(#615 2번 (가)). 디자이너 이름은 시간대가 아니라 시간대의 서비스 줄(slot_window_menus)에 있다.
--    두 시간대가 같은 샵의 게시예정·게시중이고 시간이 겹칠 때, 한쪽 서비스와 다른 쪽 서비스 중 디자이너 이름이 같거나 한쪽이라도 비어 있는 짝이
--    하나라도 있으면 막는다. 그래서 이름이 빈 서비스가 든 시간대는 같은 샵의 다른 시간대와 겹칠 수 없다(1인 샵은 지금과 같다).
--    시간대와 서비스 줄은 한 트랜잭션에서 차례로 들어가서, 서비스 줄이 들어간 뒤(문장이 끝난 뒤)와 시간대의 시간·상태를 바꿀 때 본다.
--    오류 이름은 예전 EXCLUDE와 같은 slot_windows_no_overlap이라 원장님 화면 연결(WINDOW_OVERLAP)이 그대로다.
CREATE FUNCTION "slot_windows_designer_overlap"("target_id" uuid) RETURNS boolean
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
      AND (wm."designer_name" IS NULL OR om."designer_name" IS NULL OR wm."designer_name" = om."designer_name")
  );
$$;--> statement-breakpoint
CREATE FUNCTION "slot_window_menus_block_overlap"() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
BEGIN
  PERFORM 1 FROM "shops" s JOIN "slot_windows" w ON w."shop_id" = s."id"
    WHERE w."id" = NEW."window_id" FOR NO KEY UPDATE OF s;
  IF "slot_windows_designer_overlap"(NEW."window_id") THEN
    RAISE EXCEPTION '같은 디자이너의 시간대가 같은 시간에 있어요'
      USING ERRCODE = 'exclusion_violation', CONSTRAINT = 'slot_windows_no_overlap';
  END IF;
  RETURN NULL;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "slot_window_menus_no_overlap"
  AFTER INSERT OR UPDATE OF "designer_name", "window_id" ON "slot_window_menus"
  FOR EACH ROW
  EXECUTE FUNCTION "slot_window_menus_block_overlap"();--> statement-breakpoint
CREATE FUNCTION "slot_windows_block_overlap"() RETURNS trigger
  LANGUAGE plpgsql
  AS $$
BEGIN
  PERFORM 1 FROM "shops" WHERE "id" = NEW."shop_id" FOR NO KEY UPDATE;
  IF "slot_windows_designer_overlap"(NEW."id") THEN
    RAISE EXCEPTION '같은 디자이너의 시간대가 같은 시간에 있어요'
      USING ERRCODE = 'exclusion_violation', CONSTRAINT = 'slot_windows_no_overlap';
  END IF;
  RETURN NULL;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "slot_windows_no_overlap"
  AFTER UPDATE OF "shop_id", "start_at", "end_at", "status" ON "slot_windows"
  FOR EACH ROW
  WHEN (NEW."status" IN ('scheduled', 'published'))
  EXECUTE FUNCTION "slot_windows_block_overlap"();
