'use server';

// 관심 동네 읽기·바꾸기 (C-601 화면 정찬형 J14, 연결 #12 #131). 화면에서는 '@/server/notifications/interest-areas'에서 가져온다.
// 동네는 정찬형님 동네 고르기 목록(REGIONS, src/features/map/regions.ts)에 있는 것만 받는다.
// 관심 동네·관심 샵 새 매물 알림 동의(interest_alert)는 저장 조건이 아니고 알림을 보낼 때 본다(동의 저장은 setOptionalConsent, #47 5장, #267).

import { z } from 'zod';

import { getDb } from '@/db';
import { REGIONS } from '@/features/map/regions';
import { fail, ok, type Result } from '@/lib/result';
import { AUTH_ERRORS, requireCustomer } from '@/server/auth';
import { lockCustomerAccount } from '@/server/auth/account-store';
import { INTEREST_AREA_MAX } from '@/server/policy/notifications';

import { NOTIFICATION_ERRORS } from './errors';
import { readInterestAreas, replaceInterestAreas } from './interest-store';

const REGION_CODES = REGIONS.map((region) => region.code);

const invalidRegion = () => fail('INVALID_REGION', NOTIFICATION_ERRORS.INVALID_REGION);
const tooManyAreas = () => fail('TOO_MANY_AREAS', NOTIFICATION_ERRORS.TOO_MANY_AREAS);
/** 저장하는 사이 다른 탭에서 탈퇴했다 */
const noAccount = () => fail('NO_CUSTOMER_ACCOUNT', AUTH_ERRORS.NO_CUSTOMER_ACCOUNT);

/** 동네 고르기 목록 순서로 정렬하고 겹침을 없앤다 */
function inRegionOrder(codes: readonly string[]): string[] {
  return REGION_CODES.filter((code) => codes.includes(code));
}

/** 내 관심 동네(시·군·구 코드) */
export async function getInterestAreas(): Promise<Result<{ sigunguCodes: string[] }>> {
  const auth = await requireCustomer();
  if (!auth.ok) return auth;
  const stored = await readInterestAreas(getDb(), auth.data.customerId);
  return ok({ sigunguCodes: inRegionOrder(stored) });
}

// 동네 목록보다 길면 화면에서 고른 것이 아니다. 고를 수 있는 수(INTEREST_AREA_MAX)는 겹침을 없앤 뒤에 따로 알려 준다
const codesSchema = z.array(z.string().max(10)).max(REGION_CODES.length);

/**
 * 관심 동네를 고른 목록으로 바꾼다. 빈 목록이면 모두 지우고, INTEREST_AREA_MAX곳이 넘으면 바꾸지 않는다.
 * 넘긴 목록에 없는 동네는 지운다. 동네 하나만 더하거나 뺄 때는 다른 탭에서 고른 동네가 지워지지 않게 changeInterestArea를 쓴다
 */
export async function setInterestAreas(
  sigunguCodes: string[],
): Promise<Result<{ sigunguCodes: string[] }>> {
  const auth = await requireCustomer();
  if (!auth.ok) return auth;
  const parsed = codesSchema.safeParse(sigunguCodes);
  if (!parsed.success) return fail('INVALID_INPUT', NOTIFICATION_ERRORS.INVALID_INPUT);
  if (parsed.data.some((code) => !REGION_CODES.includes(code))) return invalidRegion();

  const codes = inRegionOrder(parsed.data);
  if (codes.length > INTEREST_AREA_MAX) return tooManyAreas();
  return getDb().transaction(async (tx) => {
    // 두 탭에서 고른 목록이 섞여 INTEREST_AREA_MAX곳을 넘지 않게 고객 계정을 잠그고 바꾼다
    const account = await lockCustomerAccount(tx, auth.data.userId);
    if (!account) return noAccount();
    await replaceInterestAreas(tx, account.customerId, codes);
    return ok({ sigunguCodes: codes });
  });
}

const changeSchema = z.object({ sigunguCode: z.string().max(10), picked: z.boolean() });

/**
 * 동네(시·군·구) 하나를 내 관심 동네에 더하거나(picked) 빼고, 저장된 목록을 돌려준다(#1127).
 * 고객 계정을 잠근 뒤 지금 목록을 읽고 바꾸므로, 두 탭에서 같은 순간에 눌러도 둘 다 남는다. 이미 그 상태면 그대로 성공
 */
export async function changeInterestArea(
  sigunguCode: string,
  picked: boolean,
): Promise<Result<{ sigunguCodes: string[] }>> {
  const auth = await requireCustomer();
  if (!auth.ok) return auth;
  const parsed = changeSchema.safeParse({ sigunguCode, picked });
  if (!parsed.success) return fail('INVALID_INPUT', NOTIFICATION_ERRORS.INVALID_INPUT);
  const { sigunguCode: code } = parsed.data;
  if (!REGION_CODES.includes(code)) return invalidRegion();

  return getDb().transaction(async (tx) => {
    const account = await lockCustomerAccount(tx, auth.data.userId);
    if (!account) return noAccount();
    const stored = await readInterestAreas(tx, account.customerId);
    const codes = inRegionOrder(
      parsed.data.picked ? [...stored, code] : stored.filter((area) => area !== code),
    );
    if (parsed.data.picked && codes.length > INTEREST_AREA_MAX) return tooManyAreas();
    await replaceInterestAreas(tx, account.customerId, codes);
    return ok({ sigunguCodes: codes });
  });
}
