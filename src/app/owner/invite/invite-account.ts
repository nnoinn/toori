// 초대 받기 화면에서 원장님 쪽 계정을 만들 때의 입력값과 검사 (S-415 '초대 받기', #795).
// 이름·휴대폰 번호와 서브관리자 필수 동의 2개만 받는다. 입점 신청이 아니라서 사업자 정보·정산 계좌·약관(S-108)은 없다.
// 서버(acceptShopInvite)가 다시 검사하고, 여기는 누르기 전에 칸 아래 문구를 보여 주려고 먼저 본다.

import { normalizePhone } from '@/lib/phone';
import type { AcceptShopInviteAccount } from '@/server/members/invites';

import { checkRequired, OWNER_FIELD_LIMITS } from '../business-fields';

export type InviteAccountForm = {
  name: string;
  phone: string;
  agreements: { staff: boolean; privacy: boolean };
};

export type InviteAccountField = 'name' | 'phone' | 'agreements';
export type InviteAccountErrors = Partial<Record<InviteAccountField, string>>;

/** 칸 순서. 검사에 걸리면 이 순서로 첫 칸에 커서를 둔다 */
export const INVITE_ACCOUNT_FIELD_ORDER: readonly InviteAccountField[] = [
  'name',
  'phone',
  'agreements',
];

export const AGREEMENTS_MISSING = '필수 항목에 모두 동의해 주세요';
const PHONE_MESSAGE = '휴대폰 번호를 다시 확인해 주세요(예: 010-1234-5678)';

/** 처음 값. 이름은 간편 로그인 이름으로 미리 채운다(없으면 빈칸) */
export function emptyInviteAccount(name: string | null): InviteAccountForm {
  return { name: name ?? '', phone: '', agreements: { staff: false, privacy: false } };
}

/** 검사를 통과하면 acceptShopInvite에 넘길 값(이름 앞뒤 빈칸을 빼고, 번호는 010-1234-5678 모양) */
export function validateInviteAccount(
  form: InviteAccountForm,
): { ok: true; data: AcceptShopInviteAccount } | { ok: false; fieldErrors: InviteAccountErrors } {
  const errors: InviteAccountErrors = {};
  const name = checkRequired(errors, 'name', form.name, '이름', OWNER_FIELD_LIMITS.personName);
  const phone = normalizePhone(form.phone, 'mobile');
  if (!phone) errors.phone = PHONE_MESSAGE;
  const { staff, privacy } = form.agreements;
  if (!staff || !privacy) errors.agreements = AGREEMENTS_MISSING;

  if (Object.keys(errors).length > 0 || !phone) return { ok: false, fieldErrors: errors };
  return { ok: true, data: { name, phone, agreements: { staff: true, privacy: true } } };
}
