// 원장님 매물 등록 가격 미리보기 (S-203, 연결 #10, #129)와 매물에 적용될 수수료 등급(X-210, 연결 39).
// 런칭일·결제 수수료율 미정(지금)과 정해진 뒤를 본다.

import { describe, expect, it } from 'vitest';

import { previewSettlement, slotFeeGrade } from './preview';

describe('previewSettlement', () => {
  it('지금(런칭일·결제 수수료율 미정): 플랫폼 수수료 0, 결제 수수료와 정산 예정액은 null', () => {
    expect(previewSettlement({ listPrice: 50_000, discountRate: 10 })).toEqual({
      salePrice: 45_000,
      platformFeeRate: 0,
      platformFee: 0,
      platformFeeVat: 0,
      paymentFeeRate: null,
      paymentFee: null,
      paymentFeeVat: null,
      payoutAmount: null,
    });
  });

  it('결제 수수료율이 정해지면 정산 예정액까지(settlement-examples.md 3장 10% 할인)', () => {
    expect(
      previewSettlement({ listPrice: 50_000, discountRate: 10 }, { paymentFeeRate: 3 }),
    ).toEqual({
      salePrice: 45_000,
      platformFeeRate: 0,
      platformFee: 0,
      platformFeeVat: 0,
      paymentFeeRate: 3,
      paymentFee: 1_350,
      paymentFeeVat: 135,
      payoutAmount: 43_515,
    });
  });

  it('런칭일이 정해지면 일반 등급의 할인율별 수수료로 계산한다(50% 할인, settlement-examples.md 4장)', () => {
    expect(
      previewSettlement(
        { listPrice: 50_000, discountRate: 50 },
        { paymentFeeRate: 3, launchDate: '2027-04-01' },
      ),
    ).toMatchObject({
      salePrice: 25_000,
      platformFeeRate: 6,
      platformFee: 1_500,
      payoutAmount: 22_525,
    });
  });

  it('런칭 뒤에 파트너나 우수로 계산하면 플랫폼 수수료가 없고 결제 수수료는 그대로다(10% 할인, settlement-examples.md 3장)', () => {
    const preview = (grade?: 'partner' | 'standard' | 'excellent') =>
      previewSettlement(
        { listPrice: 50_000, discountRate: 10, grade },
        { paymentFeeRate: 3, launchDate: '2027-04-01' },
      );
    for (const grade of ['partner', 'excellent'] as const) {
      expect(preview(grade)).toMatchObject({
        platformFeeRate: 0,
        platformFee: 0,
        platformFeeVat: 0,
        paymentFee: 1_350,
        payoutAmount: 43_515,
      });
    }
    expect(preview('standard')).toMatchObject({ platformFeeRate: 10, payoutAmount: 38_565 });
    // 등급을 넘기지 않으면 보여 준 것보다 적게 정산하지 않게 일반으로 계산한다
    expect(preview()).toEqual(preview('standard'));
  });

  it('할인가는 100원 단위로 올리지 않는다(33,500원·30% → 23,450원)', () => {
    expect(previewSettlement({ listPrice: 33_500, discountRate: 30 }).salePrice).toBe(23_450);
  });

  it.each([
    ['선택지에 없는 할인율', { listPrice: 50_000, discountRate: 15 }],
    [
      '수수료를 받지 않는 등급이어도 선택지에 없는 할인율',
      { listPrice: 50_000, discountRate: 15, grade: 'partner' as const },
    ],
    ['정가 0', { listPrice: 0, discountRate: 10 }],
    ['정가가 소수', { listPrice: 100.5, discountRate: 10 }],
  ])('%s → 에러', (_, input) => {
    expect(() => previewSettlement(input)).toThrow(RangeError);
  });
});

describe('slotFeeGrade: 매물에 적용될 것으로 보여 줄 등급 (X-210, S-203)', () => {
  const kst = (text: string) => new Date(`${text}+09:00`);
  const NONE = { endsAt: null, partnerUntil: null };
  const slot = (publishAt: string, startAt: string) => ({
    publishAt: kst(publishAt),
    startAt: kst(startAt),
  });
  const SLOT = slot('2028-01-30T10:00:00', '2028-01-31T10:00:00');

  it('파트너와 일반은 매물 시각과 상관없이 그대로다', () => {
    expect(slotFeeGrade({ grade: 'partner', ...NONE }, SLOT)).toBe('partner');
    expect(slotFeeGrade({ grade: 'standard', ...NONE }, SLOT)).toBe('standard');
  });

  it('우수가 매물 시작 전에 끝나면 일반으로 본다(보여 준 것보다 적게 받지 않게). 시작하는 때에 끝나면 우수다', () => {
    const until = (endsAt: string) =>
      slotFeeGrade({ grade: 'excellent', endsAt: kst(endsAt), partnerUntil: null }, SLOT);
    expect(until('2028-02-01T00:00:00')).toBe('excellent');
    expect(until('2028-01-31T10:00:00')).toBe('excellent');
    expect(until('2028-01-31T09:59:59')).toBe('standard');
  });

  it('아직 파트너가 아니어도 기간이 끝나기 전에 게시되는 첫 매물은 파트너로 본다. 시작이 기간 뒤여도 같다', () => {
    const outlook = {
      grade: 'standard' as const,
      endsAt: null,
      partnerUntil: kst('2027-10-01T00:00:00'),
    };
    expect(slotFeeGrade(outlook, slot('2027-09-30T23:59:59', '2027-10-01T10:00:00'))).toBe(
      'partner',
    );
    expect(slotFeeGrade(outlook, slot('2027-10-01T00:00:00', '2027-10-01T10:00:00'))).toBe(
      'standard',
    );
  });

  it('우수가 먼저 끝나는 샵도 기간 안에 게시하면 파트너가 되므로 파트너로 본다', () => {
    const outlook = {
      grade: 'excellent' as const,
      endsAt: kst('2027-09-01T00:00:00'),
      partnerUntil: kst('2027-10-01T00:00:00'),
    };
    expect(slotFeeGrade(outlook, slot('2027-09-10T10:00:00', '2027-09-11T10:00:00'))).toBe(
      'partner',
    );
  });
});
