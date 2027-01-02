// 신고를 처리한 결과 문구(A-111, REPORT-07). 화면을 연 뒤에 들어온 신고가 남았으면 알려 준다(3-1 점검 79번, #1023).

import { describe, expect, it } from 'vitest';

import { handledText } from './handled-text';

describe('신고 처리 결과 문구', () => {
  it('처리한 결과는 처리한 수를 알리고, 그사이 새 신고가 들어왔으면 확인 중으로 남겼다고 덧붙인다', () => {
    expect(handledText('조치함', { handled: 2, left: 0 })).toBe(
      '신고 2건을 "조치함"으로 처리했어요.',
    );
    expect(handledText('문제 없음', { handled: 2, left: 1 })).toBe(
      '신고 2건을 "문제 없음"으로 처리했어요. 그사이 새로 들어온 신고 1건은 확인 중으로 남겨 뒀어요.',
    );
  });
});
