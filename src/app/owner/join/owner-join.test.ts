import { describe, expect, it } from 'vitest';

import {
  EMPTY_OWNER_JOIN_FORM,
  hasJoinInput,
  joinTitle,
  ownerJoinStart,
  OWNER_AGREEMENT_ITEMS,
  OWNER_JOIN_FIELD_ORDER,
  type OwnerJoinForm,
  validateOwnerJoin,
} from './owner-join';

const TODAY = '2026-10-29';

/** 모든 칸을 올바르게 채운 입력. 테스트마다 한 칸씩 바꿔 본다 */
const filled: OwnerJoinForm = {
  ownerName: ' 테스트 원장 ',
  ownerPhone: '01012345678',
  businessName: '테스트 미용실',
  representativeName: '테스트 원장',
  // 검증번호가 맞는 가짜 번호(#205, 만드는 법은 src/lib/business-number.test.ts)
  businessRegistrationNumber: '123-45-67891',
  openedOn: '2026-01-01',
  businessDocPath: 'users/user-1/doc.jpg',
  shopName: '테스트 미용실 안산점',
  category: 'hair',
  shopPhone: '0311234567',
  roadAddress: '경기 안산시 단원구 화랑로 387',
  addressDetail: '',
  bankCode: '004',
  accountNumber: '123-456-78901',
  accountHolder: '테스트 원장',
  agreements: { supplier: true, privacy: true, payoutInfo: true },
};

const errorsOf = (form: Partial<OwnerJoinForm>) => {
  const result = validateOwnerJoin({ ...filled, ...form }, TODAY);
  return result.ok ? {} : result.fieldErrors;
};

describe('원장님 가입 입력 검사 (S-101·S-107)', () => {
  it('올바른 입력을 createOwnerAccount 입력 모양으로 바꾼다', () => {
    expect(validateOwnerJoin(filled, TODAY)).toEqual({
      ok: true,
      data: {
        owner: { name: '테스트 원장', phone: '010-1234-5678' },
        shop: {
          businessName: '테스트 미용실',
          representativeName: '테스트 원장',
          businessRegistrationNumber: '1234567891',
          openedOn: '2026-01-01',
          businessDocPath: 'users/user-1/doc.jpg',
          name: '테스트 미용실 안산점',
          category: 'hair',
          phone: '031-123-4567',
          roadAddress: '경기 안산시 단원구 화랑로 387',
        },
        payout: { bankCode: '004', accountNumber: '12345678901', accountHolder: '테스트 원장' },
        agreements: { supplier: true, privacy: true, payoutInfo: true },
      },
    });
  });

  it('상세 주소는 적으면 넘기고, 비우면 넘기지 않는다', () => {
    const result = validateOwnerJoin({ ...filled, addressDetail: ' 2층 ' }, TODAY);
    expect(result.ok && result.data.shop.addressDetail).toBe('2층');
  });

  it('빈 입력은 모든 필수 칸에 문구가 붙는다', () => {
    const result = validateOwnerJoin(EMPTY_OWNER_JOIN_FORM, TODAY);
    expect(result.ok).toBe(false);
    expect(Object.keys(result.ok ? {} : result.fieldErrors).sort()).toEqual(
      [
        'accountHolder',
        'accountNumber',
        'agreements',
        'bankCode',
        'businessDocPath',
        'businessName',
        'businessRegistrationNumber',
        'category',
        'openedOn',
        'ownerName',
        'ownerPhone',
        'representativeName',
        'roadAddress',
        'shopName',
        'shopPhone',
      ].sort(),
    );
  });

  it.each(['12345678', '123-45-678901', '123-45-6789a'])(
    '사업자등록번호 %s는 10자리 숫자가 아니라 막는다',
    (value) => {
      expect(errorsOf({ businessRegistrationNumber: value })).toHaveProperty(
        'businessRegistrationNumber',
      );
    },
  );

  it('개업일자는 오늘까지만 된다', () => {
    expect(errorsOf({ openedOn: TODAY })).not.toHaveProperty('openedOn');
    expect(errorsOf({ openedOn: '2026-10-30' })).toHaveProperty('openedOn');
  });

  it('원장님 번호는 휴대폰만, 샵 번호는 지역번호·안심번호도 된다', () => {
    expect(errorsOf({ ownerPhone: '031-123-4567' })).toHaveProperty('ownerPhone');
    expect(errorsOf({ shopPhone: '0507-1234-5678' })).not.toHaveProperty('shopPhone');
    expect(errorsOf({ shopPhone: '1234' })).toHaveProperty('shopPhone');
  });

  it.each(['1234567', '12345678901234567', '1234-abcd'])(
    '계좌번호 %s는 8~16자리 숫자가 아니라 막는다',
    (value) => {
      expect(errorsOf({ accountNumber: value })).toHaveProperty('accountNumber');
    },
  );

  it('목록에 없는 은행·업종은 막는다', () => {
    expect(errorsOf({ bankCode: '999' as OwnerJoinForm['bankCode'] })).toHaveProperty('bankCode');
    expect(errorsOf({ category: 'spa' as OwnerJoinForm['category'] })).toHaveProperty('category');
  });

  it('필수 약관을 하나라도 안 고르면 막는다', () => {
    expect(
      errorsOf({ agreements: { supplier: true, privacy: true, payoutInfo: false } }),
    ).toHaveProperty('agreements');
  });

  it('글자 수를 넘으면 막는다', () => {
    expect(errorsOf({ ownerName: '가'.repeat(21) })).toHaveProperty('ownerName');
    expect(errorsOf({ shopName: '가'.repeat(41) })).toHaveProperty('shopName');
  });

  it('상세 주소는 100자까지 받고, 도로명 주소는 앞뒤 빈칸을 뺀다', () => {
    expect(errorsOf({ addressDetail: 'a'.repeat(100) })).toEqual({});
    expect(errorsOf({ addressDetail: 'a'.repeat(101) })).toEqual({
      addressDetail: '100자 이하로 입력해 주세요',
    });
    const result = validateOwnerJoin(
      { ...filled, roadAddress: '  경기 안산시 단원구 화랑로 387  ' },
      TODAY,
    );
    expect(result.ok && result.data.shop.roadAddress).toBe('경기 안산시 단원구 화랑로 387');
  });
});

describe('가입 화면의 처음 상태와 칸 순서', () => {
  it('필수 약관 3개는 처음에 모두 꺼져 있다(미리 체크하지 않는다)', () => {
    expect(OWNER_AGREEMENT_ITEMS.map((item) => item.key)).toEqual([
      'supplier',
      'privacy',
      'payoutInfo',
    ]);
    expect(EMPTY_OWNER_JOIN_FORM.agreements).toEqual({
      supplier: false,
      privacy: false,
      payoutInfo: false,
    });
  });

  it('원장님 쪽 계정이 이미 있으면 이름·번호만 채워 두고 나머지는 비워 둔다(S-415, MEMBER-13)', () => {
    expect(ownerJoinStart({ name: '김하늘', phone: '01000000000' })).toEqual({
      ...EMPTY_OWNER_JOIN_FORM,
      ownerName: '김하늘',
      ownerPhone: '010-0000-0000',
    });
  });

  it('처음 가입하는 원장님은 모든 칸이 비어 있다', () => {
    expect(ownerJoinStart(null)).toEqual(EMPTY_OWNER_JOIN_FORM);
  });

  it('한 칸이라도 적거나 고르면 적던 것이 있고, 처음 값으로 돌리면 없다(OWNER-10)', () => {
    const start = ownerJoinStart({ name: '김하늘', phone: '01000000000' });
    expect(hasJoinInput(start, start)).toBe(false);
    for (const field of OWNER_JOIN_FIELD_ORDER) {
      const changed = { ...start, [field]: { ...filled, addressDetail: '2층' }[field] };
      expect(hasJoinInput(changed, start), field).toBe(true);
      expect(hasJoinInput({ ...changed, [field]: start[field] }, start), field).toBe(false);
    }
  });

  it('약관 하나만 동의해도 적던 것이 있고, 모두 풀면 없다(OWNER-10)', () => {
    const start = ownerJoinStart(null);
    for (const { key } of OWNER_AGREEMENT_ITEMS) {
      const agreements = { ...start.agreements, [key]: true };
      expect(hasJoinInput({ ...start, agreements }, start), key).toBe(true);
    }
    const agreements = { ...start.agreements };
    expect(hasJoinInput({ ...start, agreements }, start)).toBe(false);
  });

  it('제목은 처음 가입이면 "원장님 가입·입점 신청", 이미 계정이 있으면 "내 샵 입점 신청"이다', () => {
    expect(joinTitle(false)).toBe('원장님 가입·입점 신청');
    expect(joinTitle(true)).toBe('내 샵 입점 신청');
  });

  it('처음 오류 칸을 찾는 순서에 입력 칸이 모두 한 번씩 있다', () => {
    expect([...OWNER_JOIN_FIELD_ORDER].sort()).toEqual(Object.keys(EMPTY_OWNER_JOIN_FORM).sort());
  });
});
