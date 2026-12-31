'use server';

// 관심 동네와 선택 동의를 바꾸는 서버 함수 (C-601, C-603). 내 정보, 매물 목록의 관심 동네 상자, [팔로우] 버튼, 조건 알림이 같이 쓴다.
// 저장은 강규민님 함수(changeInterestArea #1181, setOptionalConsent #267)가 하고, 여기서는 저장한 뒤 화면을 새로 읽게 한다(refresh).
// 새로 읽지 않으면 뒤로 가기로 돌아온 내 정보에 예전 동네와 꺼진 스위치가 보인다(#1012)

import { refresh } from 'next/cache';

import type { Result } from '@/lib/result';
import type { OptionalConsentType } from '@/server/auth';
import { setOptionalConsent } from '@/server/auth/customer-account';
import { changeInterestArea } from '@/server/notifications/interest-areas';

/**
 * 동네(시·군·구) 하나를 내 관심 동네에 더하거나(picked) 빼고, 저장된 목록을 돌려준다.
 * 화면이 아는 목록을 통째로 저장하지 않는다. 다른 탭이나 기기에서 같은 순간에 고른 동네도 둘 다 남는다(#1127)
 */
export async function pickInterestArea(
  sigunguCode: string,
  picked: boolean,
): Promise<Result<{ sigunguCodes: string[] }>> {
  const saved = await changeInterestArea(sigunguCode, picked);
  if (saved.ok) refresh();
  return saved;
}

/** 선택 동의 하나를 켜거나 끄고, 저장된 동의 상태를 돌려준다 */
export async function changeOptionalConsent(type: OptionalConsentType, agree: boolean) {
  const result = await setOptionalConsent(type, agree);
  if (result.ok) refresh();
  return result;
}
