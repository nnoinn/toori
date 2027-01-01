'use server';

// 입점 승인·반려 (A-101)와 승인 뒤 사업자 정보 수정(#50 4장). 상세 화면의 버튼(review-actions.tsx, business-edit.tsx)이 부른다.
// 처리는 #105의 approveShop·rejectShop(관리자 확인, 승인 대기일 때만, 운영자 작업 기록)이 하고,
// 여기서는 성공하면 운영자 화면(목록·첫 화면의 대기 수·상세)을 새로 읽게 한다.

import { revalidatePath } from 'next/cache';

import type { Result } from '@/lib/result';
import {
  type AdminBusinessInput,
  type UpdateBusinessInfoResponse,
  updateShopBusinessInfo,
} from '@/server/shops/business-info';
import { approveShop, rejectShop } from '@/server/shops/review';
import type { SeenBusinessValues, SeenShopValues } from '@/server/shops/seen-values-rules';

/** seen은 심사 화면을 연 때의 값이다. 그사이 바뀌었으면 처리하지 않고 CHANGED_MEANWHILE(AIREVIEW-14) */
export async function approveShopAction(
  shopId: string,
  seen: SeenShopValues,
): Promise<Result<null>> {
  const result = await approveShop(shopId, seen);
  if (result.ok) revalidatePath('/admin', 'layout');
  return result;
}

export async function rejectShopAction(
  shopId: string,
  reason: string,
  seen: SeenShopValues,
  options: { deleteDoc?: boolean } = {},
): Promise<Result<null>> {
  const result = await rejectShop(shopId, reason, seen, options);
  if (result.ok) revalidatePath('/admin', 'layout');
  return result;
}

/**
 * 승인된 샵의 사업자 정보 수정(#50 4장, W18). 성공하면 상세를 새로 읽게 한다.
 * seen은 수정 창을 연 때의 값이다. 그사이 바뀌었으면 저장하지 않고 CHANGED_MEANWHILE(OPS-59)
 */
export async function updateBusinessInfoAction(
  shopId: string,
  input: AdminBusinessInput,
  seen: SeenBusinessValues,
): Promise<UpdateBusinessInfoResponse> {
  const result = await updateShopBusinessInfo(shopId, input, seen);
  if (result.ok) revalidatePath('/admin', 'layout');
  return result;
}
