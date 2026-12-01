-- 예약 작업 이름에 weekly-suggest(주간 매물 권유, S-411, 연결 25 #626, 11/30 nnoinn 승인)를 더한다. 실행 기록(cron_runs)이 작업 이름을 check로 막고 있어서다.
-- 지금 있는 줄은 그대로다
ALTER TABLE "cron_runs" DROP CONSTRAINT "cron_runs_job_check";--> statement-breakpoint
ALTER TABLE "cron_runs" ADD CONSTRAINT "cron_runs_job_check" CHECK ("cron_runs"."job" in ('payments-sweep', 'reminders', 'settlement-batch', 'slot-digest', 'weekly-suggest'));