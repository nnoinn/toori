-- 디자이너 목록 ①(S-414, #793 12/8 nnoinn 승인, 고를 것 넷 모두 (가), 마이그레이션은 세 번으로 나눔).
-- designers: 샵의 디자이너(이름·직급·소개·사진·순서·숨김). 지우지 않고 숨긴다. 숨기지 않은 디자이너끼리 이름이 겹치지 않는다.
-- menus·slots·slot_window_menus·slot_window_blocks.designer_id: 비어 있으면 '정하지 않음'. 메뉴·매물은 같은 샵 디자이너만 가리킨다(복합 외래 키).
-- 같은 시간 매물 묶음(0028 트리거)과 부분 마감은 아직 이름(designer_name)으로 판단한다. ②(연결 33 함수 PR)에서 designer_id로 바꾸고
-- 메뉴의 이름 칸을 지운다. ① 뒤 ② 전까지 앱은 이름만 저장하므로, ②는 바꾸기 직전에 아래 옮기기 함수를 한 번 더 부른다.
CREATE TABLE "designers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_id" uuid NOT NULL,
	"name" text NOT NULL,
	"title" text,
	"intro" text,
	"photo_path" text,
	"sort_order" integer NOT NULL,
	"hidden_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "designers_shop_id_id_unique" UNIQUE("shop_id","id"),
	CONSTRAINT "designers_name_check" CHECK (("designers"."name" = btrim("designers"."name") and char_length("designers"."name") between 1 and 20)),
	CONSTRAINT "designers_title_check" CHECK ("designers"."title" is null or ("designers"."title" = btrim("designers"."title") and char_length("designers"."title") between 1 and 10)),
	CONSTRAINT "designers_intro_check" CHECK ("designers"."intro" is null or ("designers"."intro" = btrim("designers"."intro") and char_length("designers"."intro") between 1 and 200))
);
--> statement-breakpoint
ALTER TABLE "designers" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "menus" ADD COLUMN "designer_id" uuid;--> statement-breakpoint
ALTER TABLE "slot_window_blocks" ADD COLUMN "designer_id" uuid;--> statement-breakpoint
ALTER TABLE "slot_window_menus" ADD COLUMN "designer_id" uuid;--> statement-breakpoint
ALTER TABLE "slots" ADD COLUMN "designer_id" uuid;--> statement-breakpoint
ALTER TABLE "designers" ADD CONSTRAINT "designers_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."shops"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "designers_shop_id_name_visible_unique" ON "designers" USING btree ("shop_id","name") WHERE "designers"."hidden_at" is null;--> statement-breakpoint
ALTER TABLE "menus" ADD CONSTRAINT "menus_shop_designer_fk" FOREIGN KEY ("shop_id","designer_id") REFERENCES "public"."designers"("shop_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "slot_window_blocks" ADD CONSTRAINT "slot_window_blocks_designer_id_designers_id_fk" FOREIGN KEY ("designer_id") REFERENCES "public"."designers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "slot_window_menus" ADD CONSTRAINT "slot_window_menus_designer_id_designers_id_fk" FOREIGN KEY ("designer_id") REFERENCES "public"."designers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "slots" ADD CONSTRAINT "slots_shop_designer_fk" FOREIGN KEY ("shop_id","designer_id") REFERENCES "public"."designers"("shop_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
-- 지금 데이터 옮기기(S-414, DESIGNER-05, 12/10 기본값): 샵마다 메뉴·매물·시간대 서비스·부분 마감의 같은 디자이너 이름을 디자이너 한 명으로 만들고 잇는다.
-- - 이름 칸은 check로 앞뒤 공백이 없어서 같은 글자면 같은 사람이다(지금 묶음과 같은 기준). 빈 이름(null)은 '정하지 않음'으로 둔다
-- - 숨기지 않은 메뉴에 있는 이름은 보이는 디자이너, 나머지(숨긴 메뉴·지난 매물에만 남은 이름)는 숨긴 디자이너가 된다
-- - 순서: 보이는 디자이너는 메뉴 순서(그 이름이 든 가장 앞 메뉴)대로, 숨긴 디자이너는 그 뒤에 이름 순. 이미 디자이너가 있는 샵은 그 뒤에 붙는다
-- - 다시 불러도 된다: 같은 이름의 디자이너가 있으면 새로 만들지 않고(보이는 디자이너 먼저) 그 디자이너를 쓰고, designer_id가 빈 줄만 채운다
-- - 탈퇴·반려된 샵도 똑같이 옮긴다(지난 매물·예약이 이어지게)
CREATE FUNCTION "designers_backfill_from_names"() RETURNS void
  LANGUAGE plpgsql
  AS $$
BEGIN
  WITH "named" AS (
    SELECT m."shop_id", m."designer_name" AS "name", (m."hidden_at" IS NULL) AS "on_menu",
      CASE WHEN m."hidden_at" IS NULL THEN m."sort_order" END AS "menu_order"
    FROM "menus" m
    WHERE m."designer_name" IS NOT NULL
    UNION ALL
    SELECT s."shop_id", s."designer_name", false, NULL
    FROM "slots" s
    WHERE s."designer_name" IS NOT NULL
    UNION ALL
    SELECT w."shop_id", wm."designer_name", false, NULL
    FROM "slot_window_menus" wm
    JOIN "slot_windows" w ON w."id" = wm."window_id"
    WHERE wm."designer_name" IS NOT NULL
    UNION ALL
    SELECT w."shop_id", b."designer_name", false, NULL
    FROM "slot_window_blocks" b
    JOIN "slot_windows" w ON w."id" = b."window_id"
    WHERE b."designer_name" IS NOT NULL
  ), "missing" AS (
    SELECT n."shop_id", n."name", bool_or(n."on_menu") AS "visible", min(n."menu_order") AS "menu_order"
    FROM "named" n
    WHERE NOT EXISTS (
      SELECT 1 FROM "designers" d WHERE d."shop_id" = n."shop_id" AND d."name" = n."name"
    )
    GROUP BY n."shop_id", n."name"
  )
  INSERT INTO "designers" ("shop_id", "name", "sort_order", "hidden_at")
  SELECT x."shop_id", x."name",
    coalesce((SELECT max(d."sort_order") + 1 FROM "designers" d WHERE d."shop_id" = x."shop_id"), 0)
      + row_number() OVER (
        PARTITION BY x."shop_id"
        ORDER BY x."visible" DESC, x."menu_order" NULLS LAST, x."name" COLLATE "C"
      ) - 1,
    CASE WHEN x."visible" THEN NULL ELSE now() END
  FROM "missing" x;

  -- 이름마다 이을 디자이너: 보이는 디자이너 먼저, 그다음 먼저 만든 디자이너
  CREATE TEMP TABLE "designers_backfill_pick" ON COMMIT DROP AS
  SELECT DISTINCT ON (d."shop_id", d."name") d."shop_id", d."name", d."id"
  FROM "designers" d
  ORDER BY d."shop_id", d."name", (d."hidden_at" IS NULL) DESC, d."created_at", d."id";

  UPDATE "menus" m SET "designer_id" = p."id"
  FROM "designers_backfill_pick" p
  WHERE m."designer_id" IS NULL AND p."shop_id" = m."shop_id" AND p."name" = m."designer_name";

  UPDATE "slots" s SET "designer_id" = p."id"
  FROM "designers_backfill_pick" p
  WHERE s."designer_id" IS NULL AND p."shop_id" = s."shop_id" AND p."name" = s."designer_name";

  UPDATE "slot_window_menus" wm SET "designer_id" = p."id"
  FROM "slot_windows" w, "designers_backfill_pick" p
  WHERE wm."designer_id" IS NULL AND w."id" = wm."window_id"
    AND p."shop_id" = w."shop_id" AND p."name" = wm."designer_name";

  UPDATE "slot_window_blocks" b SET "designer_id" = p."id"
  FROM "slot_windows" w, "designers_backfill_pick" p
  WHERE b."designer_id" IS NULL AND w."id" = b."window_id"
    AND p."shop_id" = w."shop_id" AND p."name" = b."designer_name";

  DROP TABLE "designers_backfill_pick";
END;
$$;--> statement-breakpoint
-- 데이터를 바꾸는 함수라 Supabase API(PostgREST)로 부르지 못하게 한다. 마이그레이션과 테스트만 부른다
REVOKE EXECUTE ON FUNCTION "designers_backfill_from_names"() FROM PUBLIC;--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE EXECUTE ON FUNCTION "designers_backfill_from_names"() FROM "anon";
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE EXECUTE ON FUNCTION "designers_backfill_from_names"() FROM "authenticated";
  END IF;
END;
$$;--> statement-breakpoint
SELECT "designers_backfill_from_names"();
