// 운영자의 고객 이름 고치기(#1248) 규칙. DB 없이 도는 판단만 둔다.

/** 처리 기록(admin_actions)에 남는 한 일과 대상 종류 */
export const CUSTOMER_NAME_ACTION = 'customer.name_update';
export const CUSTOMER_TARGET_TYPE = 'customer';

/** 이보다 짧은 이름은 사유에서 찾지 않는다. 한 글자는 다른 낱말에 흔히 들어 있어서 쓸 수 있는 사유가 거의 없어진다 */
const FINDABLE_NAME_LENGTH = 2;

/** 띄어쓰기와 영어 대소문자만 다르게 적은 이름도 같은 이름으로 본다 */
const simplify = (text: string) => text.replace(/\s/g, '').toLowerCase();

/**
 * 사유에 고치기 전이나 고친 뒤의 이름이 들어 있는지.
 * 처리 기록은 고치거나 지울 수 없어서(0016), 이름을 적으면 손님이 탈퇴해 개인정보를 지운 뒤에도 남는다
 */
export function reasonHasName(reason: string, names: string[]): boolean {
  const text = simplify(reason);
  return names
    .map(simplify)
    .some((name) => name.length >= FINDABLE_NAME_LENGTH && text.includes(name));
}
