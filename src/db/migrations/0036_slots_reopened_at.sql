-- 다시 열린 매물 조건 알림(C-604, #750 12/11 nnoinn 승인).
-- slots.reopened_at: 같은 시간 예약으로 마감됐다가 다시 열린 마지막 시각. 다시 열 때(reopenSameTimeSlots) 남긴다.
-- 조건 알림은 게시 시각과 이 시각 중 늦은 것을 게시 시각처럼 본다. 이미 있는 매물은 비워 둔다.
ALTER TABLE "slots" ADD COLUMN "reopened_at" timestamp with time zone;