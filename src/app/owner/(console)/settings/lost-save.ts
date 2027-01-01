// 정산 계좌·사업자 정보를 저장하다가 답을 받지 못했을 때(연결이 끊김), 새로 읽은 값으로 저장됐는지 가린다(#1034 127번).
// 두 화면은 답을 받지 못하면 화면을 새로 읽고, 저장됐으면 저장한 것으로 알린다. 다시 누르라는 안내는 저장되지 않았을 때만 남긴다.

import type { BusinessInput, PayoutValues } from '../../business-fields';
import type { BusinessInfo } from './business/business-info-store';
import type { PayoutAccountView } from './payout/payout-store';

/** 보낸 계좌가 저장돼 있는지. 화면은 계좌번호 뒷자리만 받아서 은행·뒷자리·예금주로 본다 */
export function payoutSaved(sent: PayoutValues, account: PayoutAccountView | null): boolean {
  return (
    account !== null &&
    account.bankCode === sent.bankCode &&
    account.accountLast4 === sent.accountNumber.slice(-4) &&
    account.accountHolder === sent.accountHolder
  );
}

/**
 * 보낸 사업자 정보(검사를 통과한 값)가 저장돼 있는지. 저장하면 늘 승인 대기다(반려였으면 다시 신청된다).
 * 등록증은 보지 않는다. 서버가 주민등록번호 뒷자리를 가린 파일로 바꿔 저장해서 경로가 보낸 것과 다를 수 있다
 */
export function businessSaved(sent: BusinessInput, info: BusinessInfo): boolean {
  return (
    info.status === 'pending' &&
    info.businessName === sent.businessName &&
    info.representativeName === sent.representativeName &&
    info.businessRegistrationNumber === sent.businessRegistrationNumber &&
    info.openedOn === sent.openedOn
  );
}
