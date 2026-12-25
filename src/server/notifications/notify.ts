// 알림 기록과 보내기 (X-505-1, 연결 #12, #131, 알림함 #371). 서버에서만 부른다. 일이 일어난 곳의 서버 함수가 alerts.ts의 이벤트별 함수로 부른다.
// 지금 채널은 웹 푸시 하나이고, 앱 단계에서 앱 푸시를 이 함수에 더한다.

import 'server-only';

import { eq } from 'drizzle-orm';

import type { getDb } from '@/db';
import { type AccountType, notifications } from '@/db/schema';

import { sendingMark } from './push-sending';
import { markPushSent } from './push-sending-store';
import { type PushResult, pushTtlSeconds, sendWebPush } from './send-web-push';
import {
  deleteExpiredPushSubscription,
  type PushTarget,
  readPushTargets,
} from './subscription-store';

type Db = ReturnType<typeof getDb>;

export type NewNotification = {
  userId: string;
  accountType: AccountType;
  /** 예: reservation.confirmed */
  event: string;
  /** 같은 값으로는 한 번만 보낸다. 예: reservation.confirmed:customer:예약ID */
  dedupeKey: string;
  title: string;
  body: string;
  /** 알림을 누르면 열 주소 */
  url: string;
  /** 이 알림에 담긴 매물·시간대 id(조건 알림 아침 모음, #750 12/11). 있으면 알림 내용(payload)에 같이 남긴다 */
  itemIds?: readonly string[];
  /**
   * 이 시각이 지나면 소용없는 알림(예약 리마인드, #1023 서-10). 꺼져 있던 기기에는 이때까지만 푸시가 가고,
   * 운영자 다시 보내기도 이때까지만 된다. 알림함에는 그대로 남는다. 없으면 24시간까지 간다
   */
  expiresAt?: Date;
};

/**
 * 푸시 알림을 켜 둔 기기마다 보내고, 끝난 구독은 지운다. 기기마다 결과(sent·expired·failed)를 돌려준다.
 * notify와 운영자 다시 보내기(#373 ⑤)가 같이 쓴다
 */
export async function sendToDevices(
  db: Db,
  targets: readonly PushTarget[],
  message: {
    id: string;
    title: string;
    body: string;
    url: string;
    accountType: AccountType;
    expiresAt?: Date;
  },
): Promise<PushResult[]> {
  // public/sw.js가 읽는 모양이다. account는 지금 계정의 알림인지, id는 화면 안내가 이 알림을 띄웠는지 가르는 데 쓴다
  const payload = JSON.stringify({
    id: message.id,
    title: message.title,
    body: message.body,
    url: message.url,
    account: message.accountType,
  });
  const ttlSeconds = message.expiresAt && pushTtlSeconds(message.expiresAt, new Date());
  return Promise.all(
    targets.map(async (target) => {
      const result = await sendWebPush(target, payload, { ttlSeconds });
      if (result === 'expired') await deleteExpiredPushSubscription(db, target.endpoint);
      return result;
    }),
  );
}

/**
 * 알림을 기록하고(알림함, #371) 그 계정의 푸시 알림을 켜 둔 기기마다 보낸다.
 * 켜 둔 기기가 없어도 기록은 늘 남기고 no_device로 둔다(알림함에 쌓이고 화면 안내로 보인다, NOTI-05).
 * 보내기 전에 dedupe_key로 자리를 잡아서 동시에 불러도 한 줄만 남고 한 번만 간다. 먼저 failed와
 * 보내는 중 표시로 적고, 한 기기라도 받으면 sent로 바꾼다. 보내다 서버가 멈춰도 sent로 남지 않는다(#1023 서-12).
 * 실패해도 다시 보내지 않는다(운영자가 알림 확인 화면에서 다시 보낼 수 있다, #373 ⑤)
 */
export async function notify(db: Db, input: NewNotification): Promise<void> {
  const { userId, accountType, event, dedupeKey, title, body, url, itemIds, expiresAt } = input;
  const targets = await readPushTargets(db, { userId, accountType });

  const [claimed] = await db
    .insert(notifications)
    .values({
      userId,
      accountType,
      event,
      dedupeKey,
      channel: 'web_push',
      payload: {
        title,
        body,
        url,
        ...(itemIds && { itemIds: [...itemIds] }),
        ...(expiresAt && { expiresAt: expiresAt.toISOString() }),
      },
      ...(targets.length === 0
        ? { status: 'no_device' }
        : { status: 'failed', error: sendingMark(new Date()) }),
    })
    // 같은 알림 막기는 받는 계정마다 따로 한다(S-415, #793 12/8 고를 것 3)
    .onConflictDoNothing({
      target: [notifications.dedupeKey, notifications.userId, notifications.accountType],
    })
    .returning({ id: notifications.id });
  if (!claimed || targets.length === 0) return;

  const results = await sendToDevices(db, targets, {
    id: claimed.id,
    title,
    body,
    url,
    accountType,
    expiresAt,
  });
  if (results.includes('sent')) {
    await markPushSent(db, claimed.id);
  } else {
    await db
      .update(notifications)
      .set({ status: 'failed', error: results.join(',') })
      .where(eq(notifications.id, claimed.id));
  }
}
