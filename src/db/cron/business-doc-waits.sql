-- 등록증 다시 가리기 예약 작업 (A-115 '가리기 대기', #907). 10분마다 /api/cron/business-doc-waits를 부른다.
-- 마이그레이션이 아니다: 테스트 DB에는 pg_cron이 없고, 부를 주소가 환경마다 다르다.
-- 강규민이 PR 머지와 0042 적용 뒤 Supabase DB에 한 번 실행한다. 다시 실행하면 같은 이름의 작업을 덮어쓴다.
-- 운영용 Supabase로 옮길 때 그쪽에서 다시 실행한다(주소를 그 환경에 맞게 바꾼다).
--
-- 비밀 값은 이 파일에 쓰지 않는다(레포가 공개다). Vault의 cron_secret을 쓴다(payments-sweep.sql과 같은 값).
-- 작업은 300초까지 돌 수 있지만 답은 다른 작업처럼 60초만 기다린다(오래 기다리면 같이 부르는 다른 작업이 늦어질 수 있다).
-- 60초가 넘으면 net._http_response에는 시간 초과로 남고 작업은 이어서 돈다. 결과는 cron_runs(운영자 예약 작업 화면)로 본다.
--
-- 확인: select jobname, schedule, active from cron.job;
--       select status, return_message, start_time from cron.job_run_details order by start_time desc limit 5;
--       select started_at, finished_at, ok, summary, error from cron_runs where job = 'business-doc-waits' order by started_at desc limit 5;
-- 멈추기: select cron.unschedule('business-doc-waits');

select cron.schedule(
  'business-doc-waits',
  '*/10 * * * *',
  $$
  select net.http_post(
    url := 'https://toori.kr/api/cron/business-doc-waits',
    headers := jsonb_build_object(
      'Authorization',
      'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')
    ),
    timeout_milliseconds := 60000
  );
  $$
);
