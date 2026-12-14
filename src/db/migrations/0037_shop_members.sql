-- 샵 연결·초대 링크·샵 작업 기록 ③(S-415 디자이너 계정, #793 12/8 nnoinn 승인, 고를 것 넷 모두 (가)).
-- shop_members: 누가 어느 샵에 원장님·서브관리자(매니저·디자이너)로 있는지. 원장님도 들어 있고, 끝난 연결은 고치거나 지우지 않는다.
-- shop_invites: 초대 링크(토큰은 해시만). shop_actions: 샵 작업 기록(고치거나 지울 수 없다).
-- 동의 종류 staff(서브관리자 이용 조건), 같은 알림 막기를 받는 계정마다(고를 것 3 (가): (dedupe_key, user_id, account_type)).
-- 외래 키는 ON DELETE CASCADE: 앱은 샵·원장님 쪽 계정·디자이너를 지우지 않고, 시드·시나리오·테스트 정리 때만 같이 지운다.
CREATE TABLE "shop_actions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_id" uuid NOT NULL,
	"actor_owner_id" uuid NOT NULL,
	"actor_role" text NOT NULL,
	"action" text NOT NULL,
	"target_type" text NOT NULL,
	"target_id" uuid NOT NULL,
	"detail" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "shop_actions_actor_role_check" CHECK ("shop_actions"."actor_role" in ('owner', 'manager', 'designer')),
	CONSTRAINT "shop_actions_detail_check" CHECK (jsonb_typeof("shop_actions"."detail") = 'object')
);
--> statement-breakpoint
ALTER TABLE "shop_actions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "shop_invites" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"designer_id" uuid,
	"grant_manager" boolean DEFAULT false NOT NULL,
	"created_by" uuid NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"used_by" uuid,
	"canceled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "shop_invites_token_hash_unique" UNIQUE("token_hash"),
	CONSTRAINT "shop_invites_token_hash_check" CHECK ("shop_invites"."token_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "shop_invites_target_check" CHECK ("shop_invites"."designer_id" is not null or "shop_invites"."grant_manager"),
	CONSTRAINT "shop_invites_used_check" CHECK (("shop_invites"."used_at" is null) = ("shop_invites"."used_by" is null)),
	CONSTRAINT "shop_invites_used_canceled_check" CHECK ("shop_invites"."used_at" is null or "shop_invites"."canceled_at" is null),
	CONSTRAINT "shop_invites_expires_at_check" CHECK ("shop_invites"."expires_at" > "shop_invites"."created_at")
);
--> statement-breakpoint
ALTER TABLE "shop_invites" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "shop_members" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"shop_id" uuid NOT NULL,
	"owner_id" uuid NOT NULL,
	"role" text NOT NULL,
	"is_manager" boolean DEFAULT false NOT NULL,
	"designer_id" uuid,
	"invited_by" uuid,
	"joined_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone,
	"end_reason" text,
	"ended_by" uuid,
	CONSTRAINT "shop_members_role_check" CHECK ("shop_members"."role" in ('owner', 'staff')),
	CONSTRAINT "shop_members_end_reason_check" CHECK ("shop_members"."end_reason" is null or "shop_members"."end_reason" in ('removed', 'left', 'withdrawn', 'shop_closed', 'admin')),
	CONSTRAINT "shop_members_owner_check" CHECK ("shop_members"."role" <> 'owner' or (not "shop_members"."is_manager" and "shop_members"."designer_id" is null and "shop_members"."invited_by" is null)),
	CONSTRAINT "shop_members_staff_check" CHECK ("shop_members"."role" <> 'staff' or (("shop_members"."is_manager" or "shop_members"."designer_id" is not null) and "shop_members"."invited_by" is not null)),
	CONSTRAINT "shop_members_ended_check" CHECK (("shop_members"."ended_at" is null) = ("shop_members"."end_reason" is null)),
	CONSTRAINT "shop_members_ended_by_check" CHECK (case when "shop_members"."end_reason" is null or "shop_members"."end_reason" = 'admin' then "shop_members"."ended_by" is null else "shop_members"."ended_by" is not null end),
	CONSTRAINT "shop_members_ended_at_check" CHECK ("shop_members"."ended_at" is null or "shop_members"."ended_at" >= "shop_members"."joined_at")
);
--> statement-breakpoint
ALTER TABLE "shop_members" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "notifications" DROP CONSTRAINT "notifications_dedupe_key_unique";--> statement-breakpoint
ALTER TABLE "terms_agreements" DROP CONSTRAINT "terms_agreements_terms_type_check";--> statement-breakpoint
ALTER TABLE "shop_actions" ADD CONSTRAINT "shop_actions_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."shops"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shop_actions" ADD CONSTRAINT "shop_actions_actor_owner_id_owners_id_fk" FOREIGN KEY ("actor_owner_id") REFERENCES "public"."owners"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shop_invites" ADD CONSTRAINT "shop_invites_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."shops"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shop_invites" ADD CONSTRAINT "shop_invites_created_by_owners_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."owners"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shop_invites" ADD CONSTRAINT "shop_invites_used_by_owners_id_fk" FOREIGN KEY ("used_by") REFERENCES "public"."owners"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shop_invites" ADD CONSTRAINT "shop_invites_shop_designer_fk" FOREIGN KEY ("shop_id","designer_id") REFERENCES "public"."designers"("shop_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shop_members" ADD CONSTRAINT "shop_members_shop_id_shops_id_fk" FOREIGN KEY ("shop_id") REFERENCES "public"."shops"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shop_members" ADD CONSTRAINT "shop_members_owner_id_owners_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."owners"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shop_members" ADD CONSTRAINT "shop_members_invited_by_owners_id_fk" FOREIGN KEY ("invited_by") REFERENCES "public"."owners"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shop_members" ADD CONSTRAINT "shop_members_ended_by_owners_id_fk" FOREIGN KEY ("ended_by") REFERENCES "public"."owners"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shop_members" ADD CONSTRAINT "shop_members_shop_designer_fk" FOREIGN KEY ("shop_id","designer_id") REFERENCES "public"."designers"("shop_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "shop_actions_shop_id_created_at_idx" ON "shop_actions" USING btree ("shop_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "shop_invites_designer_open_unique" ON "shop_invites" USING btree ("designer_id") WHERE "shop_invites"."designer_id" is not null and "shop_invites"."used_at" is null and "shop_invites"."canceled_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "shop_invites_manager_open_unique" ON "shop_invites" USING btree ("shop_id") WHERE "shop_invites"."designer_id" is null and "shop_invites"."used_at" is null and "shop_invites"."canceled_at" is null;--> statement-breakpoint
CREATE INDEX "shop_invites_shop_id_created_at_idx" ON "shop_invites" USING btree ("shop_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "shop_members_owner_id_active_unique" ON "shop_members" USING btree ("owner_id") WHERE "shop_members"."ended_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "shop_members_shop_owner_active_unique" ON "shop_members" USING btree ("shop_id") WHERE "shop_members"."role" = 'owner' and "shop_members"."ended_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "shop_members_designer_id_active_unique" ON "shop_members" USING btree ("designer_id") WHERE "shop_members"."ended_at" is null and "shop_members"."designer_id" is not null;--> statement-breakpoint
CREATE INDEX "shop_members_shop_id_joined_at_idx" ON "shop_members" USING btree ("shop_id","joined_at");--> statement-breakpoint
CREATE UNIQUE INDEX "notifications_dedupe_key_user_unique" ON "notifications" USING btree ("dedupe_key","user_id","account_type");--> statement-breakpoint
ALTER TABLE "terms_agreements" ADD CONSTRAINT "terms_agreements_terms_type_check" CHECK ("terms_agreements"."terms_type" in ('service', 'privacy', 'location', 'supplier', 'marketing', 'age14', 'interest_alert', 'night_alert', 'staff'));--> statement-breakpoint
-- 지금 샵마다 원장님 줄을 만든다(#793 3장): 들어온 시각은 샵을 만든 시각. 탈퇴한 샵은 끝난 원장님 줄(탈퇴, 끝낸 사람은 원장님 본인,
-- 끝난 시각은 원장님 계정의 탈퇴 시각). 반려·심사 중인 샵도 연결된 것으로 본다(고를 것 4 (가)).
-- 연결이 하나도 없는 샵만 만들어서 다시 불러도 된다(DB 테스트가 부른다)
CREATE FUNCTION "shop_members_backfill_owners"() RETURNS void
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  INSERT INTO "public"."shop_members" ("shop_id", "owner_id", "role", "joined_at", "ended_at", "end_reason", "ended_by")
  SELECT s."id", s."owner_id", 'owner', s."created_at",
    CASE WHEN s."status" = 'withdrawn' THEN greatest(coalesce(o."withdrawn_at", now()), s."created_at") END,
    CASE WHEN s."status" = 'withdrawn' THEN 'withdrawn' END,
    CASE WHEN s."status" = 'withdrawn' THEN s."owner_id" END
  FROM "public"."shops" s JOIN "public"."owners" o ON o."id" = s."owner_id"
  WHERE NOT EXISTS (SELECT 1 FROM "public"."shop_members" m WHERE m."shop_id" = s."id");
END;
$$;--> statement-breakpoint
-- 데이터를 바꾸는 함수라 Supabase API(PostgREST)로 부르지 못하게 한다(0035와 같다). 마이그레이션과 테스트만 부른다
REVOKE EXECUTE ON FUNCTION "shop_members_backfill_owners"() FROM PUBLIC;--> statement-breakpoint
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    REVOKE EXECUTE ON FUNCTION "shop_members_backfill_owners"() FROM "anon";
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    REVOKE EXECUTE ON FUNCTION "shop_members_backfill_owners"() FROM "authenticated";
  END IF;
END;
$$;--> statement-breakpoint
SELECT "shop_members_backfill_owners"();--> statement-breakpoint
-- 샵을 만들면 같은 트랜잭션에서 원장님 줄도 만든다(가입·시드·시나리오·테스트 모두). shops.owner_id와 원장님 줄이 늘 같게 한다.
-- 탈퇴 상태로 바로 만든 샵(테스트)은 끝난 원장님 줄로 만든다
CREATE FUNCTION "shop_members_add_owner"() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF NEW."status" = 'withdrawn' THEN
    INSERT INTO "public"."shop_members" ("shop_id", "owner_id", "role", "joined_at", "ended_at", "end_reason", "ended_by")
    VALUES (NEW."id", NEW."owner_id", 'owner', NEW."created_at", NEW."created_at", 'withdrawn', NEW."owner_id");
  ELSE
    INSERT INTO "public"."shop_members" ("shop_id", "owner_id", "role", "joined_at")
    VALUES (NEW."id", NEW."owner_id", 'owner', NEW."created_at");
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "shops_add_owner_member" AFTER INSERT ON "shops" FOR EACH ROW EXECUTE FUNCTION "shop_members_add_owner"();--> statement-breakpoint
-- 연결은 끝내기(끝난 시각·이유·끝낸 사람)와 매니저 켜고 끄기만 고친다. 끝난 줄은 고치지 않는다(되살리면 새 줄).
-- 지우기는 샵·계정·디자이너를 지울 때 같이 지워지는 것(ON DELETE CASCADE, 트리거 안에서 부른 삭제)만 통과한다
CREATE FUNCTION "shop_members_guard"() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF pg_trigger_depth() > 1 THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION '샵 연결은 지울 수 없어요. 끝내기만 해요(S-415)';
  END IF;
  IF OLD."ended_at" IS NOT NULL THEN
    RAISE EXCEPTION '끝난 샵 연결은 고칠 수 없어요(S-415)';
  END IF;
  IF NEW."shop_id" <> OLD."shop_id" OR NEW."owner_id" <> OLD."owner_id" OR NEW."role" <> OLD."role"
    OR NEW."designer_id" IS DISTINCT FROM OLD."designer_id" OR NEW."invited_by" IS DISTINCT FROM OLD."invited_by"
    OR NEW."joined_at" <> OLD."joined_at" THEN
    RAISE EXCEPTION '샵 연결은 끝내기와 매니저만 고칠 수 있어요(S-415)';
  END IF;
  RETURN NEW;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "shop_members_guard" BEFORE UPDATE OR DELETE ON "shop_members" FOR EACH ROW EXECUTE FUNCTION "shop_members_guard"();--> statement-breakpoint
-- 샵 작업 기록은 운영자 작업 기록(0016)처럼 고치거나 지우거나 비울 수 없다. 샵·계정을 지울 때 같이 지워지는 것만 통과한다
CREATE FUNCTION "shop_actions_block_change"() RETURNS trigger
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
  IF TG_OP = 'DELETE' AND pg_trigger_depth() > 1 THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION '샵 작업 기록은 고치거나 지울 수 없어요(S-415)';
END;
$$;--> statement-breakpoint
CREATE TRIGGER "shop_actions_no_update_delete" BEFORE UPDATE OR DELETE ON "shop_actions" FOR EACH ROW EXECUTE FUNCTION "shop_actions_block_change"();--> statement-breakpoint
CREATE TRIGGER "shop_actions_no_truncate" BEFORE TRUNCATE ON "shop_actions" FOR EACH STATEMENT EXECUTE FUNCTION "shop_actions_block_change"();
