// 예약 작업이 살아 있다는 신호 보내기(OPS-45, #1023 서-17, 12/25 nnoinn). 서버에서만 부른다.
// 투리 서버가 통째로 멈추면 투리가 스스로 알릴 수 없어서, 투리 밖의 Healthchecks.io가 신호를 기다리다가 오래 끊기면 메일을 보낸다.
// 작업마다 언제 메일을 보낼지는 Healthchecks.io에 등록한다(기술 가이드 8장 '예약 작업 지켜보기').
// 신호에는 작업 이름만 넣는다. 처리 개수와 개인정보는 보내지 않는다. 주소에 열쇠가 들어 있으니 주소를 로그에 남기지 않는다

import 'server-only';

import type { CronJob } from '@/db/schema';
import { CRON_HEARTBEAT_TIMEOUT_MS } from '@/server/policy/cron';

const PING_ORIGIN = 'https://hc-ping.com';

/**
 * 작업이 성공했을 때 신호를 보낸다. 열쇠(HEALTHCHECKS_PING_KEY)가 없으면 아무것도 하지 않는다(로컬, 미리보기, 자동 테스트).
 * 보내지 못해도 오류를 던지지 않는다(로그만 남긴다). 작업은 이미 끝났기 때문이다
 */
export async function sendCronHeartbeat(job: CronJob): Promise<void> {
  const key = process.env.HEALTHCHECKS_PING_KEY?.trim();
  if (!key) return;
  try {
    const response = await fetch(`${PING_ORIGIN}/${encodeURIComponent(key)}/${job}`, {
      method: 'POST',
      signal: AbortSignal.timeout(CRON_HEARTBEAT_TIMEOUT_MS),
    });
    // 404면 Healthchecks.io에 등록하지 않은 작업이거나 열쇠가 틀린 것이다
    if (!response.ok) console.error('[cron] 신호 보내기 실패:', job, response.status);
  } catch (error) {
    console.error('[cron] 신호 보내기 실패:', job, error instanceof Error ? error.name : 'unknown');
  }
}
