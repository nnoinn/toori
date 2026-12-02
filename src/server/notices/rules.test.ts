// 공지(A-107)의 순수 규칙: 입력 검사, 알림함 문구, 본문 주소, 닫은 공지 쿠키.
// 기댓값의 근거: docs/stage3-spec.md A-107, #616(11/27 제안·11/29 승인, 닫은 공지는 기기 쿠키 (가)), 정책 값 src/server/policy/notices.ts

import { describe, expect, it } from 'vitest';

import {
  NOTICE_BANNER_DAYS_MAX,
  NOTICE_BODY_MAX,
  NOTICE_DISMISSED_KEEP,
  NOTICE_INBOX_PREVIEW_MAX,
  NOTICE_TITLE_MAX,
} from '@/server/policy/notices';

import { NOTICE_AUDIENCES } from '@/db/schema/notifications';

import { addDismissedNotice, parseDismissedNotices } from './dismissed';
import {
  NOTICE_AUDIENCE_LABELS,
  NOTICE_AUDIENCE_OPTIONS,
  checkNoticeInput,
  isNoticeBannerShowing,
  noticeAudiencesFor,
  noticeBannerEndsAt,
  noticeDedupeKey,
  noticeHref,
  noticeInboxTitle,
  noticePreview,
  noticeReaches,
} from './rules';

const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const VALID = {
  title: '점검 안내',
  body: '12월 6일 새벽에 점검해요',
  audience: 'all',
  bannerDays: 7,
};

describe('공지 입력 검사', () => {
  it('제목·본문은 앞뒤 공백을 빼고 돌려준다', () => {
    expect(checkNoticeInput({ ...VALID, title: '  점검 안내 ', body: '\n본문\n' })).toEqual({
      ok: true,
      data: { title: '점검 안내', body: '본문', audience: 'all', bannerDays: 7 },
    });
  });

  it('제목·본문이 비었거나(공백만 포함) 상한을 넘으면 막는다. 상한까지는 받는다', () => {
    expect(checkNoticeInput({ ...VALID, title: '   ' })).toEqual({
      ok: false,
      code: 'TITLE_REQUIRED',
    });
    expect(checkNoticeInput({ ...VALID, title: '가'.repeat(NOTICE_TITLE_MAX + 1) })).toEqual({
      ok: false,
      code: 'TITLE_TOO_LONG',
    });
    expect(checkNoticeInput({ ...VALID, title: '가'.repeat(NOTICE_TITLE_MAX) }).ok).toBe(true);
    expect(checkNoticeInput({ ...VALID, body: '' })).toEqual({ ok: false, code: 'BODY_REQUIRED' });
    expect(checkNoticeInput({ ...VALID, body: '가'.repeat(NOTICE_BODY_MAX + 1) })).toEqual({
      ok: false,
      code: 'BODY_TOO_LONG',
    });
    expect(checkNoticeInput({ ...VALID, body: '가'.repeat(NOTICE_BODY_MAX) }).ok).toBe(true);
  });

  it('글자 수는 이모지도 한 글자로 센다', () => {
    expect(checkNoticeInput({ ...VALID, title: '🎉'.repeat(NOTICE_TITLE_MAX) }).ok).toBe(true);
  });

  it('대상은 전체·고객만·원장님만 중 하나다', () => {
    // 대상 목록은 이름표 키로 본다(브라우저로 DB 코드를 싣지 않게, #689). 키가 DB 대상 목록과 같아야 한다
    expect(NOTICE_AUDIENCE_OPTIONS).toEqual([...NOTICE_AUDIENCES]);
    expect(NOTICE_AUDIENCE_LABELS).toEqual({ all: '전체', customer: '고객만', owner: '원장님만' });
    expect(checkNoticeInput({ ...VALID, audience: 'toString' })).toEqual({
      ok: false,
      code: 'AUDIENCE_INVALID',
    });
    for (const audience of ['all', 'customer', 'owner']) {
      expect(checkNoticeInput({ ...VALID, audience }).ok).toBe(true);
    }
    expect(checkNoticeInput({ ...VALID, audience: 'admin' })).toEqual({
      ok: false,
      code: 'AUDIENCE_INVALID',
    });
  });

  it('띠 기간은 1~30일 정수다', () => {
    expect(checkNoticeInput({ ...VALID, bannerDays: 1 }).ok).toBe(true);
    expect(checkNoticeInput({ ...VALID, bannerDays: NOTICE_BANNER_DAYS_MAX }).ok).toBe(true);
    for (const bannerDays of [0, NOTICE_BANNER_DAYS_MAX + 1, 1.5, '7', null]) {
      expect(checkNoticeInput({ ...VALID, bannerDays })).toEqual({
        ok: false,
        code: 'BANNER_DAYS_INVALID',
      });
    }
  });

  it('입력이 없으면 제목부터 막는다', () => {
    expect(checkNoticeInput(undefined)).toEqual({ ok: false, code: 'TITLE_REQUIRED' });
  });
});

describe('알림함 문구와 주소', () => {
  it('알림함 제목은 "[공지] 제목"이다', () => {
    expect(noticeInboxTitle('점검 안내')).toBe('[공지] 점검 안내');
  });

  it('알림함 내용은 줄바꿈과 여러 칸 공백을 한 칸으로 줄이고, 앞 100자만 남긴다(넘으면 …)', () => {
    expect(noticePreview('첫 줄\n\n둘째   줄 ')).toBe('첫 줄 둘째 줄');
    const exact = '가'.repeat(NOTICE_INBOX_PREVIEW_MAX);
    expect(noticePreview(exact)).toBe(exact);
    expect(noticePreview(`${exact}나`)).toBe(`${exact}…`);
  });

  it('본문 주소는 고객 /notices/번호, 원장님 /owner/notices/번호다', () => {
    expect(noticeHref('customer', ID(1))).toBe(`/notices/${ID(1)}`);
    expect(noticeHref('owner', ID(1))).toBe(`/owner/notices/${ID(1)}`);
  });

  it('같은 공지는 계정 종류·로그인마다 알림함 한 줄이다', () => {
    expect(noticeDedupeKey(ID(1), 'owner', ID(2))).toBe(`notice.posted:${ID(1)}:owner:${ID(2)}`);
  });

  it('전체 공지는 고객·원장님 모두에게, 고객만·원장님만은 그 계정에게만 간다', () => {
    expect(noticeAudiencesFor('customer')).toEqual(['all', 'customer']);
    expect(noticeAudiencesFor('owner')).toEqual(['all', 'owner']);
    expect(noticeReaches('all', 'owner')).toBe(true);
    expect(noticeReaches('customer', 'customer')).toBe(true);
    expect(noticeReaches('customer', 'owner')).toBe(false);
    expect(noticeReaches('owner', 'customer')).toBe(false);
  });
});

describe('띠 기간', () => {
  it('띠는 쓴 때부터 N일 동안 보이고, 끝나는 때가 되면 끝난다', () => {
    const now = new Date('2026-12-01T03:00:00Z');
    const endsAt = noticeBannerEndsAt(now, 7);
    expect(endsAt.toISOString()).toBe('2026-12-08T03:00:00.000Z');
    expect(isNoticeBannerShowing({ bannerEndsAt: endsAt }, new Date(endsAt.getTime() - 1))).toBe(
      true,
    );
    expect(isNoticeBannerShowing({ bannerEndsAt: endsAt }, endsAt)).toBe(false);
  });
});

describe('닫은 공지 쿠키', () => {
  it('쉼표로 이은 번호를 읽고, 모양이 틀린 값과 같은 번호는 버린다', () => {
    expect(parseDismissedNotices(null)).toEqual([]);
    expect(parseDismissedNotices(`${ID(1)},x,${ID(2).toUpperCase()},${ID(1)}`)).toEqual([
      ID(1),
      ID(2),
    ]);
  });

  it('닫은 공지를 맨 앞에 두고, 가장 최근 10개만 남긴다', () => {
    expect(addDismissedNotice(null, ID(1))).toBe(ID(1));
    expect(addDismissedNotice(`${ID(1)},${ID(2)}`, ID(2))).toBe(`${ID(2)},${ID(1)}`);
    const full = Array.from({ length: NOTICE_DISMISSED_KEEP }, (_, i) => ID(i + 1)).join(',');
    const next = addDismissedNotice(full, ID(99)).split(',');
    expect(next).toHaveLength(NOTICE_DISMISSED_KEEP);
    expect(next[0]).toBe(ID(99));
    expect(next).not.toContain(ID(NOTICE_DISMISSED_KEEP));
  });
});
