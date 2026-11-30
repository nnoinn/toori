import { describe, expect, it } from 'vitest';

import { REPORT_REASONS } from '@/db/schema';
import { REPORT_MEMO_LIMIT } from '@/server/policy/reports';

import {
  reachedReportMemoLimit,
  REPORT_DIALOG_DESCRIPTION,
  REPORT_DONE_DESCRIPTION,
  REPORT_DONE_TITLE,
  REPORT_ERRORS,
  REPORT_PRIVACY_NOTE,
  REPORT_REASON_OPTIONS,
  REPORT_REASON_TEXTS,
  reportDialogTitle,
  reportedLabel,
  reportFailureStep,
  reportLinkLabel,
  reportMemoPlaceholder,
  reportMemoProblem,
  reportMemoRequired,
  reportMemoValue,
  reportNotFoundMessage,
} from './report-rules';

// 신고하기(C-311, #684)의 화면 규칙: 사유 목록, 메모 확인(기타는 필수, 안전 상한), 실패 뒤 할 일, 대상별 문구

describe('사유 목록', () => {
  it('명세 C-311의 다섯 사유를 그 순서대로 보여 주고, DB가 받는 사유와 같다', () => {
    expect([...REPORT_REASON_OPTIONS]).toEqual([...REPORT_REASONS]);
    expect(REPORT_REASON_OPTIONS.map((reason) => REPORT_REASON_TEXTS[reason].label)).toEqual([
      '가짜·과장 정보',
      '정가 부풀리기 의심',
      '불쾌한 내용',
      '안내 없는 추가 요금',
      '기타',
    ]);
  });

  it('사유마다 그 아래 한 줄 설명이 있다', () => {
    for (const reason of REPORT_REASON_OPTIONS) {
      expect(REPORT_REASON_TEXTS[reason].hint.trim()).not.toBe('');
    }
  });
});

describe('reportMemoProblem', () => {
  it('기타는 메모가 비었거나 공백뿐이면 안 된다', () => {
    expect(reportMemoProblem('other', '')).toBe('REPORT_MEMO_REQUIRED');
    expect(reportMemoProblem('other', '  \n ')).toBe('REPORT_MEMO_REQUIRED');
    expect(reportMemoProblem('other', '사진과 다른 매장이에요')).toBeNull();
  });

  it('기타가 아닌 사유는 메모를 비워도 된다', () => {
    for (const reason of REPORT_REASON_OPTIONS.filter((option) => option !== 'other')) {
      expect(reportMemoProblem(reason, '')).toBeNull();
      expect(reportMemoProblem(reason, '   ')).toBeNull();
    }
  });

  it('메모는 앞뒤 공백을 뺀 길이로 1,000자까지 받는다(모든 사유)', () => {
    expect(REPORT_MEMO_LIMIT).toBe(1000);
    const atLimit = '가'.repeat(REPORT_MEMO_LIMIT);
    expect(reportMemoProblem('fake_info', atLimit)).toBeNull();
    expect(reportMemoProblem('other', `  ${atLimit}  `)).toBeNull();
    expect(reportMemoProblem('fake_info', `${atLimit}가`)).toBe('REPORT_MEMO_TOO_LONG');
    expect(reportMemoProblem('other', `${atLimit}가`)).toBe('REPORT_MEMO_TOO_LONG');
  });

  it('실패 문구: 기타 빈칸, 상한(숫자는 정책 값에서)', () => {
    expect(REPORT_ERRORS.REPORT_MEMO_REQUIRED).toBe('기타는 내용을 적어 주세요');
    expect(REPORT_ERRORS.REPORT_MEMO_TOO_LONG).toBe('1,000자까지 쓸 수 있어요');
  });
});

describe('메모 칸', () => {
  it('저장하는 메모는 앞뒤 공백을 빼고, 비면 null이다', () => {
    expect(reportMemoValue('  추가 요금 5,000원을 받았어요 \n')).toBe(
      '추가 요금 5,000원을 받았어요',
    );
    expect(reportMemoValue('   ')).toBeNull();
    expect(reportMemoValue('')).toBeNull();
  });

  it('기타만 메모가 꼭 필요하고, 칸 안내도 그에 맞춘다', () => {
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
    expect(reachedReportMemoLimit('가'.repeat(REPORT_MEMO_LIMIT - 1))).toBe(false);
    expect(reachedReportMemoLimit('가'.repeat(REPORT_MEMO_LIMIT))).toBe(true);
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
    expect(reportFailureStep('TARGET_NOT_FOUND', '지금은 신고할 수 없는 매물이에요')).toEqual({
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
    expect(reportDialogTitle('window')).toBe('매물 신고하기');
    expect(reportDialogTitle('shop')).toBe('샵 신고하기');
    expect(reportNotFoundMessage('slot')).toBe('지금은 신고할 수 없는 매물이에요');
    expect(reportNotFoundMessage('window')).toBe('지금은 신고할 수 없는 매물이에요');
    expect(reportNotFoundMessage('shop')).toBe('지금은 신고할 수 없는 샵이에요');
  });

  it('창 안내: 누가 확인하는지(서비스 이름), 신고한 뒤 인사, 메모 칸의 개인정보 안내', () => {
    expect(REPORT_DIALOG_DESCRIPTION).toBe('신고하면 투리가 확인해요.');
    expect(REPORT_DONE_TITLE).toBe('신고했어요');
    expect(REPORT_DONE_DESCRIPTION).toBe('투리가 확인할게요. 알려 주셔서 고마워요.');
    expect(REPORT_PRIVACY_NOTE).toBe('전화번호 같은 개인정보는 적지 않아도 돼요.');
  });
});
