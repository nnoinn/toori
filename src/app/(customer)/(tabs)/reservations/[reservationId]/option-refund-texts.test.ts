import { describe, expect, it } from 'vitest';

import {
  OPTION_REFUND_DIALOG_DESCRIPTION,
  OPTION_REFUND_RESULT_LABELS,
  OPTION_REFUND_STATUS_BADGES,
  optionRefundDoneText,
} from './option-refund-texts';

// 기댓값 출처: 명세 S-111 ③(원장님 답 기한 24시간, 12/10 확정), #825 12/13 결정(닫힘 상태)

describe('받지 않은 옵션 환불 신청 칸 문구', () => {
  it('고르는 창은 원장님이 24시간 안에 답한다고 알린다', () => {
    expect(OPTION_REFUND_DIALOG_DESCRIPTION).toBe(
      '받지 않은 옵션을 골라 주세요. 원장님이 확인하고 24시간 안에 답해요.',
    );
  });

  it('신청한 뒤에는 서버가 준 원장님 답 기한을 한국 시각으로 알린다', () => {
    // 2026-12-17(목) 13:30 KST
    expect(optionRefundDoneText('2026-12-17T04:30:00.000Z')).toBe(
      '원장님이 12/17(목) 13:30까지 답해요. 답이 오면 알려 드릴게요.',
    );
  });

  it('서버가 줄 수 있는 신청 상태와 옵션 결과마다 이름이 정해져 있다', () => {
    expect(Object.keys(OPTION_REFUND_STATUS_BADGES).sort()).toEqual(
      ['admin_review', 'answered', 'closed', 'pending'].sort(),
    );
    expect(OPTION_REFUND_RESULT_LABELS).toEqual({ refunded: '돌려줌', rejected: '거절' });
  });
});
