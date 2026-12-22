// 등록증 '가리기 대기'(A-115, #907) 운영자 문구: 샵 상세 안내, 승인 막기, 대시보드 카드, 화면 위 한도 경고.

import { describe, expect, it } from 'vitest';

import { BUSINESS_DOC_WAIT_DAYS } from '@/server/policy';

import {
  DOC_WAIT_CARD,
  DOC_WAIT_REASON_LABELS,
  docWaitCountText,
  docWaitLimitWarning,
  docWaitNotice,
  docWaitShopText,
} from './doc-wait-format';

const UPLOADED = new Date('2026-12-22T15:00:00+09:00');
const DEADLINE = new Date('2026-12-29T15:00:00+09:00');

describe('docWaitNotice 샵 상세 안내', () => {
  it('승인 전 샵은 등록증을 열거나 승인할 수 없다고 하고, 이유와 받은 때·기한을 말한다', () => {
    const notice = docWaitNotice({
      state: 'waiting',
      reason: 'ai_limit',
      uploadedAt: UPLOADED,
      deadline: DEADLINE,
      keepsOldDoc: false,
    });
    expect(notice.title).toBe('등록증 가리는 중');
    expect(notice.lines).toEqual([
      '12/22(화) 15:00에 받은 등록증이에요. 등록증 AI 한도를 넘어서 기다려요. 한도가 다시 생기면 바로 확인해요.',
      '가릴 때까지 등록증을 열거나 승인할 수 없어요. 국세청 확인과 원장님이 적은 값은 먼저 볼 수 있어요.',
      '12/29(화) 15:00까지 가리지 못하면 새 파일을 지우고 원장님께 다시 발급을 안내해요.',
    ]);
  });

  it('승인된 샵은 가릴 때까지 지금 등록증을 쓴다고 한다', () => {
    const notice = docWaitNotice({
      state: 'waiting',
      reason: 'ai_unavailable',
      uploadedAt: UPLOADED,
      deadline: DEADLINE,
      keepsOldDoc: true,
    });
    expect(notice.title).toBe('새 등록증 가리는 중');
    expect(notice.lines[0]).toBe(
      '12/22(화) 15:00에 받은 새 등록증이에요. AI 오류로 확인하지 못해서, 정기 작업이 시간을 두고 다시 확인해요.',
    );
    expect(notice.lines[1]).toBe('가릴 때까지 지금 등록증을 그대로 써요.');
  });

  it('AI 심사 중이면 심사가 확인한다고 한다', () => {
    const notice = docWaitNotice({
      state: 'waiting',
      reason: 'reviewing',
      uploadedAt: UPLOADED,
      deadline: DEADLINE,
      keepsOldDoc: false,
    });
    expect(notice.lines[0]).toContain('AI 입점 심사가 확인하고 있어요.');
  });

  it('끝내 못 가렸으면 다시 받아야 한다고 하고, 지운 때와 원장님께 알린 것을 말한다', () => {
    expect(docWaitNotice({ state: 'gave_up', gaveUpAt: DEADLINE })).toEqual({
      title: '등록증을 다시 받아야 해요',
      lines: [
        '새 등록증의 주민등록번호 뒷자리를 끝내 가리지 못해서 12/29(화) 15:00에 파일을 지웠어요.',
        '원장님께는 사업자등록증을 다시 발급해 달라고 알렸어요.',
      ],
    });
  });
});

describe('대시보드 카드와 한도 경고', () => {
  it('이유별 건수와 샵 한 줄(이유·기한)', () => {
    expect(docWaitCountText({ ai_limit: 2, ai_unavailable: 0 })).toBe('AI 한도 2건 · AI 오류 0건');
    expect(docWaitShopText({ reason: 'ai_unavailable', deadline: DEADLINE })).toBe(
      'AI 오류 · 12/29(화) 15:00까지',
    );
    expect(DOC_WAIT_REASON_LABELS.ai_limit).toBe('AI 한도');
  });

  it('기한 날수는 정책 값을 쓴다', () => {
    expect(DOC_WAIT_CARD.description).toContain(`${BUSINESS_DOC_WAIT_DAYS}일 안에`);
    expect(docWaitLimitWarning(3)).toBe(
      `등록증 AI 한도를 넘어서 가리지 못한 새 등록증이 3건 있어요. ${BUSINESS_DOC_WAIT_DAYS}일 안에 가리지 못하면 지우고 다시 받아야 해요`,
    );
  });
});
