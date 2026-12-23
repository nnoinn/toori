// 활동이 줄어든 샵(A-112) 규칙. 기준 시각(14일, 같은 시각은 아직 아님), 며칠 전, [연락함] 메모, 보내는 알림 모양을 본다.
// 기댓값의 근거: docs/stage3-spec.md A-112(2주, 알림은 A-109를 쓴다), 12/14 계획(정보성, 원장님 한 명, 메모 선택),
// 12/15 nnoinn(양식 여러 개와 직접 쓰기. 직접 쓰기는 A-109와 같은 글자 수, 누르면 열 화면은 정해 둔 원장님 화면 중에서)

import { describe, expect, it } from 'vitest';

import { ADMIN_REASON_LIMIT, INACTIVE_SHOP_DAYS } from '@/server/policy/admin';
import { TARGET_NOTIFY_BODY_MAX, TARGET_NOTIFY_TITLE_MAX } from '@/server/policy/target-notify';
import { checkTargetNotifyInput } from '@/server/target-notify/rules';

import {
  checkInactiveShopNotice,
  daysSince,
  INACTIVE_SHOP_NOTICE_LINKS,
  INACTIVE_SHOP_TEMPLATES,
  inactiveCutoff,
  inactiveShopNoticeInput,
  noticeLinkLabel,
  toContactMemo,
} from './inactive-shops-rules';

const OWNER_ID = '3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e6f';
const NOW = new Date('2026-12-14T05:00:00Z');

describe('활동이 줄어든 샵 규칙 (A-112)', () => {
  it('기준은 지금부터 2주(14일) 전이다', () => {
    expect(INACTIVE_SHOP_DAYS).toBe(14);
    expect(inactiveCutoff(NOW)).toEqual(new Date('2026-11-30T05:00:00Z'));
  });

  it('며칠 지났는지는 24시간 단위로 내리고, 미래 시각은 0이다', () => {
    expect(daysSince(NOW, new Date('2026-11-30T05:00:00Z'))).toBe(14);
    expect(daysSince(NOW, new Date('2026-11-30T05:00:01Z'))).toBe(13);
    expect(daysSince(NOW, new Date('2026-12-15T00:00:00Z'))).toBe(0);
  });

  it('[연락함] 메모는 앞뒤 공백을 빼고, 비면 null, 상한을 넘으면 실패다', () => {
    expect(toContactMemo('  전화로 안내  ')).toEqual({ ok: true, memo: '전화로 안내' });
    expect(toContactMemo('   ')).toEqual({ ok: true, memo: null });
    expect(toContactMemo(undefined)).toEqual({ ok: true, memo: null });
    expect(toContactMemo(3)).toEqual({ ok: true, memo: null });
    expect(toContactMemo('가'.repeat(ADMIN_REASON_LIMIT))).toEqual({
      ok: true,
      memo: '가'.repeat(ADMIN_REASON_LIMIT),
    });
    expect(toContactMemo('가'.repeat(ADMIN_REASON_LIMIT + 1))).toEqual({ ok: false });
  });

  it('보내는 알림은 그 원장님 한 명에게 가는 정보성 대상 알림이고, 양식은 모두 대상 알림 검사를 통과한다', () => {
    const text = {
      title: '이번 주 빈 시간을 올려 보세요',
      body: '빈 시간을 할인 매물로 올리면 근처 손님에게 바로 보여요.',
      url: '/owner/slots/new',
    };
    const input = inactiveShopNoticeInput(OWNER_ID, text);
    expect(input).toEqual({
      audience: 'owner',
      accountIds: [OWNER_ID],
      kind: 'info',
      regionCodes: [],
      categories: [],
      ...text,
    });
    expect(checkTargetNotifyInput(input)).toEqual({ ok: true, data: input });
    // 첫 양식(기본)이 예전 [알림 보내기] 문구 그대로다
    expect(INACTIVE_SHOP_TEMPLATES[0]).toMatchObject({ key: 'post_slots', ...text });
    for (const template of INACTIVE_SHOP_TEMPLATES) {
      const { title, body, url } = template;
      const notice = inactiveShopNoticeInput(OWNER_ID, { title, body, url });
      expect(checkTargetNotifyInput(notice)).toEqual({ ok: true, data: notice });
      // 누르면 정해 둔 원장님 화면이 열린다
      expect(INACTIVE_SHOP_NOTICE_LINKS.map((link) => link.url)).toContain(url);
    }
    const keys = INACTIVE_SHOP_TEMPLATES.map((template) => template.key);
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys).not.toContain('custom');
  });

  it('누르면 열 화면 이름은 정해 둔 화면이면 그 이름, 아니면 알림함이다', () => {
    expect(noticeLinkLabel('/owner/slots/new')).toBe('매물 등록');
    expect(noticeLinkLabel('/owner/inquiries/new')).toBe('새 문의 쓰기');
    expect(noticeLinkLabel(null)).toBe('알림함');
  });

  it('알림 고르기: 양식이면 그 양식 문구를 쓰고, 화면이 같이 보낸 제목·본문·주소는 쓰지 않는다', () => {
    expect(
      checkInactiveShopNotice({
        template: 'photos_menu',
        title: '딴 제목',
        body: '딴 본문',
        url: '/admin',
      }),
    ).toEqual({
      ok: true,
      notice: {
        title: '샵 사진과 메뉴를 채워 보세요',
        body: '사진과 메뉴 설명이 있으면 손님이 샵을 더 믿고 예약해요.',
        url: '/owner/settings/images',
      },
    });
    expect(checkInactiveShopNotice(undefined)).toEqual({ ok: false, code: 'NOTICE_INVALID' });
    expect(checkInactiveShopNotice({ template: 'none' })).toEqual({
      ok: false,
      code: 'NOTICE_INVALID',
    });
  });

  it('알림 고르기: 직접 쓰기는 앞뒤 공백을 빼고 제목 40자·본문 200자까지, 화면은 정해 둔 것이나 비움(알림함)이다', () => {
    const title = '가'.repeat(TARGET_NOTIFY_TITLE_MAX);
    const body = '나'.repeat(TARGET_NOTIFY_BODY_MAX);
    expect(
      checkInactiveShopNotice({
        template: 'custom',
        title: ` ${title} `,
        body: ` ${body} `,
        url: '/owner/settings/shop',
      }),
    ).toEqual({ ok: true, notice: { title, body, url: '/owner/settings/shop' } });
    expect(
      checkInactiveShopNotice({ template: 'custom', title: '제목', body: '본문', url: '' }),
    ).toEqual({
      ok: true,
      notice: { title: '제목', body: '본문', url: null },
    });
    expect(checkInactiveShopNotice({ template: 'custom', title: '제목', body: '본문' })).toEqual({
      ok: true,
      notice: { title: '제목', body: '본문', url: null },
    });
    expect(
      checkInactiveShopNotice({ template: 'custom', title: `${title}가`, body: '본문' }),
    ).toEqual({
      ok: false,
      code: 'TITLE_TOO_LONG',
    });
    expect(
      checkInactiveShopNotice({ template: 'custom', title: '제목', body: `${body}나` }),
    ).toEqual({
      ok: false,
      code: 'BODY_TOO_LONG',
    });
    expect(checkInactiveShopNotice({ template: 'custom', title: 3, body: '본문' })).toEqual({
      ok: false,
      code: 'TITLE_REQUIRED',
    });
    expect(checkInactiveShopNotice({ template: 'custom', title: '제목', body: '  ' })).toEqual({
      ok: false,
      code: 'BODY_REQUIRED',
    });
    for (const url of ['/owner', '/admin/shops', '//example.com', 'https://example.com', 3]) {
      expect(
        checkInactiveShopNotice({ template: 'custom', title: '제목', body: '본문', url }),
      ).toEqual({
        ok: false,
        code: 'LINK_INVALID',
      });
    }
  });
});
