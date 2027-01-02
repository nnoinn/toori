-- 샵의 수수료 등급 기록과 예약에 남기는 등급·수수료율(X-210, #1202 12/31 nnoinn 승인).
-- shop_fee_grades: 샵에 파트너·우수를 준 기록. 살아 있는 기록이 없는 샵이 일반이다. reservations의 두 칸은 결제가 확정될 때 채운다.
-- 이 마이그레이션만으로는 수수료가 바뀌지 않는다(적용은 #1203). 새 표와 비울 수 있는 칸만 더해서 점검 없이 적용한다
CREATE TABLE "shop_fee_grades" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_id" uuid NOT NULL,
	"grade" text NOT NULL,
	"starts_at" timestamp with time zone NOT NULL,
	"ends_at" timestamp with time zone,
	"reason" text,
	"granted_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp with time zone,
	"revoked_by" uuid,
	"revoke_reason" text,
	CONSTRAINT "shop_fee_grades_grade_check" CHECK ("shop_fee_grades"."grade" in ('partner', 'excellent')),
	CONSTRAINT "shop_fee_grades_ends_at_check" CHECK ("shop_fee_grades"."ends_at" is null or "shop_fee_grades"."ends_at" > "shop_fee_grades"."starts_at"),
	CONSTRAINT "shop_fee_grades_partner_check" CHECK ("shop_fee_grades"."grade" <> 'partner' or "shop_fee_grades"."ends_at" is null),
	CONSTRAINT "shop_fee_grades_excellent_check" CHECK ("shop_fee_grades"."grade" <> 'excellent' or ("shop_fee_grades"."ends_at" is not null and "shop_fee_grades"."granted_by" is not null)),
	CONSTRAINT "shop_fee_grades_granted_check" CHECK (("shop_fee_grades"."reason" is null) = ("shop_fee_grades"."granted_by" is null)),
	CONSTRAINT "shop_fee_grades_revoked_check" CHECK (("shop_fee_grades"."revoked_at" is null) = ("shop_fee_grades"."revoke_reason" is null) and ("shop_fee_grades"."revoked_by" is null or "shop_fee_grades"."revoked_at" is not null))
);
--> statement-breakpoint
ALTER TABLE "shop_fee_grades" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "reservations" ADD COLUMN "fee_grade" text;--> statement-breakpoint
ALTER TABLE "reservations" ADD COLUMN "platform_fee_rate" integer;--> statement-breakpoint
ALTER TABLE "shop_fee_grades" ADD CONSTRAINT "shop_fee_grades_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."shops"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shop_fee_grades" ADD CONSTRAINT "shop_fee_grades_granted_by_profiles_id_fk" FOREIGN KEY ("granted_by") REFERENCES "public"."profiles"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shop_fee_grades" ADD CONSTRAINT "shop_fee_grades_revoked_by_profiles_id_fk" FOREIGN KEY ("revoked_by") REFERENCES "public"."profiles"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reservations" ADD CONSTRAINT "reservations_fee_grade_check" CHECK ("reservations"."fee_grade" is null or "reservations"."fee_grade" in ('partner', 'standard', 'excellent'));--> statement-breakpoint
ALTER TABLE "reservations" ADD CONSTRAINT "reservations_platform_fee_rate_check" CHECK ("reservations"."platform_fee_rate" is null or "reservations"."platform_fee_rate" between 0 and 100);--> statement-breakpoint
ALTER TABLE "reservations" ADD CONSTRAINT "reservations_fee_check" CHECK (("reservations"."fee_grade" is null) = ("reservations"."platform_fee_rate" is null));--> statement-breakpoint
-- 한 샵에 같은 때 살아 있는(거두지 않은) 등급은 하나다. 끝나는 때와 다음 시작이 같으면 겹치지 않는다(끝은 범위에 들지 않는다).
-- shop_id(uuid)의 = 비교는 btree_gist(0000에서 켬)가 맡는다
ALTER TABLE "shop_fee_grades" ADD CONSTRAINT "shop_fee_grades_no_overlap"
  EXCLUDE USING gist ("shop_id" WITH =, tstzrange("starts_at", "ends_at") WITH &&)
  WHERE ("revoked_at" IS NULL);--> statement-breakpoint
-- 정산 문의 때 보여 줄 기록이라 지우거나 고칠 수 없다. 비어 있던 거둔 칸을 한 번 채우는 것만 된다. 샵을 지울 때 같이 지워지는 것만 통과한다(0037과 같다)
CREATE FUNCTION "shop_fee_grades_guard"() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
DECLARE
  revoke_columns CONSTANT text[] := ARRAY['revoked_at', 'revoked_by', 'revoke_reason'];
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF pg_trigger_depth() > 1 THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION '수수료 등급 기록은 지울 수 없어요. 거두기만 해요(X-210)';
  END IF;
  IF OLD."revoked_at" IS NOT NULL THEN
    RAISE EXCEPTION '거둔 수수료 등급 기록은 고칠 수 없어요(X-210)';
  END IF;
  IF NEW."revoked_at" IS NULL OR (to_jsonb(NEW) - revoke_columns) <> (to_jsonb(OLD) - revoke_columns) THEN
    RAISE EXCEPTION '수수료 등급 기록은 거두기만 할 수 있어요(X-210)';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "shop_fee_grades_guard" BEFORE UPDATE OR DELETE ON "shop_fee_grades" FOR EACH ROW EXECUTE FUNCTION "shop_fee_grades_guard"();
