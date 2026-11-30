-- 주간 매물 등록 권유 알림 예약 작업 (S-411, 연결 25 #626). 매주 월요일 오전 10시(한국 시각)에 /api/cron/weekly-suggest를 부른다.
-- pg_cron은 UTC라 월요일 01:00(UTC)으로 둔다.
-- 마이그레이션이 아니다: 테스트 DB에는 pg_cron이 없고, 부를 주소가 환경마다 다르다.
-- 강규민이 PR 머지 뒤(마이그레이션 0027 적용 뒤) Supabase DB에 한 번 실행한다. 다시 실행하면 같은 이름의 작업을 덮어쓴다.
-- 운영용 Supabase로 옮길 때 그쪽에서 다시 실행한다(주소를 그 환경에 맞게 바꾼다).
--
-- 비밀 값은 이 파일에 쓰지 않는다(레포가 공개다). Vault의 cron_secret을 쓴다(payments-sweep.sql과 같은 값).
--
-- 확인: select jobname, schedule, active from cron.job;
--       select status, return_message, start_time from cron.job_run_details order by start_time desc limit 5;
--       select status_code, created from net._http_response order by created desc limit 5;
-- 멈추기: select cron.unschedule('weekly-suggest');

select cron.schedule(
  'weekly-suggest',
  '0 1 * * 1',
  $$
  select net.http_post(
    url := 'https://toori.kr/api/cron/weekly-suggest',
    headers := jsonb_build_object(
      'Authorization',
      'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')
    ),
    timeout_milliseconds := 60000
  );
  $$
);
