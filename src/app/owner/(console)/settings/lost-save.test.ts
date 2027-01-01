import { describe, expect, it } from 'vitest';

import { businessSaved, payoutSaved } from './lost-save';

// 계좌번호·사업자등록번호는 가짜 시험 값이다
describe('payoutSaved: 답을 받지 못한 정산 계좌 저장이 됐는지 (SETTLE-30)', () => {
  const sent = { bankCode: '088', accountNumber: '9988776655', accountHolder: '김투리' } as const;
  const saved = { bankCode: '088', accountLast4: '6655', accountHolder: '김투리' };

  it('새로 읽은 계좌의 은행·뒷자리·예금주가 보낸 것과 같으면 저장된 것이다', () => {
    expect(payoutSaved(sent, saved)).toBe(true);
  });

  it('하나라도 다르거나 계좌가 없으면 저장된 것으로 보지 않는다', () => {
    expect(payoutSaved(sent, { ...saved, bankCode: '004' })).toBe(false);
    expect(payoutSaved(sent, { ...saved, accountLast4: '1111' })).toBe(false);
    expect(payoutSaved(sent, { ...saved, accountHolder: '박투리' })).toBe(false);
    expect(payoutSaved(sent, null)).toBe(false);
  });
});

describe('businessSaved: 답을 받지 못한 사업자 정보 저장이 됐는지 (OWNER-11)', () => {
  const sent = {
    businessName: '새 상호',
    representativeName: '김투리',
    businessRegistrationNumber: '1234567891',
    openedOn: '2021-03-02',
    businessDocPath: 'shops/a/original.jpg',
  };
  const info = { ...sent, status: 'pending', rejectionReason: null } as const;

  it('적은 값이 저장돼 있고 승인 대기면 저장된 것이다. 등록증은 서버가 가린 파일로 바꿔서 경로가 달라도 된다', () => {
    expect(businessSaved(sent, { ...info, businessDocPath: 'shops/a/masked.jpg' })).toBe(true);
  });

  it('값이 하나라도 다르거나 아직 반려 상태면 저장된 것으로 보지 않는다', () => {
    expect(businessSaved(sent, { ...info, businessName: '예전 상호' })).toBe(false);
    expect(businessSaved(sent, { ...info, representativeName: '박투리' })).toBe(false);
    expect(businessSaved(sent, { ...info, businessRegistrationNumber: '0000000015' })).toBe(false);
    expect(businessSaved(sent, { ...info, openedOn: '2021-03-03' })).toBe(false);
    expect(businessSaved(sent, { ...info, status: 'rejected' })).toBe(false);
  });
});
