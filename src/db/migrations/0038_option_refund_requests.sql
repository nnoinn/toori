-- 받지 않은 옵션 환불 신청(S-111 ③, #825, #844 12/13 nnoinn 승인, 0038).
-- option_refund_requests: 신청 하나가 한 줄(기다림·운영자 확인·답함·닫힘). 답을 기다리는 신청은 예약 하나에 하나.
-- option_refund_request_items: 신청한 옵션마다 결과(돌려줌·거절). refunds.option_request_id: 신청으로 돌려준 환불.
-- 옵션 돌려주기 환불의 유일 조건을 나눈다: 신청 없이 방문 처리 때 돌려준 것은 예약 하나에 하나, 신청으로 돌려준 것은 신청 하나에 하나.
-- reservations.skipped_option_ids·skipped_options_amount는 칸은 그대로 두고 뜻만 '돌려준 옵션 전부'로 넓힌다(신청으로 돌려주면 더한다).
CREATE TABLE "option_refund_request_items" (
	"request_id" uuid NOT NULL,
	"option_id" text NOT NULL,
	"result" text,
	CONSTRAINT "option_refund_request_items_pkey" PRIMARY KEY("request_id","option_id"),
	CONSTRAINT "option_refund_request_items_result_check" CHECK ("option_refund_request_items"."result" is null or "option_refund_request_items"."result" in ('refunded', 'rejected'))
);
--> statement-breakpoint
ALTER TABLE "option_refund_request_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "option_refund_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"reservation_id" uuid NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"answer_due_at" timestamp with time zone NOT NULL,
	"escalated_at" timestamp with time zone,
	"answered_at" timestamp with time zone,
	"answered_by" uuid,
	"reject_reason" text,
	CONSTRAINT "option_refund_requests_status_check" CHECK ("option_refund_requests"."status" in ('pending', 'admin_review', 'answered', 'closed')),
	CONSTRAINT "option_refund_requests_due_check" CHECK ("option_refund_requests"."answer_due_at" > "option_refund_requests"."requested_at"),
	CONSTRAINT "option_refund_requests_answered_check" CHECK (("option_refund_requests"."status" = 'answered') = ("option_refund_requests"."answered_at" is not null) and ("option_refund_requests"."answered_at" is null) = ("option_refund_requests"."answered_by" is null)),
	CONSTRAINT "option_refund_requests_escalated_check" CHECK ("option_refund_requests"."status" <> 'admin_review' or "option_refund_requests"."escalated_at" is not null),
	CONSTRAINT "option_refund_requests_reject_reason_check" CHECK ("option_refund_requests"."reject_reason" is null or ("option_refund_requests"."status" = 'answered' and btrim("option_refund_requests"."reject_reason") <> ''))
);
--> statement-breakpoint
ALTER TABLE "option_refund_requests" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
DROP INDEX "refunds_option_skipped_unique";--> statement-breakpoint
ALTER TABLE "refunds" ADD COLUMN "option_request_id" uuid;--> statement-breakpoint
ALTER TABLE "option_refund_request_items" ADD CONSTRAINT "option_refund_request_items_request_id_option_refund_requests_id_fk" FOREIGN KEY ("request_id") REFERENCES "public"."option_refund_requests"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "option_refund_requests" ADD CONSTRAINT "option_refund_requests_reservation_id_reservations_id_fk" FOREIGN KEY ("reservation_id") REFERENCES "public"."reservations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "option_refund_requests" ADD CONSTRAINT "option_refund_requests_answered_by_profiles_id_fk" FOREIGN KEY ("answered_by") REFERENCES "public"."profiles"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "option_refund_requests_open_unique" ON "option_refund_requests" USING btree ("reservation_id") WHERE "option_refund_requests"."status" in ('pending', 'admin_review');--> statement-breakpoint
CREATE INDEX "option_refund_requests_reservation_id_requested_at_idx" ON "option_refund_requests" USING btree ("reservation_id","requested_at");--> statement-breakpoint
CREATE INDEX "option_refund_requests_pending_due_idx" ON "option_refund_requests" USING btree ("answer_due_at") WHERE "option_refund_requests"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "option_refund_requests_admin_review_idx" ON "option_refund_requests" USING btree ("escalated_at") WHERE "option_refund_requests"."status" = 'admin_review';--> statement-breakpoint
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_option_request_id_option_refund_requests_id_fk" FOREIGN KEY ("option_request_id") REFERENCES "public"."option_refund_requests"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "refunds_option_request_unique" ON "refunds" USING btree ("option_request_id") WHERE "refunds"."option_request_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "refunds_option_skipped_unique" ON "refunds" USING btree ("reservation_id") WHERE "refunds"."reason" = 'option_skipped' and "refunds"."option_request_id" is null;--> statement-breakpoint
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_option_request_check" CHECK ("refunds"."option_request_id" is null or "refunds"."reason" = 'option_skipped');