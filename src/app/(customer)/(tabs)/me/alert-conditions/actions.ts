'use server';

// 조건 알림 저장·지우기 (C-604). 저장은 강규민님 함수(@/server/notifications/alert-conditions, #750)가 하고, 여기서는 그 뒤 화면을
// 새로 읽게 한다(refresh). 새로 읽지 않으면 뒤로 가기로 돌아온 내 정보에 예전 조건 수가 보인다(#1012)

import { refresh } from 'next/cache';

import type { Result } from '@/lib/result';
import {
  createAlertCondition,
  deleteAlertCondition,
  updateAlertCondition,
} from '@/server/notifications/alert-conditions';

import type { AlertConditionValues } from './alert-condition-rules';

/** 다른 탭이나 기기에서 목록이 이미 바뀌었을 때의 실패. 이 화면의 목록도 새로 읽는다 */
const LIST_CHANGED_CODES = ['CONDITION_NOT_FOUND', 'TOO_MANY_CONDITIONS'];

function refreshList(result: Result<unknown>) {
  if (result.ok || LIST_CHANGED_CODES.includes(result.error.code)) refresh();
}

/** 조건을 저장하고 저장된 조건을 돌려준다. conditionId가 null이면 새로 만든다 */
export async function saveAlertCondition(conditionId: string | null, values: AlertConditionValues) {
  const result =
    conditionId === null
      ? await createAlertCondition(values)
      : await updateAlertCondition(conditionId, values);
  refreshList(result);
  return result;
}

/** 조건을 지운다 */
export async function removeAlertCondition(conditionId: string) {
  const result = await deleteAlertCondition(conditionId);
  refreshList(result);
  return result;
}
