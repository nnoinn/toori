// 메뉴판 사진 읽기 (S-109). 서버에서만 부른다. 사진은 읽는 데만 쓰고 저장하지 않는다.
// 진짜 AI 읽기는 nnoinn이 API 키를 준 뒤 다음 PR에서 붙인다(docs/roadmap.md 4-1 "S-109 AI 이미지 읽기 API 키").
// 그 전에는 로컬 개발(NODE_ENV=development)에서 .env.local에 DEV_FAKE_MENU_PHOTO=1을 적었을 때만 예시 결과를 돌려준다.
// DEV_FAKE_MENU_PHOTO=unreadable이면 "읽지 못했어요" 실패를 돌려준다(실패 화면 확인용).
// 배포 주소와 테스트에서는 읽기 함수가 없어서 메뉴·가격표 화면에 [사진으로 등록] 버튼이 보이지 않는다.

import 'server-only';

import { fail, ok, type Result } from '@/lib/result';
import type { ShopCategory, UploadContentType } from '@/server/policy';

import type { ReadMenuItem } from './menu-photo';

export type MenuPhoto = { bytes: Uint8Array; mediaType: UploadContentType };

/** 사진 한 장에서 메뉴 줄을 읽는다. 업종을 받아 서비스 종류를 그 업종 목록에서 추천한다 */
export type MenuPhotoReader = (
  photo: MenuPhoto,
  category: ShopCategory,
) => Promise<Result<ReadMenuItem[]>>;

export const MENU_PHOTO_UNREADABLE =
  '사진에서 메뉴를 읽지 못했어요. 메뉴판 글자가 잘 보이게 다시 찍어 올려 주세요';

/** 지금 쓸 수 있는 읽기 함수. 없으면 null(버튼을 숨긴다) */
export function getMenuPhotoReader(): MenuPhotoReader | null {
  if (process.env.NODE_ENV !== 'development') return null;
  const fake = process.env.DEV_FAKE_MENU_PHOTO;
  if (fake === '1') return readSampleMenu;
  if (fake === 'unreadable')
    return async () => fail('MENU_PHOTO_UNREADABLE', MENU_PHOTO_UNREADABLE);
  return null;
}

/** 로컬 개발용 예시 결과. 확인할 것(범위 가격·소요 시간 없음·이미 있는 메뉴)이 골고루 나오게 했다 */
async function readSampleMenu(
  _photo: MenuPhoto,
  category: ShopCategory,
): Promise<Result<ReadMenuItem[]>> {
  // 진짜 읽기처럼 잠깐 기다린다(읽는 중 화면 확인용)
  await new Promise((resolve) => setTimeout(resolve, 800));
  return ok(SAMPLE[category]);
}

const item = (value: Partial<ReadMenuItem> & Pick<ReadMenuItem, 'name'>): ReadMenuItem => ({
  price: null,
  priceRange: '',
  durationMinutes: null,
  serviceType: null,
  note: '',
  ...value,
});

const SAMPLE: Record<ShopCategory, ReadMenuItem[]> = {
  hair: [
    item({ name: '여성 커트', price: 25000, serviceType: 'cut', note: '샴푸 포함' }),
    item({ name: '남성   커트', price: 15000, priceRange: '15,000~20,000', serviceType: 'cut' }),
    item({ name: '셋팅펌', price: 120000, durationMinutes: 150, serviceType: 'perm' }),
    item({ name: '뿌리 염색', price: 55000, durationMinutes: 80, serviceType: 'color' }),
    item({ name: '매직 스트레이트', price: null, serviceType: 'perm', note: '기장에 따라 다름' }),
    item({ name: '두피 스케일링', price: 35000, serviceType: 'clinic' }),
  ],
  nail_lash: [
    item({ name: '젤네일 원컬러', price: 40000, serviceType: 'gel_nail' }),
    item({ name: '프렌치 젤', price: 50000, durationMinutes: 75, serviceType: 'gel_nail' }),
    item({ name: '손 케어', price: 15000, serviceType: 'nail_care' }),
    item({
      name: '속눈썹 연장',
      price: 60000,
      priceRange: '60,000~80,000',
      serviceType: 'lash_extension',
    }),
    item({ name: '속눈썹 펌', price: 45000, durationMinutes: 60, serviceType: 'lash_perm' }),
    item({ name: '젤 제거', price: null, note: '타샵 제거 별도' }),
  ],
};
