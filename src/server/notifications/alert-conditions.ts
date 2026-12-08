'use server';

// 조건 알림(빈자리 알림) 저장·읽기 (C-604, 연결 26 #750). 화면(정찬형 /me/alert-conditions)은 여기서 가져온다. 고객 계정만.
// 조건 알림은 관심 알림 동의(interest_alert)를 그대로 쓴다. 동의는 저장 조건이 아니고 보낼 때 본다(#750 1장).
// '밤 9시~아침 8시에도 받기'는 setOptionalConsent('night_alert', agree)(@/server/auth/customer-account)로 켜고 끈다.
// 실패는 로컬에서 DEV_FAKE_ALERT_CONDITIONS_FAILURE로 흉내 낼 수 있다(alert-conditions-fake.ts).

import { getDb } from '@/db';
import { fail, ok, type Result } from '@/lib/result';
import { isUuid } from '@/lib/uuid';
import { AUTH_ERRORS, requireCustomer } from '@/server/auth';
import { ALERT_CONDITION_MAX } from '@/server/policy';

import type { AlertCondition, AlertConditionInput } from './alert-condition-rules';
import { parseAlertConditionInput } from './alert-condition-rules';
import {
  deleteAlertConditionRow,
  insertAlertCondition,
  readAlertConditions,
  updateAlertConditionRow,
} from './alert-condition-store';
import { fakeAlertConditionFailure } from './alert-conditions-fake';
import { ALERT_CONDITION_ERRORS } from './errors';

export type { AlertCondition, AlertConditionInput, AlertTimeRange } from './alert-condition-rules';

const notFound = () => fail('CONDITION_NOT_FOUND', ALERT_CONDITION_ERRORS.CONDITION_NOT_FOUND);

/** 내 조건 알림(만든 순서)과 한 사람이 만들 수 있는 개수 */
export async function getAlertConditions(): Promise<
  Result<{ conditions: AlertCondition[]; maxCount: number }>
> {
  const auth = await requireCustomer();
  if (!auth.ok) return auth;
  const conditions = await readAlertConditions(getDb(), auth.data.customerId);
  return ok({ conditions, maxCount: ALERT_CONDITION_MAX });
}

/** 조건 알림을 하나 만든다. 이미 ALERT_CONDITION_MAX개면 TOO_MANY_CONDITIONS */
export async function createAlertCondition(
  input: AlertConditionInput,
): Promise<Result<AlertCondition>> {
  const auth = await requireCustomer();
  if (!auth.ok) return auth;
  const switched = fakeAlertConditionFailure('createAlertCondition');
  if (switched) return switched;
  const parsed = parseAlertConditionInput(input);
  if (!parsed.ok) return parsed;

  const outcome = await getDb().transaction((tx) =>
    insertAlertCondition(tx, auth.data.customerId, parsed.data, ALERT_CONDITION_MAX),
  );
  if (outcome.ok) return ok(outcome.condition);
  if (outcome.code === 'TOO_MANY_CONDITIONS') {
    return fail('TOO_MANY_CONDITIONS', ALERT_CONDITION_ERRORS.TOO_MANY_CONDITIONS);
  }
  return fail('NO_CUSTOMER_ACCOUNT', AUTH_ERRORS.NO_CUSTOMER_ACCOUNT);
}

/** 내 조건 알림 하나를 고친다. 없거나 남의 조건이면 CONDITION_NOT_FOUND */
export async function updateAlertCondition(
  conditionId: string,
  input: AlertConditionInput,
): Promise<Result<AlertCondition>> {
  const auth = await requireCustomer();
  if (!auth.ok) return auth;
  const switched = fakeAlertConditionFailure('updateAlertCondition');
  if (switched) return switched;
  if (!isUuid(conditionId)) return notFound();
  const parsed = parseAlertConditionInput(input);
  if (!parsed.ok) return parsed;

  const condition = await getDb().transaction((tx) =>
    updateAlertConditionRow(tx, auth.data.customerId, conditionId, parsed.data),
  );
  return condition ? ok(condition) : notFound();
}

/** 내 조건 알림 하나를 지운다. 없거나 남의 조건이면 CONDITION_NOT_FOUND */
export async function deleteAlertCondition(
  conditionId: string,
): Promise<Result<{ conditionId: string }>> {
  const auth = await requireCustomer();
  if (!auth.ok) return auth;
  const switched = fakeAlertConditionFailure('deleteAlertCondition');
  if (switched) return switched;
  if (!isUuid(conditionId)) return notFound();

  const deleted = await getDb().transaction((tx) =>
    deleteAlertConditionRow(tx, auth.data.customerId, conditionId),
  );
  return deleted ? ok({ conditionId }) : notFound();
}
