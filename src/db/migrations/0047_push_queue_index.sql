-- 차례를 기다리는 푸시를 빨리 찾는 인덱스(NOTI-25, #1113 12/27 nnoinn 승인).
-- 여러 사람에게 보내는 푸시는 100명씩 꺼내 보내는데, 꺼낼 때마다 알림 표 전체를 읽지 않게 기다리는 줄만 담는다.
-- 이미 있는 줄은 바뀌지 않고, 예전 코드도 그대로 돈다(점검 없이 적용)
CREATE INDEX "notifications_push_queue_idx" ON "notifications" USING btree ("created_at","id") WHERE "notifications"."status" = 'failed' and "notifications"."error" like 'queued:%';