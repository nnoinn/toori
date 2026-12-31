// 운영자 알림 목록의 받는 사람 표시(#1075 ⑥). [다시 보내기](브라우저 코드)가 쓰는 format.ts에 두면 문의 규칙과 DB 코드까지 브라우저로 따라간다

import { type InquirySenderRef, senderLabel } from '../inquiries/format';

/** 받는 계정의 이름. 매니저와 디자이너는 한 샵에 여럿이라 샵 이름 뒤에 사람 이름을 붙인다. 계정을 찾지 못하면 '(계정 없음)' */
export function recipientLabel(recipient: InquirySenderRef | null): string {
  if (!recipient) return '(계정 없음)';
  const label = senderLabel(recipient);
  const isStaff = recipient.kind === 'owner' && recipient.shop && recipient.shop.role !== 'owner';
  return isStaff && recipient.name?.trim() ? `${label} · ${recipient.name}` : label;
}
