// 기술 가이드 8장 '예약 작업 지켜보기' 표(OPS-45)가 코드와 같은지 본다. Healthchecks.io에는 이 표를 보고 손으로 등록한다.
// 작업을 더하거나 도는 시각·경고 기준을 바꿨는데 이 검사가 실패하면, 표를 고치고 Healthchecks.io의 등록도 같이 바꿔 달라고 nnoinn에게 알린다.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { expect, it } from 'vitest';

import { CRON_JOB_LABELS } from '@/app/admin/jobs/format';
import { CRON_JOBS } from '@/db/schema/logs';
import { CRON_STALE_MINUTES } from '@/server/policy/cron';

const read = (file: string) =>
  readFileSync(fileURLToPath(new URL(`../../${file}`, import.meta.url)), 'utf8');

const UNIT_MINUTES: Record<string, number> = { 분: 1, 시간: 60, 일: 24 * 60 };
function minutes(text: string): number {
  const [, count, unit] = /^(\d+)(분|시간|일)$/.exec(text) ?? [];
  return Number(count) * UNIT_MINUTES[unit];
}

/** pg_cron 등록 파일의 주기(분). 'N분마다', 하루 한 번, 일주일에 한 번만 안다 */
function scheduleMinutes(job: string): number {
  const cron = /'([\d*/]+(?: [\d*/]+){4})'/.exec(read(`src/db/cron/${job}.sql`))?.[1] ?? '';
  const every = /^\*\/(\d+) \* \* \* \*$/.exec(cron);
  if (every) return Number(every[1]);
  if (/^\d+ \d+ \* \* \*$/.test(cron)) return 24 * 60;
  if (/^\d+ \d+ \* \* \d$/.test(cron)) return 7 * 24 * 60;
  return NaN;
}

it('등록 표에 모든 예약 작업이 있고, 주기는 예약 시각과, 주기 + 기다리는 시간은 경고 기준과 같다', () => {
  const section = read('docs/tech-guide.md')
    .split('### 예약 작업 지켜보기')[1]
    .split('\n### ')[0];
  const rows = [...section.matchAll(/^\| (.+?) \| `([a-z-]+)` \| (\S+) \| (\S+) \|$/gm)].map(
    ([, label, slug, period, grace]) => ({
      label,
      slug,
      period: minutes(period),
      warnAfter: minutes(period) + minutes(grace),
    }),
  );
  expect(rows).toEqual(
    CRON_JOBS.map((job) => ({
      label: CRON_JOB_LABELS[job],
      slug: job,
      period: scheduleMinutes(job),
      warnAfter: CRON_STALE_MINUTES[job],
    })),
  );
});
