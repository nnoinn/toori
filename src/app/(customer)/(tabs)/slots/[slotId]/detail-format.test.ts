import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  AGREED_CANCEL_REFUND_RATE,
  NO_SHOW_PENALTY_RATE,
  OWNER_FAULT_COUPON_AMOUNT,
  REFUND_BANDS,
} from '@/server/policy';

import {
  formatBusinessHours,
  movedPhotoIndex,
  photoIndexAt,
  photoStepForKey,
  refundPolicyLines,
  refundPolicyNotes,
  safeExternalUrl,
  slotPhotoRows,
  telHref,
  OTHER_SLOT_COUNT,
  otherShopItems,
} from './detail-format';
import type { ListItem } from '@/features/map/slot-list/types';

describe('매물 상세 사진(C-309 ②)', () => {
  const photo = (path: string, menuId: string | null) => ({ storagePath: path, menuId });
  const rows = [
    photo('main', null),
    photo('cut-1', 'cut'),
    photo('perm-1', 'perm'),
    photo('cut-2', 'cut'),
  ];

  it('그 매물 메뉴의 시술 사진만, 받은 순서 그대로', () => {
    expect(slotPhotoRows(rows, 'cut').map((row) => row.storagePath)).toEqual(['cut-1', 'cut-2']);
  });

  it('그 메뉴에 묶인 사진이 없으면 샵 사진 전체', () => {
    expect(slotPhotoRows(rows, 'color')).toEqual(rows);
    expect(slotPhotoRows(rows, null)).toEqual(rows);
    expect(slotPhotoRows([], 'cut')).toEqual([]);
  });
});

describe('사진 번호', () => {
  it('스크롤 위치에서 가장 가까운 사진', () => {
    expect(photoIndexAt(0, 600, 3)).toBe(0);
    expect(photoIndexAt(600, 600, 3)).toBe(1);
    expect(photoIndexAt(1190, 600, 3)).toBe(2);
    expect(photoIndexAt(280, 600, 3)).toBe(0);
  });

  it('범위를 벗어나지 않는다(화면 끝에서 튕길 때)', () => {
    expect(photoIndexAt(-30, 600, 3)).toBe(0);
    expect(photoIndexAt(2000, 600, 3)).toBe(2);
  });

  it('칸 폭을 못 재거나 사진이 없으면 첫 장', () => {
    expect(photoIndexAt(300, 0, 3)).toBe(0);
    expect(photoIndexAt(300, 600, 0)).toBe(0);
  });
});

describe('사진 크게 보기 넘기기', () => {
  it('←는 이전, →는 다음, 다른 키는 넘기지 않는다', () => {
    expect(photoStepForKey('ArrowLeft')).toBe(-1);
    expect(photoStepForKey('ArrowRight')).toBe(1);
    expect(photoStepForKey('Enter')).toBeNull();
    expect(photoStepForKey('ArrowUp')).toBeNull();
  });

  it('한 장씩 옮기고 첫 장·마지막 장을 넘지 않는다(돌아서 처음으로 가지 않는다)', () => {
    expect(movedPhotoIndex(0, 1, 3)).toBe(1);
    expect(movedPhotoIndex(2, -1, 3)).toBe(1);
    expect(movedPhotoIndex(0, -1, 3)).toBe(0);
    expect(movedPhotoIndex(2, 1, 3)).toBe(2);
  });

  it('사진이 없으면 첫 장', () => {
    expect(movedPhotoIndex(0, 1, 0)).toBe(0);
  });
});

describe('영업시간', () => {
  it('캘린더처럼 일요일부터 토요일까지 7줄, 입력 안 한 요일은 "정보 없음"(11/15 nnoinn, #437)', () => {
    const rows = formatBusinessHours([
      { weekday: 1, open: '10:00', close: '20:00' },
      { weekday: 0, closed: true },
      { weekday: 6, closed: true },
    ]);
    expect(rows?.map((row) => `${row.label} ${row.text}`)).toEqual([
      '일 휴무',
      '월 10:00 ~ 20:00',
      '화 정보 없음',
      '수 정보 없음',
      '목 정보 없음',
      '금 정보 없음',
      '토 휴무',
    ]);
  });

  it('비어 있거나 모양이 틀리면 null(칸 숨김)', () => {
    expect(formatBusinessHours([])).toBeNull();
    expect(formatBusinessHours(null)).toBeNull();
    expect(formatBusinessHours([{ weekday: 9, open: '10:00', close: '20:00' }])).toBeNull();
    expect(formatBusinessHours([{ weekday: 1, open: '25:00', close: '20:00' }])).toBeNull();
    // 시각은 HH:MM 그대로만(앞뒤에 글자가 더 붙으면 버린다), 요일은 0(일)~6(토)만
    expect(formatBusinessHours([{ weekday: 1, open: '110:00', close: '20:00' }])).toBeNull();
    expect(formatBusinessHours([{ weekday: 1, open: '10:00', close: '20:005' }])).toBeNull();
    expect(formatBusinessHours([{ weekday: -1, closed: true }])).toBeNull();
    expect(formatBusinessHours([{ weekday: 7, closed: true }])).toBeNull();
  });

  it('같은 요일이 두 번 있으면 앞의 것만', () => {
    const rows = formatBusinessHours([
      { weekday: 2, open: '09:00', close: '18:00' },
      { weekday: 2, closed: true },
    ]);
    expect(rows?.find((row) => row.weekday === 2)?.text).toBe('09:00 ~ 18:00');
  });

  it('다음 날 닫으면 닫는 시각에 (익일), 여는·닫는 시각이 같으면 24시간 영업', () => {
    const rows = formatBusinessHours([
      { weekday: 1, open: '18:00', close: '02:00' },
      { weekday: 2, open: '00:00', close: '00:00' },
      { weekday: 3, open: '09:00', close: '09:00' },
      { weekday: 4, open: '18:00', close: '00:00' },
      { weekday: 5, open: '00:00', close: '02:00' },
    ]);
    // 월~금 줄(맨 앞은 일요일)
    expect(rows?.slice(1, 6).map((row) => row.text)).toEqual([
      '18:00 ~ 02:00(익일)',
      '24시간 영업',
      '24시간 영업',
      '18:00 ~ 00:00(익일)',
      // 자정에 열어 새벽에 닫으면 같은 날이라 (익일)이 없다
      '00:00 ~ 02:00',
    ]);
  });
});

describe('외부 링크', () => {
  it('https 주소만 받는다', () => {
    expect(safeExternalUrl('https://instagram.com/toori_shop')).toBe(
      'https://instagram.com/toori_shop',
    );
    expect(safeExternalUrl(' https://naver.me/abc ')).toBe('https://naver.me/abc');
  });

  it('위험하거나 이상한 주소는 숨긴다', () => {
    for (const value of [
      'javascript:alert(1)',
      'http://instagram.com/x',
      'data:text/html,hi',
      'instagram.com/x',
      '',
      null,
      undefined,
    ]) {
      expect(safeExternalUrl(value)).toBeNull();
    }
  });
});

describe('전화 링크', () => {
  it('숫자만 남긴다', () => {
    expect(telHref('031-123-4567')).toBe('tel:0311234567');
    expect(telHref('123')).toBeNull();
    // 8자리 대표번호(예: 1588-1234)까지 건다. 7자리 이하는 전화번호로 보지 않는다
    expect(telHref('1588-1234')).toBe('tel:15881234');
    expect(telHref('123-4567')).toBeNull();
  });
});

describe('환불 규정 안내', () => {
  it('정책값으로 만든 3구간이 결제 동의 문구(consent-texts.md 3장)와 글자까지 같다', () => {
    expect(refundPolicyLines(REFUND_BANDS, NO_SHOW_PENALTY_RATE)).toEqual([
      '24시간 이상 남음: 70% 환불(위약금 30%)',
      '6시간 이상 24시간 미만: 50% 환불(위약금 50%)',
      '6시간 미만·노쇼: 환불 없음',
    ]);
  });

  it('경계는 "N시간 이상"이 위 구간이다(딱 6시간 남으면 50% 환불)', () => {
    const [, middle, last] = refundPolicyLines(REFUND_BANDS, NO_SHOW_PENALTY_RATE);
    expect(middle.startsWith('6시간 이상')).toBe(true);
    expect(last.startsWith('6시간 미만')).toBe(true);
    // 정책값의 구간 경계와 문구가 같은 숫자를 쓴다
    expect(REFUND_BANDS.map((band) => band.minHoursLeft)).toEqual([24, 6, 0]);
  });

  it('정책값이 바뀌면 문구도 바뀐다. 노쇼 위약금과 다르면 "·노쇼"를 붙이지 않는다', () => {
    expect(
      refundPolicyLines(
        [
          { minHoursLeft: 48, penaltyRate: 10 },
          { minHoursLeft: 12, penaltyRate: 40 },
          { minHoursLeft: 0, penaltyRate: 100 },
        ],
        90,
      ),
    ).toEqual([
      '48시간 이상 남음: 90% 환불(위약금 10%)',
      '12시간 이상 48시간 미만: 60% 환불(위약금 40%)',
      '12시간 미만: 환불 없음',
    ]);
  });

  it('"·노쇼"는 마지막 구간 줄에만 붙인다(앞 구간의 위약금이 노쇼와 같아도)', () => {
    expect(
      refundPolicyLines(
        [
          { minHoursLeft: 24, penaltyRate: 30 },
          { minHoursLeft: 6, penaltyRate: 100 },
          { minHoursLeft: 0, penaltyRate: 100 },
        ],
        100,
      ),
    ).toEqual([
      '24시간 이상 남음: 70% 환불(위약금 30%)',
      '6시간 이상 24시간 미만: 환불 없음',
      '6시간 미만·노쇼: 환불 없음',
    ]);
  });

  it('동의 문구 3장의 환불 규정과 줄 수·순서까지 같다(문서에 더한 줄이 화면에서 빠지면 알려 준다)', () => {
    const doc = readFileSync(join(process.cwd(), 'docs/legal/consent-texts.md'), 'utf8');
    // 3장 화면 모양에서 '환불 규정' 제목 다음 줄부터 첫 빈 줄 앞까지
    const lines = doc.slice(doc.indexOf('## 3.')).split(/\r?\n/);
    const start = lines.indexOf('환불 규정') + 1;
    const written = lines.slice(start, lines.indexOf('', start));
    const notes = refundPolicyNotes(OWNER_FAULT_COUPON_AMOUNT, AGREED_CANCEL_REFUND_RATE);
    expect(written).toEqual([
      ...notes.before,
      ...refundPolicyLines(REFUND_BANDS, NO_SHOW_PENALTY_RATE).map((line) => `- ${line}`),
      ...notes.after,
    ]);
  });

  it('앞뒤 안내 문구는 결제 동의 문구 3장과 같고, 쿠폰 금액과 합의 후 취소 환불 비율은 정책값', () => {
    expect(refundPolicyNotes(OWNER_FAULT_COUPON_AMOUNT, AGREED_CANCEL_REFUND_RATE)).toEqual({
      before: [
        '임박 특가 상품이라 결제 직후에도 무료 취소가 되지 않아요.',
        '서비스 시작까지 남은 시간에 따라 환불돼요.',
      ],
      after: [
        '원장님 사정으로 취소되면 전액 환불하고 3,000원 쿠폰을 드려요.',
        '원장님과 합의해 취소하면 결제한 금액의 50%를 환불해요.',
      ],
    });
    expect(refundPolicyNotes(5000, 40).after).toEqual([
      '원장님 사정으로 취소되면 전액 환불하고 5,000원 쿠폰을 드려요.',
      '원장님과 합의해 취소하면 결제한 금액의 40%를 환불해요.',
    ]);
  });
});

describe('이 샵의 다른 매물(11/18 회의 피드백 5번)', () => {
  const slot = (slotId: string): ListItem => ({
    kind: 'slot',
    slotId,
    shopId: 'shop',
    shopName: '샵',
    category: '미용실',
    menuName: '커트',
    designerName: null,
    startAt: '2026-11-19T02:00:00.000Z',
    listPrice: 20000,
    salePrice: 14000,
    discountRate: 30,
    imageUrl: null,
    distanceMeters: 0,
    badges: [],
  });
  const window: ListItem = {
    kind: 'window',
    windowId: 'w',
    shopId: 'shop',
    shopName: '샵',
    category: '미용실',
    firstMenuName: '커트',
    menuCount: 2,
    designerNames: [],
    startAt: '2026-11-19T04:00:00.000Z',
    endAt: '2026-11-19T09:00:00.000Z',
    maxDiscountRate: 30,
    minSalePrice: 10000,
    imageUrl: null,
    distanceMeters: 0,
  };
  const ids = (items: ListItem[]) =>
    items.map((item) => (item.kind === 'slot' ? item.slotId : item.windowId));

  it('지금 보는 매물은 빼고 받은 순서 그대로, 시간대 매물도 넣는다', () => {
    expect(ids(otherShopItems([slot('a'), slot('now'), window, slot('b')], 'now'))).toEqual([
      'a',
      'w',
      'b',
    ]);
  });

  it(`앞에서 ${OTHER_SLOT_COUNT}개까지만`, () => {
    const many = ['1', '2', '3', '4', '5', '6', '7'].map(slot);
    expect(ids(otherShopItems(many, 'now'))).toEqual(['1', '2', '3', '4', '5']);
  });
});
