-- 문의하기(C-109 고객·S-413 원장님·A-116 운영자 답변, #702 12/2 nnoinn 승인). 새 표만 더해서 지금 있는 데이터에 영향이 없다.
-- 보낸 계정은 customer_id·owner_id 중 하나, 유형은 그 계정 종류의 목록 안에서만, 답변은 한 번(접수됨 ⇔ 답변 칸이 모두 빔).
-- 내용 길이·사진 장수, 사진이 그 계정 폴더에 있는지는 저장 함수가 본다. 사진 비공개 버킷 inquiry-photos는 적용할 때 콘솔에서 만든다.
CREATE TABLE "inquiries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"customer_id" uuid,
	"owner_id" uuid,
	"category" text NOT NULL,
	"body" text NOT NULL,
	"photo_paths" text[] DEFAULT '{}'::text[] NOT NULL,
	"reservation_id" uuid,
	"status" text DEFAULT 'open' NOT NULL,
	"answer" text,
	"answered_by" uuid,
	"answered_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inquiries_sender_check" CHECK (num_nonnulls("inquiries"."customer_id", "inquiries"."owner_id") = 1),
	CONSTRAINT "inquiries_category_check" CHECK (("inquiries"."customer_id" is not null and "inquiries"."category" in ('how_to', 'booking_payment', 'bug', 'feedback', 'other')) or ("inquiries"."owner_id" is not null and "inquiries"."category" in ('onboarding', 'listing', 'booking_settlement', 'bug', 'feedback', 'other'))),
	CONSTRAINT "inquiries_body_check" CHECK (btrim("inquiries"."body") <> ''),
	CONSTRAINT "inquiries_status_check" CHECK ("inquiries"."status" in ('open', 'answered')),
	CONSTRAINT "inquiries_answered_check" CHECK (("inquiries"."status" = 'open') = ("inquiries"."answered_at" is null) and ("inquiries"."answered_at" is null) = ("inquiries"."answered_by" is null) and ("inquiries"."answered_at" is null) = ("inquiries"."answer" is null)),
	CONSTRAINT "inquiries_answer_check" CHECK ("inquiries"."answer" is null or btrim("inquiries"."answer") <> '')
);
--> statement-breakpoint
ALTER TABLE "inquiries" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "inquiries" ADD CONSTRAINT "inquiries_customer_id_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."customers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inquiries" ADD CONSTRAINT "inquiries_owner_id_owners_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."owners"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inquiries" ADD CONSTRAINT "inquiries_reservation_id_reservations_id_fk" FOREIGN KEY ("reservation_id") REFERENCES "public"."reservations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "inquiries" ADD CONSTRAINT "inquiries_answered_by_profiles_id_fk" FOREIGN KEY ("answered_by") REFERENCES "public"."profiles"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "inquiries_status_created_at_idx" ON "inquiries" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "inquiries_customer_id_created_at_idx" ON "inquiries" USING btree ("customer_id","created_at") WHERE "inquiries"."customer_id" is not null;--> statement-breakpoint
CREATE INDEX "inquiries_owner_id_created_at_idx" ON "inquiries" USING btree ("owner_id","created_at") WHERE "inquiries"."owner_id" is not null;
