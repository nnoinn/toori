import { describe, expect, it } from 'vitest';

import { pausableButton } from './pause-button';

describe('서비스 점검 때 막히는 버튼 (A-117, #919)', () => {
  it('점검 문구가 있으면 누를 수 없고, 버튼 자리에 점검 문구를 그대로 보여 준다', () => {
    expect(pausableButton('23,450원 결제하기', '결제 점검 중이에요 · 04:00까지')).toEqual({
      label: '결제 점검 중이에요 · 04:00까지',
      paused: true,
    });
    expect(pausableButton('예약하기', '곧 결제 점검을 시작해요 · 04:00까지')).toEqual({
      label: '곧 결제 점검을 시작해요 · 04:00까지',
      paused: true,
    });
  });

  it('비상 스위치로 켜서 끝 시각을 모를 때의 문구도 그대로 보여 준다', () => {
    expect(pausableButton('예약 취소', '결제 점검 중이에요')).toEqual({
      label: '결제 점검 중이에요',
      paused: true,
    });
  });

  it('점검 문구가 없으면 원래 문구 그대로 누를 수 있다', () => {
    expect(pausableButton('동의하고 취소할게요', null)).toEqual({
      label: '동의하고 취소할게요',
      paused: false,
    });
  });
});
