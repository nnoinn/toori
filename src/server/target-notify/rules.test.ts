// 대상 지정 알림(A-109)의 순수 규칙: 입력 검사, 보내는 문구, 알림 키, 운영자 기록 문구.
// 기댓값의 근거: docs/stage3-spec.md A-109, 12/10 계획(고객 업종은 거르지 않음 (가), 원장님은 정보성만, 정책 값 src/server/policy/target-notify.ts)

import { describe, expect, it } from 'vitest';

import { ADMIN_LIST_LIMIT } from '@/app/admin/lookup';
import {
  TARGET_NOTIFY_ACCOUNTS_MAX,
  TARGET_NOTIFY_BODY_MAX,
  TARGET_NOTIFY_TITLE_MAX,
  TARGET_NOTIFY_URL_MAX,
} from '@/server/policy/target-notify';

import {
  AD_OPT_OUT_TEXT,
  checkTargetFilter,
  checkTargetNotifyInput,
  targetInboxHref,
  targetNotifyDedupeKey,
  targetNotifyMemo,
  targetNotifyMessage,
  type TargetNotifyInput,
} from './rules';

const ACCOUNT = '11111111-2222-4333-8444-555555555555';
const OTHER = '11111111-2222-4333-8444-666666666666';
const SANGNOK = '41271';
const DANWON = '41273';

const BASE = {
  audience: 'customer',
  kind: 'info',
  regionCodes: [],
  categories: [],
  accountIds: null,
  title: '주말 특가 모음',
  body: '이번 주말 빈 시간을 할인해요',
  url: '',
};

function input(patch: Record<string, unknown>) {
  return checkTargetNotifyInput({ ...BASE, ...patch });
}

function code(patch: Record<string, unknown>) {
  const result = input(patch);
  return result.ok ? 'OK' : result.code;
}

describe('입력 검사', () => {
  it('고객·원장님, 정보성·광고성 중에서만 고르고, 원장님에게는 광고성을 보낼 수 없다', () => {
    expect(code({ audience: 'admin' })).toBe('AUDIENCE_INVALID');
    expect(code({ audience: undefined })).toBe('AUDIENCE_INVALID');
    expect(code({ kind: 'event' })).toBe('KIND_INVALID');
    expect(code({ audience: 'owner', kind: 'info' })).toBe('OK');
    expect(code({ audience: 'customer', kind: 'ad' })).toBe('OK');
    expect(code({ audience: 'owner', kind: 'ad' })).toBe('AD_OWNER_NOT_ALLOWED');
  });

  it('지역은 있는 시·군·구 코드만 받고, 겹친 코드는 하나로 줄여 순서대로 돌려준다', () => {
    const ok = input({ regionCodes: [DANWON, SANGNOK, DANWON] });
    expect(ok.ok && ok.data.regionCodes).toEqual([SANGNOK, DANWON]);
    expect(code({ regionCodes: ['99999'] })).toBe('REGION_INVALID');
    expect(code({ regionCodes: SANGNOK })).toBe('REGION_INVALID');
    expect(code({ regionCodes: [41271] })).toBe('REGION_INVALID');
  });

  it('업종은 원장님에게 보낼 때만 고르고(고객 업종은 거르지 않는다, 12/10 (가)), 있는 업종만 받는다', () => {
    const ok = input({ audience: 'owner', categories: ['nail_lash', 'hair'] });
    expect(ok.ok && ok.data.categories).toEqual(['nail_lash', 'hair']);
    expect(code({ audience: 'customer', categories: ['hair'] })).toBe('CATEGORY_INVALID');
    expect(code({ audience: 'owner', categories: ['skin'] })).toBe('CATEGORY_INVALID');
  });

  it('특정 계정들은 id 모양을 보고 같은 계정은 한 번만 넣으며, 고르면 지역·업종을 같이 고를 수 없다', () => {
    const ok = input({ accountIds: [ACCOUNT, OTHER, ACCOUNT] });
    expect(ok.ok && ok.data.accountIds).toEqual([ACCOUNT, OTHER]);
    for (const accountIds of [['not-a-uuid'], [ACCOUNT, 'not-a-uuid'], [ACCOUNT, 1], ACCOUNT, {}]) {
      expect(code({ accountIds })).toBe('ACCOUNT_NOT_FOUND');
    }
    expect(code({ accountIds: [ACCOUNT], regionCodes: [SANGNOK] })).toBe('ACCOUNT_WITH_FILTER');
    expect(code({ audience: 'owner', accountIds: [ACCOUNT], categories: ['hair'] })).toBe(
      'ACCOUNT_WITH_FILTER',
    );
  });

  it('아무도 고르지 않은 빈 목록은 받지 않는다. 고른 계정이 없다는 값(null·없음)만 조건에 맞는 모두다', () => {
    expect(code({ accountIds: [] })).toBe('ACCOUNTS_REQUIRED');
    for (const accountIds of [null, undefined]) {
      const ok = input({ accountIds });
      expect(ok.ok && ok.data.accountIds).toBeNull();
    }
  });

  it(`한 번에 ${TARGET_NOTIFY_ACCOUNTS_MAX}명까지 고르고, 회원 목록에 보이는 줄은 모두 고를 수 있다`, () => {
    const ids = (count: number) =>
      Array.from(
        { length: count },
        (_, i) => `11111111-2222-4333-8444-${String(i).padStart(12, '0')}`,
      );
    expect(code({ accountIds: ids(TARGET_NOTIFY_ACCOUNTS_MAX) })).toBe('OK');
    expect(code({ accountIds: ids(TARGET_NOTIFY_ACCOUNTS_MAX + 1) })).toBe('TOO_MANY_ACCOUNTS');
    expect(ADMIN_LIST_LIMIT).toBeLessThanOrEqual(TARGET_NOTIFY_ACCOUNTS_MAX);
  });

  it(`제목은 앞뒤 공백을 빼고 1~${TARGET_NOTIFY_TITLE_MAX}자, 본문은 1~${TARGET_NOTIFY_BODY_MAX}자(글자 수는 이모지도 한 글자)`, () => {
    const trimmed = input({ title: '  주말 특가  ', body: ' 본문 ' });
    expect(trimmed.ok && [trimmed.data.title, trimmed.data.body]).toEqual(['주말 특가', '본문']);
    expect(code({ title: '   ' })).toBe('TITLE_REQUIRED');
    expect(code({ title: '가'.repeat(TARGET_NOTIFY_TITLE_MAX) })).toBe('OK');
    expect(code({ title: '가'.repeat(TARGET_NOTIFY_TITLE_MAX + 1) })).toBe('TITLE_TOO_LONG');
    expect(code({ title: '🎉'.repeat(TARGET_NOTIFY_TITLE_MAX) })).toBe('OK');
    expect(code({ body: '' })).toBe('BODY_REQUIRED');
    expect(code({ body: '나'.repeat(TARGET_NOTIFY_BODY_MAX) })).toBe('OK');
    expect(code({ body: '나'.repeat(TARGET_NOTIFY_BODY_MAX + 1) })).toBe('BODY_TOO_LONG');
  });

  it(`누르면 열 주소는 비우거나 /로 시작하는 투리 안 주소(${TARGET_NOTIFY_URL_MAX}자까지)만 받는다`, () => {
    const empty = input({ url: '  ' });
    expect(empty.ok && empty.data.url).toBeNull();
    const path = input({ url: ' /home?region=41271 ' });
    expect(path.ok && path.data.url).toBe('/home?region=41271');
    expect(code({ url: '/' + 'a'.repeat(TARGET_NOTIFY_URL_MAX - 1) })).toBe('OK');
    expect(code({ url: '/' + 'a'.repeat(TARGET_NOTIFY_URL_MAX) })).toBe('URL_INVALID');
    for (const url of ['https://toori.kr', '//evil.example', '/\\evil.example', 'home', '/a b']) {
      expect(code({ url })).toBe('URL_INVALID');
    }
  });

  it('받을 사람 조건만 볼 때는 제목·본문이 없어도 된다', () => {
    const filter = checkTargetFilter({ audience: 'owner', kind: 'info', categories: ['hair'] });
    expect(filter).toEqual({
      ok: true,
      data: {
        audience: 'owner',
        accountIds: null,
        kind: 'info',
        regionCodes: [],
        categories: ['hair'],
      },
    });
  });
});

function checked(patch: Record<string, unknown>): TargetNotifyInput {
  const result = input(patch);
  if (!result.ok) throw new Error(result.code);
  return result.data;
}

describe('보내는 문구와 기록', () => {
  it('광고성이면 제목 앞에 "(광고) ", 본문 끝에 알림 끄는 방법을 붙이고, 정보성은 그대로다', () => {
    expect(targetNotifyMessage(checked({ kind: 'ad' }))).toEqual({
      title: '(광고) 주말 특가 모음',
      body: `이번 주말 빈 시간을 할인해요\n${AD_OPT_OUT_TEXT}`,
      url: '/notifications',
    });
    expect(targetNotifyMessage(checked({ kind: 'info', url: '/home' }))).toEqual({
      title: '주말 특가 모음',
      body: '이번 주말 빈 시간을 할인해요',
      url: '/home',
    });
    expect(AD_OPT_OUT_TEXT).toBe('알림 끄기: 내 정보 > 알림 설정');
  });

  it('주소를 비우면 받는 사람의 알림함을 연다', () => {
    expect(targetInboxHref('customer')).toBe('/notifications');
    expect(targetInboxHref('owner')).toBe('/owner/notifications');
    expect(targetNotifyMessage(checked({ audience: 'owner' })).url).toBe('/owner/notifications');
  });

  it('알림 키는 보내기·계정 종류·로그인마다 다르다(같은 보내기에서 한 사람에게 한 번만)', () => {
    expect(targetNotifyDedupeKey('send-1', 'customer', 'user-1')).toBe(
      'admin.target_notify:send-1:customer:user-1',
    );
    expect(targetNotifyDedupeKey('send-1', 'owner', 'user-1')).not.toBe(
      targetNotifyDedupeKey('send-1', 'customer', 'user-1'),
    );
  });

  it('운영자 기록에는 대상 조건·종류·받은 수·제목을 남긴다', () => {
    expect(targetNotifyMemo(checked({ kind: 'ad', regionCodes: [SANGNOK, DANWON] }), 1234)).toBe(
      '고객, 안산시 상록구·안산시 단원구, 광고성, 받은 1,234명: 주말 특가 모음',
    );
    expect(targetNotifyMemo(checked({}), 3)).toBe(
      '고객, 모든 지역, 정보성, 받은 3명: 주말 특가 모음',
    );
    expect(targetNotifyMemo(checked({ audience: 'owner', categories: ['hair'] }), 2)).toBe(
      '원장님, 모든 지역, 미용실, 정보성, 받은 2명: 주말 특가 모음',
    );
    expect(targetNotifyMemo(checked({ audience: 'owner' }), 2)).toBe(
      '원장님, 모든 지역, 모든 업종, 정보성, 받은 2명: 주말 특가 모음',
    );
    expect(targetNotifyMemo(checked({ accountIds: [ACCOUNT] }), 1)).toBe(
      '고객 1명 지정, 정보성, 받은 1명: 주말 특가 모음',
    );
    // 고른 수와 받은 수를 따로 적는다(광고성에 동의하지 않은 사람은 빠진다)
    expect(targetNotifyMemo(checked({ kind: 'ad', accountIds: [ACCOUNT, OTHER] }), 1)).toBe(
      '고객 2명 지정, 광고성, 받은 1명: 주말 특가 모음',
    );
  });
});
