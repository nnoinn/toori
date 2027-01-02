// [사업자 정보 수정] 창에 적힌 값(OPS-59). 화면이 없는 계산만 둔다. 창은 business-edit.tsx

import { formatBusinessNumberInput } from '@/lib/business-number';

export type BusinessEditValues = {
  businessName: string;
  representativeName: string;
  /** 숫자 10자리 */
  businessRegistrationNumber: string;
  /** YYYY-MM-DD */
  openedOn: string;
  businessDocPath: string;
};
export type BusinessEditForm = BusinessEditValues & { reason: string };

/** 서버가 받지 않은 새 등록증: 뒷자리를 가리지 못해 지웠거나(DOC_NOT_MASKED) 열 수 없는 파일(DOC_UNREADABLE) */
const REJECTED_DOC_CODES: readonly string[] = ['DOC_NOT_MASKED', 'DOC_UNREADABLE'];

/** 저장이 막힌 까닭이 새로 올린 등록증인지. 그러면 파일 칸을 비워 다시 올리거나, 등록증 없이 저장할 수 있게 한다 */
export function isDocRejected(code: string): boolean {
  return REJECTED_DOC_CODES.includes(code);
}

const FIELDS = [
  'businessName',
  'representativeName',
  'businessRegistrationNumber',
  'openedOn',
  'businessDocPath',
] as const satisfies readonly (keyof BusinessEditValues)[];

/** 창을 열 때 칸에 채우는 값 */
export function initialForm(current: BusinessEditValues): BusinessEditForm {
  return {
    ...current,
    businessRegistrationNumber: formatBusinessNumberInput(current.businessRegistrationNumber),
    reason: '',
  };
}

/**
 * 창을 연 뒤(seen) 바뀐 칸만 지금 값(latest)으로 바꾼다. 운영자가 적던 다른 칸과 변경 사유는 그대로 둔다.
 * 새로 올린 등록증도 그대로 둔다. 그사이 샵의 등록증이 바뀌었어도 운영자가 바꾸려던 파일이다
 */
export function withLatest(
  form: BusinessEditForm,
  seen: BusinessEditValues,
  latest: BusinessEditValues,
): BusinessEditForm {
  const next = { ...form };
  const filled = initialForm(latest);
  const uploaded = form.businessDocPath !== seen.businessDocPath;
  for (const field of FIELDS) {
    if (seen[field] === latest[field]) continue;
    if (field === 'businessDocPath' && uploaded) continue;
    next[field] = filled[field];
  }
  return next;
}
