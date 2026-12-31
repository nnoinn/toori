// 관심 동네 읽기·바꾸기 (C-601, 연결 #12 #131). 고객 계정만, 동네 고르기 목록(REGIONS)의 동네만 받는지 본다.
// 로그인·DB는 가짜로 바꿔서 DB 없이 돈다. 실제 저장은 interest-store.db.test.ts가 본다.

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { REGIONS } from '@/features/map/regions';
import { fail, ok } from '@/lib/result';
import { INTEREST_AREA_MAX } from '@/server/policy/notifications';

const state = vi.hoisted(() => ({
  auth: null as unknown,
  stored: [] as string[],
  replaced: [] as { tx: unknown; customerId: string; codes: readonly string[] }[],
  /** 저장하는 사이 탈퇴했는지 */
  withdrawn: false,
  /** 잠그고, 읽고, 바꾼 순서 */
  steps: [] as string[],
}));

vi.mock('@/db', () => ({
  getDb: () => ({ transaction: (run: (tx: string) => unknown) => run('tx') }),
}));
vi.mock('@/server/auth', () => ({
  AUTH_ERRORS: { NO_CUSTOMER_ACCOUNT: '약관 동의 후 이용할 수 있어요' },
  requireCustomer: async () => state.auth,
}));
vi.mock('@/server/auth/account-store', () => ({
  lockCustomerAccount: async (tx: unknown, userId: string) => {
    state.steps.push(`${tx} 잠금 ${userId}`);
    return state.withdrawn ? null : { customerId: 'customer-1' };
  },
}));
vi.mock('./interest-store', () => ({
  readInterestAreas: async (db: unknown, customerId: string) => {
    if (db === 'tx') state.steps.push(`tx 읽기 ${customerId}`);
    return state.stored;
  },
  replaceInterestAreas: async (tx: unknown, customerId: string, codes: readonly string[]) => {
    state.steps.push(`${tx} 바꾸기 ${customerId}`);
    state.replaced.push({ tx, customerId, codes });
    state.stored = [...codes];
  },
}));

const { changeInterestArea, getInterestAreas, setInterestAreas } = await import('./interest-areas');

const SANGNOK = '41271';
const DANWON = '41273';

beforeEach(() => {
  state.auth = ok({ userId: 'user-1', customerId: 'customer-1' });
  state.stored = [];
  state.replaced = [];
  state.withdrawn = false;
  state.steps = [];
});

describe('관심 동네', () => {
  it('저장된 동네를 동네 고르기 목록 순서로 돌려준다', async () => {
    state.stored = [DANWON, SANGNOK];
    expect(await getInterestAreas()).toEqual(ok({ sigunguCodes: [SANGNOK, DANWON] }));
  });

  it('고른 목록으로 바꾸고(겹침은 하나로), 바꾼 목록을 돌려준다', async () => {
    expect(await setInterestAreas([DANWON, DANWON, SANGNOK])).toEqual(
      ok({ sigunguCodes: [SANGNOK, DANWON] }),
    );
    expect(state.replaced).toEqual([
      { tx: 'tx', customerId: 'customer-1', codes: [SANGNOK, DANWON] },
    ]);
    // 두 탭에서 고른 목록이 섞이지 않게 고객 계정을 잠그고 바꾼다(#1127)
    expect(state.steps).toEqual(['tx 잠금 user-1', 'tx 바꾸기 customer-1']);
  });

  it('저장하는 사이 탈퇴했으면 바꾸지 않고 NO_CUSTOMER_ACCOUNT(#1127)', async () => {
    state.withdrawn = true;
    const noAccount = fail('NO_CUSTOMER_ACCOUNT', '약관 동의 후 이용할 수 있어요');
    expect(await setInterestAreas([SANGNOK])).toEqual(noAccount);
    expect(await changeInterestArea(SANGNOK, true)).toEqual(noAccount);
    expect(state.replaced).toEqual([]);
  });

  it('빈 목록이면 모두 지운다', async () => {
    expect(await setInterestAreas([])).toEqual(ok({ sigunguCodes: [] }));
    expect(state.replaced[0].codes).toEqual([]);
  });

  it('목록에 없는 동네가 하나라도 있으면 INVALID_REGION이고 바꾸지 않는다', async () => {
    // 동네 목록이 전국 시·군·구라(#200) 목록에 없는 코드로 본다
    expect(await setInterestAreas([SANGNOK, '99999'])).toEqual(
      fail('INVALID_REGION', '고를 수 없는 동네예요'),
    );
    expect(state.replaced).toEqual([]);
  });

  it('50곳까지 고를 수 있고, 51번째를 고르면 몇 곳까지인지 알려 주고 바꾸지 않는다(#1127)', async () => {
    expect(INTEREST_AREA_MAX).toBe(50);
    const codes = REGIONS.map((region) => region.code);
    const full = codes.slice(0, 50);
    expect(await setInterestAreas(full)).toEqual(ok({ sigunguCodes: full }));
    // 같은 동네가 두 번 들어 있으면 한 곳으로 센다
    expect(await setInterestAreas([...full, full[0]])).toEqual(ok({ sigunguCodes: full }));
    expect(state.replaced).toHaveLength(2);

    const tooMany = fail('TOO_MANY_AREAS', '관심 동네는 50곳까지 고를 수 있어요');
    expect(await setInterestAreas(codes.slice(0, 51))).toEqual(tooMany);
    // 동네 목록을 모두 골라도 같은 안내다
    expect(await setInterestAreas(codes)).toEqual(tooMany);
    expect(state.replaced).toHaveLength(2);
    expect(state.stored).toEqual(full);
  });

  it('모양이 틀리거나 동네 목록보다 길면 INVALID_INPUT이고 바꾸지 않는다', async () => {
    const tooLong = Array.from({ length: REGIONS.length + 1 }, () => SANGNOK);
    for (const input of ['41271' as never, tooLong]) {
      const result = await setInterestAreas(input);
      expect(result.ok === false && result.error.code).toBe('INVALID_INPUT');
    }
    expect(state.replaced).toEqual([]);
  });

  it('고객 계정이 아니면 그 실패를 그대로 돌려준다', async () => {
    state.auth = fail('WRONG_MODE', '고객 계정으로 바꿔서 이용해 주세요');
    expect(await getInterestAreas()).toEqual(state.auth);
    expect(await setInterestAreas([SANGNOK])).toEqual(state.auth);
    expect(await changeInterestArea(SANGNOK, true)).toEqual(state.auth);
    expect(state.replaced).toEqual([]);
  });
});

describe('관심 동네 하나 더하고 빼기 (#1127)', () => {
  it('고객 계정을 잠근 뒤 저장된 목록을 읽고, 그 동네 하나만 더하거나 뺀다', async () => {
    state.stored = [DANWON];
    expect(await changeInterestArea(SANGNOK, true)).toEqual(
      ok({ sigunguCodes: [SANGNOK, DANWON] }),
    );
    expect(state.steps).toEqual(['tx 잠금 user-1', 'tx 읽기 customer-1', 'tx 바꾸기 customer-1']);
    expect(await changeInterestArea(DANWON, false)).toEqual(ok({ sigunguCodes: [SANGNOK] }));
    expect(state.stored).toEqual([SANGNOK]);
  });

  it('이미 고른 동네를 더하거나 고르지 않은 동네를 빼도 성공이고 목록은 그대로다', async () => {
    state.stored = [SANGNOK];
    expect(await changeInterestArea(SANGNOK, true)).toEqual(ok({ sigunguCodes: [SANGNOK] }));
    expect(await changeInterestArea(DANWON, false)).toEqual(ok({ sigunguCodes: [SANGNOK] }));
    expect(state.stored).toEqual([SANGNOK]);
  });

  it('50곳을 골랐으면 더하지 않고 알려 주고, 빼는 것은 된다', async () => {
    const codes = REGIONS.map((region) => region.code);
    const full = codes.slice(0, INTEREST_AREA_MAX);
    state.stored = full.slice(1);
    expect(await changeInterestArea(full[0], true)).toEqual(ok({ sigunguCodes: full }));
    expect(await changeInterestArea(codes[INTEREST_AREA_MAX], true)).toEqual(
      fail('TOO_MANY_AREAS', '관심 동네는 50곳까지 고를 수 있어요'),
    );
    // 이미 고른 동네는 50곳이 찼어도 그대로 성공
    expect(await changeInterestArea(full[0], true)).toEqual(ok({ sigunguCodes: full }));
    expect(state.stored).toEqual(full);
    expect(await changeInterestArea(full[0], false)).toEqual(ok({ sigunguCodes: full.slice(1) }));
  });

  it('동네 목록에 없는 동네는 INVALID_REGION, 모양이 틀리면 INVALID_INPUT이고 바꾸지 않는다', async () => {
    expect(await changeInterestArea('99999', true)).toEqual(
      fail('INVALID_REGION', '고를 수 없는 동네예요'),
    );
    for (const [code, picked] of [
      [41271, true],
      [SANGNOK, 'yes'],
    ]) {
      const result = await changeInterestArea(code as never, picked as never);
      expect(result.ok === false && result.error.code).toBe('INVALID_INPUT');
    }
    expect(state.steps).toEqual([]);
  });
});
