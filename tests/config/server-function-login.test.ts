// 화면이 부르는 서버 함수는 스스로 로그인을 확인한다(AUTH-35, #1224).
// src/proxy.ts는 버튼이 서버 함수를 부른 요청을 로그인 화면으로 돌려보내지 않으므로, 막는 것은 함수의 require…()뿐이다.
// 로그인하지 않은 채 서버 함수를 모두 불러 보고, DB·저장소·바깥 서비스를 건드리지 않고 로그인하라는 실패(UNAUTHENTICATED)로 끝나는지 본다.
// 새 함수가 여기서 걸리면 입력을 보기 전에 require…()를 부른다. 누구나 써도 되는 함수면 OPEN에 이유와 함께 적는다

import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));

type Entry = readonly [file: string, name: string, why: string];

/** 로그인하지 않아도 쓰는 함수: 파일, 이름, 이유 */
const OPEN: readonly Entry[] = [
  ['src/app/(customer)/(tabs)/recent/actions.ts', 'loadRecentItems', '공개 매물의 지금 상태'],
  ['src/app/(customer)/(tabs)/shops/[shopId]/actions.ts', 'loadShopSlots', '공개 매물 목록'],
  ['src/app/(customer)/(tabs)/slots/[slotId]/actions.ts', 'checkSlotHold', '매물이 풀렸는지만'],
  [
    'src/app/(customer)/(tabs)/windows/[windowId]/actions.ts',
    'checkWindowHolds',
    '매물이 풀렸는지만',
  ],
  ['src/app/coming-soon/actions.ts', 'enterWithTeamCode', '팀 접속 코드 입력(#303)'],
  [
    'src/app/dev/login/actions.ts',
    'signInWithSampleAccount',
    '샘플 계정 로그인. 운영에서는 닫힌다(AUTH-24)',
  ],
  ['src/features/designer-profile/actions.ts', 'loadDesignerSlots', '공개 매물 목록'],
  ['src/features/map/location-actions.ts', 'selectRegion', '고른 동네를 쿠키에 둔다'],
  [
    'src/features/map/location-actions.ts',
    'saveMyLocation',
    '내 위치를 쿠키에 둔다. 이용 기록만 남긴다',
  ],
  ['src/features/map/slot-list/actions.ts', 'loadHomeMap', '공개 매물 지도'],
  ['src/features/map/slot-list/actions.ts', 'loadHomeSlots', '공개 매물 목록'],
  ['src/features/map/slot-list/actions.ts', 'loadRegionSlots', '공개 매물 목록'],
  ['src/features/map/slot-list/actions.ts', 'countFilteredSlots', '공개 매물 수'],
  ['src/server/ads/actions.ts', 'recordAdImpressions', '광고가 보인 횟수만 센다'],
  ['src/server/auth/session.ts', 'signInWithProvider', '로그인하기'],
  ['src/server/auth/session.ts', 'signOut', '로그아웃하기'],
  [
    'src/server/members/invites.ts',
    'readShopInvite',
    '초대 링크를 가진 사람에게 로그인 전에도 샵 이름을 보여 준다(MEMBER-02)',
  ],
];

/** 로그인하지 않았으면 오류 대신 빈 답을 주는 함수: 파일, 이름, 빈 답 */
const EMPTY: readonly (readonly [file: string, name: string, answer: unknown])[] = [
  [
    'src/app/(customer)/(tabs)/home/favorites/actions.ts',
    'loadInterestIds',
    { ok: true, data: { slotIds: [], windowIds: [] } },
  ],
  ['src/app/admin/users/pick-actions.ts', 'pickAllUsers', null],
  ['src/server/auth/customer-account.ts', 'takeConsentNotices', { ok: true, data: [] }],
  ['src/server/auth/customer-account.ts', 'takeMarketingConsentNotice', { ok: true, data: null }],
  ['src/server/notifications/inbox.ts', 'countMyUnreadNotifications', { ok: true, data: null }],
  ['src/server/payments/checkout.ts', 'getMyActiveHold', { ok: true, data: null }],
  ['src/server/ratings/actions.ts', 'getRatingPrompt', null],
];

/** 입력을 먼저 보는 함수에 넣을 맞는 입력. 넣지 않으면 로그인을 보기 전에 INVALID_INPUT으로 끝난다 */
const INPUTS: readonly (readonly [file: string, name: string, args: readonly unknown[]])[] = [
  ['src/server/auth/session.ts', 'switchAccountMode', ['owner']],
  ['src/server/notifications/inbox.ts', 'markNotificationsRead', [{ all: true }, 'owner']],
  [
    'src/server/notifications/inbox.ts',
    'listMyNotificationsSince',
    ['2026-12-31T00:00:00.000Z', 'owner'],
  ],
];

/** 넣을 입력이 길어서 그 함수의 테스트가 따로 보는 함수: 파일, 이름, 테스트 파일 */
const ELSEWHERE: readonly (readonly [file: string, name: string, test: string])[] = [
  [
    'src/server/auth/customer-account.ts',
    'createCustomerAccount',
    'src/server/auth/customer-account.test.ts',
  ],
  [
    'src/server/auth/owner-account.ts',
    'createOwnerAccount',
    'src/server/auth/owner-account.test.ts',
  ],
];

const find = <T extends readonly [string, string, ...unknown[]]>(
  list: readonly T[],
  file: string,
  name: string,
) => list.find((entry) => entry[0] === file && entry[1] === name);

const touched = vi.hoisted(() => [] as string[]);
/** 부르면 건드린 것으로 적고 멈춘다 */
const forbidden = vi.hoisted(() => (what: string) => () => {
  touched.push(what);
  throw new Error(`로그인을 확인하기 전에 ${what} 사용`);
});

vi.mock('@/server/auth/current-account', async (original) => ({
  ...(await original<object>()),
  getCurrentAccount: async () => null,
  getCheckedAccount: async () => null,
  checkCurrentAccount: async () => ({ account: null, unchecked: false }),
  getSessionUser: async () => null,
  checkSessionUser: async () => ({ user: null, unchecked: false }),
}));
vi.mock('@/db', () => ({ getDb: forbidden('DB') }));
vi.mock('@/server/supabase/admin', () => ({ createSupabaseAdminClient: forbidden('저장소') }));
vi.mock('@/server/supabase/server', async (original) => ({
  ...(await original<object>()),
  createSupabaseServerClient: forbidden('로그인 서버'),
}));
vi.mock('@/lib/request-time', () => ({ getRequestNow: async () => new Date() }));
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: () => undefined,
    getAll: () => [],
    set: () => {},
    delete: () => {},
  }),
  headers: async () => new Headers(),
}));

const files = readdirSync(path.join(ROOT, 'src'), { recursive: true, encoding: 'utf8' })
  .map((name) => path.posix.join('src', name.split(path.sep).join('/')))
  .filter((name) => /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name))
  .filter((name) => /^['"]use server['"]/m.test(readFileSync(path.join(ROOT, name), 'utf8')))
  .sort();

type ServerFunction = (...args: unknown[]) => Promise<unknown>;

async function functionsIn(file: string): Promise<[string, ServerFunction][]> {
  const loaded = (await import(pathToFileURL(path.join(ROOT, file)).href)) as object;
  return Object.entries(loaded).filter(([, value]) => typeof value === 'function');
}

beforeEach(() => {
  touched.length = 0;
  vi.stubGlobal('fetch', forbidden('바깥 서비스'));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('로그인하지 않은 채 서버 함수를 부르면', () => {
  it.each(files)('아무것도 읽거나 바꾸지 않고 멈춘다: %s', async (file) => {
    const functions = await functionsIn(file);
    expect(functions.length).toBeGreaterThan(0);
    for (const [name, call] of functions) {
      if (find(OPEN, file, name) || find(ELSEWHERE, file, name)) continue;
      const empty = find(EMPTY, file, name);
      const answer = await call(...(find(INPUTS, file, name)?.[2] ?? []));
      if (empty) expect(answer, name).toEqual(empty[2]);
      else expect(answer, name).toMatchObject({ ok: false, error: { code: 'UNAUTHENTICATED' } });
      expect(touched, name).toEqual([]);
    }
  });
});

it('위 목록에 적은 함수는 모두 지금도 있다', async () => {
  for (const [file, name] of [...OPEN, ...EMPTY, ...INPUTS, ...ELSEWHERE]) {
    const names = files.includes(file) ? (await functionsIn(file)).map(([found]) => found) : [];
    expect(names, `${file} ${name}`).toContain(name);
  }
  for (const [, name, test] of ELSEWHERE) {
    const text = readFileSync(path.join(ROOT, test), 'utf8');
    expect(text.includes("it('로그인하지 않았으면 UNAUTHENTICATED'"), name).toBe(true);
  }
});
