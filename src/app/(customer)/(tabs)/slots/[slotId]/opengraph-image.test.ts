import sharp from 'sharp';
import { describe, expect, it, vi } from 'vitest';

import { MENU_LIMITS } from '@/app/owner/(console)/settings/menu/menu';
import { SHOP_PROFILE_LIMITS } from '@/app/owner/(console)/settings/shop/shop-profile';

const { selectSlotDetail } = vi.hoisted(() => ({ selectSlotDetail: vi.fn() }));
vi.mock('./queries', () => ({ selectSlotDetail }));
vi.mock('@/db', () => ({ getDb: () => null }));
vi.mock('@/lib/request-time', () => ({
  getRequestNow: () => Promise.resolve(new Date('2026-11-27T02:00:00.000Z')),
}));

import Image, { size } from './opengraph-image';

const SLOT_ID = 'ad635ed6-84dd-42db-b947-6db51c232504';

/** 이 이름들로 미리보기 그림을 실제로 그린다. 시작 시각과 금액은 늘 같다 */
async function draw(menuName: string, shopName: string): Promise<Buffer> {
  selectSlotDetail.mockResolvedValue({
    slotId: SLOT_ID,
    startAt: '2026-11-28T02:00:00.000Z',
    listPrice: 9_999_000,
    salePrice: 8_999_100,
    discountRate: 10,
    menu: { name: menuName },
    shop: { name: shopName },
  });
  const response = await Image({ params: Promise.resolve({ slotId: SLOT_ID }) });
  return Buffer.from(await response.arrayBuffer());
}

type Area = { left: number; top: number; width: number; height: number };
const area = (png: Buffer, at: Area) => sharp(png).removeAlpha().extract(at).raw().toBuffer();
/** 이름이 길어도 그대로여야 하는 곳. 메뉴·샵 이름과 가격은 로고 아래에서 시작 시각 위까지에 들어간다 */
const FIXED: [string, Area][] = [
  ['로고와 그 아래 빈 줄', { left: 0, top: 0, width: size.width, height: 134 }],
  ['시작 시각과 맨 아래 초록 줄', { left: 0, top: 485, width: size.width, height: 145 }],
  ['오른쪽 끝', { left: size.width - 24, top: 0, width: 24, height: size.height }],
];

const LONG_NAMES = [
  ['한글', '가나다라마바사아자차카타파하'.repeat(20)],
  ['띄어쓰기 없는 영어', 'W'.repeat(200)],
];

describe('매물 미리보기 그림 (C-310)', () => {
  // 메뉴 이름이 세 줄이 되면 시작 시각 칸이 납작하게 눌리고 로고가 샵 이름에 붙었다. 띄어쓰기 없는 영어는 그림 밖으로 나갔다(#1012 18번)
  it.each(LONG_NAMES)(
    '적을 수 있는 가장 긴 이름(%s)이어도 로고와 시작 시각 자리는 짧은 이름과 같고 글자가 그림 밖으로 나가지 않는다',
    async (_, text) => {
      const short = await draw('여성 커트', '샘플 헤어');
      const long = await draw(
        text.slice(0, MENU_LIMITS.name),
        text.slice(0, SHOP_PROFILE_LIMITS.name),
      );
      const moved: string[] = [];
      for (const [name, at] of FIXED) {
        if (!(await area(long, at)).equals(await area(short, at))) moved.push(name);
      }
      expect(moved).toEqual([]);
    },
  );
});
