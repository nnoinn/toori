import { describe, expect, it } from 'vitest';

import { REPORT_REASONS } from '@/db/schema';
import { REPORT_MEMO_LIMIT } from '@/server/policy/reports';
import { REPORT_ERRORS } from '@/server/reports/errors';
import { checkReportInput, REPORT_REASON_LABELS } from '@/server/reports/rules';

import {
  reachedReportMemoLimit,
  REPORT_DIALOG_DESCRIPTION,
  REPORT_DONE_DESCRIPTION,
  REPORT_DONE_TITLE,
  REPORT_PRIVACY_NOTE,
  REPORT_REASON_HINTS,
  REPORT_REASON_OPTIONS,
  reportDialogTitle,
  reportedLabel,
  reportFailureStep,
  reportLinkLabel,
  reportMemoPlaceholder,
  reportMemoRequired,
  slotReportTarget,
} from './report-rules';

// 신고하기(C-311)의 화면 규칙: 사유 순서·설명, 메모 칸 안내, 실패 뒤 할 일, 신고할 대상과 대상별 문구.
// 사유·메모 검사와 저장은 신고 저장 함수(src/server/reports, #686)의 테스트가 본다

const SLOT_ID = '11111111-1111-4111-8111-111111111111';
const WINDOW_ID = '22222222-2222-4222-8222-222222222222';

describe('사유 목록', () => {
  it('명세 C-311의 다섯 사유를 그 순서대로 보여 주고, DB가 받는 사유와 같다', () => {
    expect([...REPORT_REASON_OPTIONS]).toEqual([...REPORT_REASONS]);
    expect(REPORT_REASON_OPTIONS.map((reason) => REPORT_REASON_LABELS[reason])).toEqual([
      '가짜·과장 정보',
      '정가 부풀리기 의심',
      '불쾌한 내용',
      '안내 없는 추가 요금',
      '기타',
    ]);
  });

  it('사유마다 그 아래 한 줄 설명이 있다', () => {
    for (const reason of REPORT_REASON_OPTIONS) {
      expect(REPORT_REASON_HINTS[reason].trim()).not.toBe('');
    }
  });
});

describe('메모 칸', () => {
  it('기타만 메모가 꼭 필요하고(저장 함수의 검사와 같다), 칸 안내도 그에 맞춘다', () => {
    // 칸 이름의 "(선택)"과 저장 함수가 빈 메모를 받는지가 사유마다 맞아야 한다
    for (const reason of REPORT_REASON_OPTIONS) {
      expect(reportMemoRequired(reason)).toBe(!checkReportInput({ reason, memo: '' }).ok);
    }
    expect(reportMemoRequired('other')).toBe(true);
    expect(reportMemoRequired('offensive')).toBe(false);
    expect(reportMemoRequired(null)).toBe(false);
    expect(reportMemoPlaceholder('other')).toBe('어떤 문제인지 적어 주세요');
    expect(reportMemoPlaceholder('undisclosed_extra_charge')).toBe(
      '더 알려 주실 내용이 있으면 적어 주세요',
    );
    expect(reportMemoPlaceholder(null)).toBe('더 알려 주실 내용이 있으면 적어 주세요');
  });

  it('입력이 상한에 닿았을 때만 상한 안내를 보여 준다', () => {
    expect(REPORT_MEMO_LIMIT).toBe(1000);
    expect(reachedReportMemoLimit('가'.repeat(REPORT_MEMO_LIMIT - 1))).toBe(false);
    expect(reachedReportMemoLimit('가'.repeat(REPORT_MEMO_LIMIT))).toBe(true);
  });
});

describe('slotReportTarget', () => {
  it('시간대 안에서 [예약하기]로 만든 매물의 상세는 그 시간대를 신고하고, 한 시술 매물은 그 매물을 신고한다', () => {
    expect(slotReportTarget({ slotId: SLOT_ID, windowId: WINDOW_ID })).toEqual({
      kind: 'window',
      id: WINDOW_ID,
    });
    expect(slotReportTarget({ slotId: SLOT_ID, windowId: null })).toEqual({
      kind: 'slot',
      id: SLOT_ID,
    });
  });
});

describe('reportFailureStep', () => {
  it('로그인 안 함·원장님 모드는 고객 로그인, 고객 계정이 없으면 약관 동의로 보낸다', () => {
    expect(reportFailureStep('UNAUTHENTICATED', '')).toEqual({ kind: 'login' });
    expect(reportFailureStep('WRONG_MODE', '')).toEqual({ kind: 'login' });
    expect(reportFailureStep('NO_CUSTOMER_ACCOUNT', '')).toEqual({ kind: 'join' });
  });

  it('이미 신고했거나 신고할 수 없는 대상이면 서버가 준 말을 띄우고 [신고하기]를 막는다', () => {
    expect(reportFailureStep('ALREADY_REPORTED', REPORT_ERRORS.ALREADY_REPORTED)).toEqual({
      kind: 'message',
      message: '이미 신고했어요. 투리가 확인하고 있어요',
      final: true,
    });
    expect(reportFailureStep('TARGET_NOT_FOUND', REPORT_ERRORS.TARGET_NOT_FOUND)).toEqual({
      kind: 'message',
      message: '지금은 신고할 수 없는 매물이에요',
      final: true,
    });
  });

  it('그 밖에는 서버가 준 말을 띄우고 다시 누를 수 있다. 말이 없으면 다시 시도 안내', () => {
    expect(reportFailureStep('INVALID_INPUT', '신고 사유를 골라 주세요')).toEqual({
      kind: 'message',
      message: '신고 사유를 골라 주세요',
      final: false,
    });
    expect(reportFailureStep('SAVE_FAILED', '')).toEqual({
      kind: 'message',
      message: '신고를 저장하지 못했어요. 잠시 후 다시 시도해 주세요',
      final: false,
    });
  });
});

describe('대상별 문구', () => {
  it('매물·시간대는 "매물", 샵은 "샵"이라고 쓴다', () => {
    expect(reportLinkLabel('slot')).toBe('이 매물 신고하기');
    expect(reportLinkLabel('window')).toBe('이 매물 신고하기');
    expect(reportLinkLabel('shop')).toBe('이 샵 신고하기');
    expect(reportedLabel('slot')).toBe('이 매물을 신고했어요');
    expect(reportedLabel('window')).toBe('이 매물을 신고했어요');
    expect(reportedLabel('shop')).toBe('이 샵을 신고했어요');
    expect(reportDialogTitle('slot')).toBe('매물 신고하기');
    expect(reportDialogTitle('window')).toBe('매물 신고하기');
    expect(reportDialogTitle('shop')).toBe('샵 신고하기');
  });

  it('창 안내: 누가 확인하는지(서비스 이름), 신고한 뒤 인사, 메모 칸의 개인정보 안내', () => {
    expect(REPORT_DIALOG_DESCRIPTION).toBe('신고하면 투리가 확인해요.');
    expect(REPORT_DONE_TITLE).toBe('신고했어요');
    expect(REPORT_DONE_DESCRIPTION).toBe('투리가 확인할게요. 알려 주셔서 고마워요.');
    expect(REPORT_PRIVACY_NOTE).toBe('전화번호 같은 개인정보는 적지 않아도 돼요.');
  });
});
