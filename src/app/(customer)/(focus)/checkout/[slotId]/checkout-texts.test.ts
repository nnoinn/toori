import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { SITE_NAME } from '@/lib/site';
import { CHECKOUT_CONSENT_VERSIONS } from '@/server/policy';

import {
  BOOKER_INFO_REFUSAL_NOTE,
  bookerInfoConsentLabel,
  bookerInfoRows,
  EXTRA_OPTIONS_CONSENT_NOTE,
  intermediaryNotice,
  PICKED_OPTIONS_NO_DISCOUNT,
  PICKED_OPTIONS_TITLE,
  REFUND_AND_OPTIONS_CONSENT_LABEL,
  REFUND_CONSENT_LABEL,
  refundConsentLabel,
} from './checkout-texts';

// 화면 문구가 동의 문구 초안(docs/legal/consent-texts.md 3장)과 어긋나지 않는지 본다
const consentDoc = readFileSync(join(process.cwd(), 'docs/legal/consent-texts.md'), 'utf8');
/** 문서 3장(결제 화면 환불 규정 동의, 3-1 예약자 정보 제공 동의 "보기" 포함) */
const section3 = consentDoc.slice(consentDoc.indexOf('## 3.'), consentDoc.indexOf('## 4.'));
/** 3장 화면 모양의 체크박스 줄(위에서부터 환불 규정, 예약자 정보 제공, 추가 요금 옵션이 있을 때의 환불 규정) */
const checkboxLines = section3.split(/\r?\n/).filter((line) => line.startsWith('[ ] '));

describe('예약 확인 동의 문구 (동의 문구 3장)', () => {
  it('필수 동의 2개가 문서 문구와 같다(체크박스 줄 그대로)', () => {
    expect(checkboxLines[0]).toBe(`[ ] ${REFUND_CONSENT_LABEL}`);
    expect(checkboxLines[1]).toBe(`[ ] ${bookerInfoConsentLabel('{샵 이름}')}   보기 >`);
  });

  it('예약자 정보 제공 "보기" 표가 문서 3-1과 같다(칸 이름과 값, 표 아래 거부 안내)', () => {
    const rows = bookerInfoRows('{샵 이름}');
    expect(section3).toContain(`| ${rows.map((item) => item.label).join(' | ')} |`);
    expect(section3).toContain(`| ${rows.map((item) => item.value).join(' | ')} |`);
    const refusal = section3
      .split(/\r?\n/)
      .find((line) => line.startsWith('동의하지 않을 수 있어요'));
    expect(BOOKER_INFO_REFUSAL_NOTE).toBe(refusal);
  });

  it('예약한 샵에는 이름·휴대폰 번호·예약 내용만 주고 닉네임은 주지 않는다(#375, 11/13)', () => {
    const items = bookerInfoRows('샘플 헤어').find((row) => row.label === '항목');
    expect(items?.value).toBe('이름, 휴대폰 번호, 예약 내용');
  });

  it('예약자 정보 항목이 바뀌었으니 동의 문구 버전을 올렸다(#375)', () => {
    expect(CHECKOUT_CONSENT_VERSIONS.bookerInfo).toBe('draft-2026-11');
  });

  it('추가 요금 옵션이 있는 매물은 첫 체크박스 문구만 바뀌고, 옵션이 없으면 지금 그대로다(S-111)', () => {
    expect(checkboxLines[2]).toBe(`[ ] ${REFUND_AND_OPTIONS_CONSENT_LABEL}`);
    expect(refundConsentLabel(true)).toBe(REFUND_AND_OPTIONS_CONSENT_LABEL);
    expect(refundConsentLabel(false)).toBe(REFUND_CONSENT_LABEL);
  });

  it('고른 옵션 제목과 옵션 안내가 문서 3장과 같다(S-111)', () => {
    const lines = section3.split(/\r?\n/);
    expect(lines).toContain(`${PICKED_OPTIONS_TITLE}(${PICKED_OPTIONS_NO_DISCOUNT})`);
    expect(lines).toContain(EXTRA_OPTIONS_CONSENT_NOTE);
  });

  it('통신판매중개자 안내에 서비스 이름과 샵 이름이 들어간다', () => {
    const notice = intermediaryNotice('샘플 헤어');
    expect(notice.startsWith(SITE_NAME)).toBe(true);
    expect(notice).toContain('서비스에 대한 책임은 샘플 헤어에 있어요.');
    expect(consentDoc).toContain(intermediaryNotice('{샵 이름}').replace(SITE_NAME, '투리'));
  });
});
