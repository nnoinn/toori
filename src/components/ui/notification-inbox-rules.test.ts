import { describe, expect, it } from 'vitest';

import { fail, ok } from '@/lib/result';

import {
  appendInboxPage,
  type InboxPage,
  loadShownInbox,
  NOTIFICATION_INBOX_TEXTS,
  notificationHref,
  notificationTimeText,
  renewInbox,
} from './notification-inbox-rules';

// 알림함 공통 규칙(#371): 시각 문구와 누르면 갈 주소. 고객·원장님 알림함이 같이 쓴다.
// 시각은 한국 시간(UTC+9) 기준이다
describe('notificationTimeText', () => {
  // 한국 시간 11/15(일) 12:00
  const now = '2026-11-15T03:00:00.000Z';

  it('1분 안이면 "방금", 1시간 안이면 "N분 전", 24시간 안이면 "N시간 전"', () => {
    expect(notificationTimeText('2026-11-15T02:59:30.000Z', now)).toBe('방금');
    expect(notificationTimeText('2026-11-15T02:59:00.000Z', now)).toBe('1분 전');
    expect(notificationTimeText('2026-11-15T02:01:00.000Z', now)).toBe('59분 전');
    expect(notificationTimeText('2026-11-15T02:00:00.000Z', now)).toBe('1시간 전');
    expect(notificationTimeText('2026-11-14T03:01:00.000Z', now)).toBe('23시간 전');
  });

  it('서버 시각보다 늦게 찍힌 알림(시계 차이)은 "방금"', () => {
    expect(notificationTimeText('2026-11-15T03:05:00.000Z', now)).toBe('방금');
  });

  it('24시간이 지났고 한국 날짜로 어제면 "어제", 그보다 전이면 날짜', () => {
    // 한국 11/14 11:00 (25시간 전)
    expect(notificationTimeText('2026-11-14T02:00:00.000Z', now)).toBe('어제');
    // 한국 11/14 00:00 (어제의 첫 순간)
    expect(notificationTimeText('2026-11-13T15:00:00.000Z', now)).toBe('어제');
    // 한국 11/13 23:59
    expect(notificationTimeText('2026-11-13T14:59:00.000Z', now)).toBe('11월 13일');
    expect(notificationTimeText('2026-08-17T03:00:00.000Z', now)).toBe('8월 17일');
  });

  it('어제·오늘은 UTC가 아니라 한국 날짜로 나눈다', () => {
    // 한국 11/15 00:30 (UTC로는 아직 11/14)
    const justAfterMidnight = '2026-11-14T15:30:00.000Z';
    // 한국 11/14 00:10 → 24시간 20분 전, 한국 날짜로 어제
    expect(notificationTimeText('2026-11-13T15:10:00.000Z', justAfterMidnight)).toBe('어제');
    // 한국 11/13 23:50 → 그제
    expect(notificationTimeText('2026-11-13T14:50:00.000Z', justAfterMidnight)).toBe('11월 13일');
  });

  it('지난해 알림은 연도를 붙인다', () => {
    // 한국 2026-01-01 00:00 기준, 한국 2025-12-30 09:00
    expect(notificationTimeText('2025-12-30T00:00:00.000Z', '2025-12-31T15:00:00.000Z')).toBe(
      '2025년 12월 30일',
    );
  });
});

describe('notificationHref', () => {
  it('투리 안 주소는 그대로 간다(원장님 알림의 예약 상세·재등록·정산 계좌 화면 포함)', () => {
    expect(notificationHref('/reservations/abc')).toBe('/reservations/abc');
    expect(notificationHref('/reservations?tab=cancelled')).toBe('/reservations?tab=cancelled');
    expect(notificationHref('/owner/reservations/abc')).toBe('/owner/reservations/abc');
    expect(notificationHref('/owner/slots/abc/relist')).toBe('/owner/slots/abc/relist');
    expect(notificationHref('/owner/settings/payout')).toBe('/owner/settings/payout');
  });

  it('다른 사이트로 가는 주소와 빈 주소는 이동하지 않는다(null)', () => {
    expect(notificationHref('https://evil.example/x')).toBeNull();
    expect(notificationHref('//evil.example/x')).toBeNull();
    expect(notificationHref('/\\evil.example')).toBeNull();
    expect(notificationHref('javascript:alert(1)')).toBeNull();
    expect(notificationHref('')).toBeNull();
  });
});

describe('알림함 문구', () => {
  it('빈 알림함 문구의 기간은 정책 값(90일)이다', () => {
    expect(NOTIFICATION_INBOX_TEXTS.EMPTY).toBe('최근 90일 동안 받은 알림이 없어요');
  });
});

const SERVER_NOW = '2026-12-26T03:00:00.000Z';

/** 알림 first번부터 count개. id는 번호다(1이 가장 최근) */
const items = (first: number, count: number) =>
  Array.from({ length: count }, (_, index) => ({
    id: String(first + index),
    title: `알림 ${first + index}`,
    body: '',
    url: '/me',
    createdAt: SERVER_NOW,
    readAt: null,
  }));
const idsOf = (page: InboxPage) => page.items.map((item) => Number(item.id));
const numbers = (count: number) => Array.from({ length: count }, (_, index) => index + 1);

/** 알림이 total개 있는 서버. 부른 순서대로 limit을 적는다 */
function server(total: number) {
  const limits: number[] = [];
  return {
    limits,
    load: async ({ cursor, limit }: { cursor?: string; limit: number }) => {
      limits.push(limit);
      const from = cursor ? Number(cursor) : 0;
      const count = Math.min(limit, total - from);
      return ok({
        items: items(from + 1, count),
        nextCursor: from + count < total ? String(from + count) : null,
        serverNow: SERVER_NOW,
      });
    },
  };
}

describe('loadShownInbox (화면에 다시 들어올 때, #1012 손님 알림함)', () => {
  it('처음 열면 20개만 받는다', async () => {
    const { load, limits } = server(200);
    const result = await loadShownInbox(load, () => 0);
    expect(result.ok && idsOf(result.data)).toEqual(numbers(20));
    expect(result.ok && result.data.nextCursor).toBe('20');
    expect(limits).toEqual([20]);
  });

  it('[더 보기]로 펼쳐 보고 있었으면 그만큼 받아 한 목록으로 준다(한 번에 받을 수 있는 수는 50개)', async () => {
    const { load, limits } = server(200);
    const result = await loadShownInbox(load, () => 60);
    expect(result.ok && idsOf(result.data)).toEqual(numbers(60));
    expect(result.ok && result.data.nextCursor).toBe('60');
    expect(limits).toEqual([50, 10]);
  });

  it('끝까지 펼쳐 봤으면(23개) 그사이 새 알림이 와도 모두 보인다', async () => {
    const { load, limits } = server(24);
    const result = await loadShownInbox(load, () => 23);
    expect(result.ok && idsOf(result.data)).toEqual(numbers(24));
    expect(result.ok && result.data.nextCursor).toBeNull();
    expect(limits).toEqual([40]);
  });

  it('받는 동안 더 펼쳤으면 그만큼 더 받고, 알림이 줄었으면 있는 만큼만 받는다', async () => {
    let shown = 20;
    const { load, limits } = server(200);
    const grown = await loadShownInbox(
      async (input) => {
        const page = await load(input);
        shown = 40;
        return page;
      },
      () => shown,
    );
    expect(grown.ok && idsOf(grown.data)).toEqual(numbers(40));
    expect(limits).toEqual([20, 20]);

    const fewer = await loadShownInbox(server(30).load, () => 60);
    expect(fewer.ok && idsOf(fewer.data)).toEqual(numbers(30));
  });

  it('한 쪽이라도 받지 못하면 실패다(반만 바뀐 목록을 보여 주지 않는다)', async () => {
    const refused = fail('UNAUTHENTICATED', '로그인해 주세요');
    expect(
      await loadShownInbox(
        async () => refused,
        () => 60,
      ),
    ).toEqual(refused);
    const { load } = server(200);
    const result = await loadShownInbox(
      async (input) => (input.cursor ? refused : load(input)),
      () => 60,
    );
    expect(result).toEqual(refused);
  });
});

describe('appendInboxPage ([더 보기])', () => {
  const inbox = { items: items(1, 20), nextCursor: '20', serverNow: SERVER_NOW, unread: 3 };
  const next = { items: items(21, 5), nextCursor: null, serverNow: SERVER_NOW };

  it('목록 끝에 붙이고 다음 쪽 기준을 바꾼다', () => {
    const longer = appendInboxPage(inbox, '20', next);
    expect(idsOf(longer)).toEqual(numbers(25));
    expect(longer).toMatchObject({ nextCursor: null, unread: 3 });
  });

  it('받는 사이 목록을 새로 받아 끝이 달라졌으면 붙이지 않는다(가운데가 비지 않게)', () => {
    const renewed = { ...inbox, items: items(1, 19), nextCursor: '19' };
    expect(appendInboxPage(renewed, '20', next)).toBe(renewed);
  });
});

describe('renewInbox (새로 받은 뒤)', () => {
  const inbox = { items: items(1, 20), nextCursor: '20', serverNow: SERVER_NOW, unread: 3 };
  const seen = { kind: 'ready', inbox } as const;

  it('인터넷이 끊겨 받지 못했으면 보던 알림을 그대로 두고, 보던 것이 없으면 실패를 알린다', () => {
    expect(renewInbox(seen, null)).toBe(seen);
    const failed = { kind: 'error', message: '알림을 불러오지 못했어요' };
    expect(renewInbox({ kind: 'loading' }, null)).toEqual(failed);
    expect(renewInbox({ kind: 'error', message: '로그인해 주세요' }, null)).toEqual(failed);
  });

  it('서버가 거절했으면(로그아웃 등) 보던 알림을 남기지 않는다', () => {
    const refused = { kind: 'error', message: '로그인해 주세요' } as const;
    expect(renewInbox(seen, refused)).toBe(refused);
  });

  it('받았으면 새 목록으로 바꾼다', () => {
    const next = { kind: 'ready', inbox: { ...inbox, unread: 0 } } as const;
    expect(renewInbox(seen, next)).toBe(next);
    expect(renewInbox({ kind: 'loading' }, next)).toBe(next);
  });
});
