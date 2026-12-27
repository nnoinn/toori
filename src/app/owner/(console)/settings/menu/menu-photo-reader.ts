// 메뉴판 사진 읽기 (S-109). 서버에서만 부른다. 사진은 읽는 데만 쓰고 저장하지 않는다.
// 진짜 AI 읽기: AI 키(ANTHROPIC_API_KEY)가 있으면 AI 파일 읽기 공통 함수 readFilesWithAi(연결 30, #756, 강규민)로 읽는다.
//   메뉴판 지시문·AI 답 모양·답 정리·실패 안내는 menu-photo-ai.ts에 있다. 모델·사진 수·한도·다시 부르기·기록은 공통 함수가 지킨다(기술 가이드 2장)
// 로컬 개발(NODE_ENV=development)에서 .env.local에 DEV_FAKE_MENU_PHOTO=1을 적으면 키가 있어도 AI를 부르지 않고 예시 결과를 돌려준다.
//   DEV_FAKE_MENU_PHOTO=unreadable이면 "읽지 못했어요" 실패를 돌려준다(실패 화면 확인용). 배포 주소에서는 이 값을 보지 않는다
// 키가 없으면(자동 테스트·GitHub 검사 포함) 읽기 함수가 없어서 메뉴·가격표 화면에 [사진으로 등록] 버튼이 보이지 않는다.

import 'server-only';

import { fail, ok, type Result } from '@/lib/result';
import { isAiAvailable, readFilesWithAi, recheckReaderFor } from '@/server/ai/read-files';
import type { ShopCategory, UploadContentType } from '@/server/policy';

import { MENU_PHOTO_ERRORS, type ReadMenuItem } from './menu-photo';
import { createMenuPhotoAiReader } from './menu-photo-ai';

export type MenuPhoto = { bytes: Uint8Array; mediaType: UploadContentType };

/**
 * 사진 한 장에서 메뉴 줄을 읽는다. 업종을 받아 서비스 종류를 그 업종 목록에서 추천한다.
 * ownerId는 그 샵 원장님(owners.id)이다. 매니저가 불러도 같다. AI 공통 함수가 원장님마다 한도를 세고 기록에 남긴다
 */
export type MenuPhotoReader = (
  photo: MenuPhoto,
  category: ShopCategory,
  ownerId: string,
) => Promise<Result<ReadMenuItem[]>>;

/**
 * 지금 쓸 수 있는 읽기 함수. 없으면 null(버튼을 숨긴다).
 * 로컬 개발의 예시 결과(DEV_FAKE_MENU_PHOTO)가 먼저고, 그다음 AI 키가 있으면 진짜 AI 읽기(공통 함수의 isAiAvailable과 같은 조건)다
 */
export function getMenuPhotoReader(): MenuPhotoReader | null {
  if (process.env.NODE_ENV === 'development') {
    const fake = process.env.DEV_FAKE_MENU_PHOTO;
    if (fake === '1') return readSampleMenu;
    if (fake === 'unreadable')
      return async () => fail('MENU_PHOTO_UNREADABLE', MENU_PHOTO_ERRORS.unreadable);
  }
  // 2차 확인 읽기 함수는 운영에서만 있다(그 밖에서는 null이라 다시 읽지 않는다, 12/16 #869)
  return isAiAvailable()
    ? createMenuPhotoAiReader(readFilesWithAi, recheckReaderFor('menu_photo'))
    : null;
}

/** 로컬 개발용 예시 결과. 확인할 것(이름·가격·소요 시간을 못 읽음, 흐려서 확실하지 않음, 짐작한 시간, 범위 가격, 추가 요금, 이미 있는 메뉴)이 골고루 나오게 했다 */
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
  durationGuessed: false,
  serviceType: null,
  note: '',
  unsure: false,
  options: [],
  ...value,
});

const SAMPLE: Record<ShopCategory, ReadMenuItem[]> = {
  hair: [
    item({
      name: '여성 커트',
      price: 25000,
      durationMinutes: 60,
      durationGuessed: true,
      serviceType: 'cut',
      note: '샴푸 포함',
    }),
    item({ name: '남성   커트', price: 15000, priceRange: '15,000~20,000', serviceType: 'cut' }),
    item({
      name: '셋팅펌',
      price: 120000,
      durationMinutes: 150,
      serviceType: 'perm',
      options: [
        { name: '어깨 아래 기장', amount: 20000, group: '기장 추가' },
        { name: '가슴 아래 기장', amount: null, group: '기장 추가' },
      ],
    }),
    item({ name: '', price: 30000, durationMinutes: 60, serviceType: 'perm' }),
    item({
      name: '뿌리 염색',
      price: 55000,
      durationMinutes: 80,
      serviceType: 'color',
      unsure: true,
    }),
    item({ name: '매직 스트레이트', price: null, serviceType: 'perm', note: '기장에 따라 다름' }),
    item({ name: '두피 스케일링', price: 35000, serviceType: 'clinic' }),
  ],
  nail_lash: [
    item({ name: '젤네일 원컬러', price: 40000, serviceType: 'gel_nail' }),
    item({ name: '프렌치 젤', price: 50000, durationMinutes: 75, serviceType: 'gel_nail' }),
    item({ name: '손 케어', price: 15000, serviceType: 'nail_care', unsure: true }),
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
