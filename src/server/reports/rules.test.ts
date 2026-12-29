// 신고(C-311)의 순수 규칙: 대상 모양과 사유·메모 검사.
// 기댓값의 근거: docs/stage3-spec.md C-311, #616(신고 표·사유), #684(정찬형 제안: 사유 5개, 기타는 메모 필수·다른 사유도 메모 선택, 메모 1,000자)

import { describe, expect, it } from 'vitest';

import { REPORT_REASONS } from '@/db/schema/feedback';
import { REPORT_MEMO_LIMIT } from '@/server/policy/reports';

import { checkReportInput, REPORT_REASON_LABELS, toReportTarget } from './rules';

const ID = '4d5e6f7a-8b9c-4d0e-8f1a-2b3c4d5e6f7a';

describe('신고 대상 모양', () => {
  it('매물·시간대·샵 중 하나이고 id가 uuid여야 한다(대문자는 소문자로)', () => {
    expect(toReportTarget({ kind: 'slot', id: ID })).toEqual({ kind: 'slot', id: ID });
    expect(toReportTarget({ kind: 'window', id: ID.toUpperCase() })).toEqual({
      kind: 'window',
      id: ID,
    });
    expect(toReportTarget({ kind: 'shop', id: ID })).toEqual({ kind: 'shop', id: ID });
    expect(toReportTarget({ kind: 'reservation', id: ID })).toBeNull();
    // id 앞이나 뒤에 다른 글자가 붙어도 id가 아니다
    for (const id of ['x', `x${ID}`, `${ID}x`, 1]) {
      expect(toReportTarget({ kind: 'slot', id }), String(id)).toBeNull();
    }
    expect(toReportTarget(undefined)).toBeNull();
  });
});

describe('신고 사유와 메모', () => {
  it('사유는 5개 중 하나이고 이름표가 모두 있다(이름표 키가 DB 사유 목록과 같다)', () => {
    expect(Object.keys(REPORT_REASON_LABELS).sort()).toEqual([...REPORT_REASONS].sort());
    // 이름표 키로 사유를 보므로, 객체가 원래 가진 이름(toString 등)은 사유가 아니다
    expect(checkReportInput({ reason: 'toString', memo: '' })).toEqual({
      ok: false,
      problem: 'REASON',
    });
    expect(REPORT_REASON_LABELS.undisclosed_extra_charge).toBe('안내 없는 추가 요금');
    expect(checkReportInput({ reason: 'spam', memo: '' })).toEqual({
      ok: false,
      problem: 'REASON',
    });
    expect(checkReportInput({ reason: undefined, memo: '' })).toEqual({
      ok: false,
      problem: 'REASON',
    });
  });

  it('기타는 메모가 꼭 있어야 한다(공백만이면 빈칸)', () => {
    expect(checkReportInput({ reason: 'other', memo: '   ' })).toEqual({
      ok: false,
      problem: 'MEMO_REQUIRED',
    });
    expect(checkReportInput({ reason: 'other', memo: ' 사진이 다른 샵 ' })).toEqual({
      ok: true,
      data: { reason: 'other', memo: '사진이 다른 샵' },
    });
  });

  it('다른 사유는 메모 없이도 되고, 적으면 다듬어 남긴다. 비면 null', () => {
    expect(checkReportInput({ reason: 'fake_info', memo: '' })).toEqual({
      ok: true,
      data: { reason: 'fake_info', memo: null },
    });
    expect(checkReportInput({ reason: 'fake_info', memo: null })).toEqual({
      ok: true,
      data: { reason: 'fake_info', memo: null },
    });
    expect(
      checkReportInput({ reason: 'undisclosed_extra_charge', memo: ' 기장 추가 1만 원 ' }),
    ).toEqual({ ok: true, data: { reason: 'undisclosed_extra_charge', memo: '기장 추가 1만 원' } });
  });

  it('메모는 다듬은 글자 수로 상한(1,000자)까지 받는다', () => {
    expect(checkReportInput({ reason: 'other', memo: '가'.repeat(REPORT_MEMO_LIMIT) }).ok).toBe(
      true,
    );
    expect(
      checkReportInput({ reason: 'other', memo: ` ${'가'.repeat(REPORT_MEMO_LIMIT)} ` }).ok,
    ).toBe(true);
    expect(
      checkReportInput({ reason: 'offensive', memo: '가'.repeat(REPORT_MEMO_LIMIT + 1) }),
    ).toEqual({ ok: false, problem: 'MEMO_TOO_LONG' });
  });
});
