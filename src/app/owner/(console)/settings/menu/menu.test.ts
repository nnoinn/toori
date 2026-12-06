import { describe, expect, it } from 'vitest';

import { MENU_DURATION_STEP_MINUTES } from '@/server/policy';

import { MENU_DURATION_OPTIONS, type MenuInput, validateMenu } from './menu';

const valid = (overrides: Partial<MenuInput> = {}): MenuInput => ({
  serviceType: 'cut',
  name: '  디자인 커트  ',
  listPrice: '33,500',
  durationMinutes: 60,
  description: '샴푸 포함',
  ...overrides,
});

describe('MENU_DURATION_OPTIONS', () => {
  it('매물 시작 시각 간격 단위로 8시간까지', () => {
    expect(MENU_DURATION_OPTIONS[0]).toBe(MENU_DURATION_STEP_MINUTES);
    expect(MENU_DURATION_OPTIONS.at(-1)).toBe(480);
    expect(
      MENU_DURATION_OPTIONS.every((minutes) => minutes % MENU_DURATION_STEP_MINUTES === 0),
    ).toBe(true);
  });
});

describe('validateMenu', () => {
  it('공백·쉼표를 정리하고, 빈 설명은 null로 저장한다', () => {
    expect(validateMenu('hair', valid({ description: ' ' }))).toEqual({
      ok: true,
      data: {
        serviceType: 'cut',
        name: '디자인 커트',
        listPrice: 33500,
        durationMinutes: 60,
        description: null,
        designerName: null,
        extraOptions: [],
      },
    });
  });

  it('지금 업종에 없는 서비스 종류는 막는다', () => {
    const result = validateMenu('nail_lash', valid());
    expect(!result.ok && result.fieldErrors.serviceType).toBe('서비스 종류를 골라 주세요');
  });

  it.each(['1000', '1,000,000', '23450'])('정가 %s원은 통과한다', (listPrice) => {
    expect(validateMenu('hair', valid({ listPrice })).ok).toBe(true);
  });

  it.each([
    ['990', '정가는 1,000원부터 1,000,000원까지 입력해 주세요'],
    ['1000010', '정가는 1,000원부터 1,000,000원까지 입력해 주세요'],
    ['', '정가는 1,000원부터 1,000,000원까지 입력해 주세요'],
    ['12,3a0', '정가는 1,000원부터 1,000,000원까지 입력해 주세요'],
    ['-5000', '정가는 1,000원부터 1,000,000원까지 입력해 주세요'],
    ['33505', '정가는 10원 단위로 입력해 주세요'],
  ])('정가 "%s"는 막는다', (listPrice, message) => {
    const result = validateMenu('hair', valid({ listPrice }));
    expect(!result.ok && result.fieldErrors.listPrice).toBe(message);
  });

  it.each([0, MENU_DURATION_STEP_MINUTES + 5, 490])(
    '소요 시간 %i분은 막는다',
    (durationMinutes) => {
      const result = validateMenu('hair', valid({ durationMinutes }));
      expect(!result.ok && result.fieldErrors.durationMinutes).toBe('소요 시간을 골라 주세요');
    },
  );

  it('빈 이름, 너무 긴 이름·설명은 칸마다 알려 준다', () => {
    expect(validateMenu('hair', valid({ name: ' ', description: 'a'.repeat(501) }))).toEqual({
      ok: false,
      fieldErrors: {
        name: '서비스 이름을 입력해 주세요',
        description: '상세 설명은 500자까지 쓸 수 있어요',
      },
    });
    const long = validateMenu('hair', valid({ name: '가'.repeat(41) }));
    expect(!long.ok && long.fieldErrors.name).toBe('서비스 이름은 40자까지 쓸 수 있어요');
  });

  it('이름은 40자, 설명은 500자까지 받는다', () => {
    const longest = validateMenu(
      'hair',
      valid({ name: '가'.repeat(40), description: 'a'.repeat(500) }),
    );
    expect(longest.ok && [longest.data.name.length, longest.data.description?.length]).toEqual([
      40, 500,
    ]);
  });

  it('정가는 숫자만 받는다(1e5처럼 숫자로 읽히는 글자도 막는다)', () => {
    const result = validateMenu('hair', valid({ listPrice: '1e5' }));
    expect(!result.ok && result.fieldErrors.listPrice).toBe(
      '정가는 1,000원부터 1,000,000원까지 입력해 주세요',
    );
  });

  it('모양이 틀린 입력은 저장하지 않는다', () => {
    expect(validateMenu('hair', { name: 1 }).ok).toBe(false);
  });
});

describe('validateMenu 디자이너 이름 (S-110)', () => {
  // 20자: #615 12/1 nnoinn 결정(정책 값 DESIGNER_NAME_MAX), 앞뒤 공백을 뺀 길이
  it('앞뒤 공백을 빼고 저장하고, 비우거나 칸이 없으면(사진 초안 S-109) 이름 없음(null)이다', () => {
    const named = validateMenu('hair', valid({ designerName: '  지수  ' }));
    expect(named.ok && named.data.designerName).toBe('지수');
    const blank = validateMenu('hair', valid({ designerName: '   ' }));
    expect(blank.ok && blank.data.designerName).toBeNull();
    const missing = validateMenu('hair', valid());
    expect(missing.ok && missing.data.designerName).toBeNull();
  });

  it('앞뒤 공백을 뺀 길이로 20자까지 받고 21자는 막는다', () => {
    const longest = validateMenu('hair', valid({ designerName: ` ${'가'.repeat(20)} ` }));
    expect(longest.ok && longest.data.designerName).toBe('가'.repeat(20));
    const long = validateMenu('hair', valid({ designerName: '가'.repeat(21) }));
    expect(!long.ok && long.fieldErrors.designerName).toBe('디자이너 이름은 20자까지 쓸 수 있어요');
  });
});

describe('validateMenu 추가 요금 옵션 (S-111 ①)', () => {
  const option = { id: 'new-1', name: '어깨 아래 기장', amount: '5,000', group: '기장' };

  it('옵션 줄을 검사해 저장할 값에 넣고, 칸이 없으면(사진 초안 S-109) 옵션 없음이다', () => {
    const result = validateMenu('hair', valid({ extraOptions: [option] }));
    expect(result.ok && result.data.extraOptions).toEqual([
      { id: expect.any(String), name: '어깨 아래 기장', amount: 5000, group: '기장' },
    ]);
    const missing = validateMenu('hair', valid());
    expect(missing.ok && missing.data.extraOptions).toEqual([]);
  });

  it('틀린 옵션 줄이 있으면 저장하지 않고 그 줄의 칸 오류를 준다', () => {
    const result = validateMenu('hair', valid({ extraOptions: [option, { ...option, name: '' }] }));
    expect(!result.ok && result.fieldErrors.optionRows).toEqual([
      null,
      { name: '옵션 이름을 입력해 주세요' },
    ]);
  });
});
