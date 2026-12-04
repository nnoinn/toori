-- C-508 별점 고치기·끝날 즈음 모달(#691, #720 12/4 nnoinn 승인).
-- reservation_ratings.updated_at: 마지막으로 고친 때. 이미 있는 별점은 처음 남긴 때와 같게 맞춘다(아래 직접 쓴 줄).
-- reservations.rating_prompt_shown_at: 끝날 즈음 별점 모달을 띄운 시각. 예약마다 한 번만 띄운다. 이미 있는 예약은 비워 둔다.
ALTER TABLE "reservation_ratings" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "reservations" ADD COLUMN "rating_prompt_shown_at" timestamp with time zone;--> statement-breakpoint
-- 아래는 직접 쓴 부분. 이미 있는 별점의 고친 때를 남긴 때와 같게 맞춘다
UPDATE "reservation_ratings" SET "updated_at" = "created_at";
