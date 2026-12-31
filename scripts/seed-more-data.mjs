// 디자인을 볼 때 쓰는 샘플(12/29 nnoinn): 아주 긴 이름, 옵션이 많은 메뉴, 매물이 많은 샵, 비어 있는 샵, 상태마다 다른 예약.
// 시드(seed-data.mjs)와 달리 지우지 않고 더하기만 한다: npm run db:seed:more -- --yes (scripts/seed-more.mjs).
// 계정은 시드처럼 @seed.test이고 샘플 계정 로그인 화면(/dev/login)에 나온다. E2E와 DB 테스트의 시드에는 넣지 않는다.

import {
  DANWON,
  HAIR_HOURS,
  INSTAGRAM,
  NAIL_HOURS,
  NAVER_PLACE,
  SANGNOK,
  SEED_EMAIL_DOMAIN,
} from './seed-data.mjs';

const option = (name, amount, group) => ({ name, amount, ...(group ? { group } : {}) });

const LONG_DESCRIPTION = [
  '글자가 아주 길 때 화면이 어떻게 보이는지 확인하려고 만든 샘플 샵이에요.',
  '중앙역 2번 출구에서 걸어서 3분이고, 건물 뒤에 두 시간 무료 주차장이 있어요. 엘리베이터는 3층까지만 올라가서 4층은 계단으로 와 주세요.',
  '',
  '• 처음 오신 분은 상담에 10분쯤 걸려요\n• 어깨 아래로 내려오는 머리는 기장 추가가 있어요\n• 두피가 예민하면 예약할 때 옵션에서 저자극 약을 골라 주세요',
  '',
  '펌이나 염색을 하고 48시간 동안은 머리를 감지 않는 것이 좋아요. 시술한 날에는 모자를 쓰거나 머리를 묶지 말아 주세요. 궁금한 것은 샵으로 전화해 주시면 디자이너가 직접 알려 드려요. '.repeat(3).trim(),
].join('\n');

const LONG_MENU_DESCRIPTION =
  '모발 상태를 보고 약의 세기를 정해요. 손상이 심하면 클리닉을 먼저 권해 드릴 수 있어요. 어깨선 아래는 기장 추가가 있고, 숱이 많으면 30분쯤 더 걸려요.\n'.repeat(4).trim();

const HAIR_LENGTH = [
  option('어깨선까지', 10000, '기장 추가'),
  option('가슴선까지', 20000, '기장 추가'),
  option('허리선까지, 숱이 아주 많은 경우 포함', 40000, '기장 추가'),
];

const TEN_OPTIONS = [
  ...HAIR_LENGTH,
  option('저자극 약으로 바꾸기', 15000, '약'),
  option('수입 프리미엄 약으로 바꾸기', 35000, '약'),
  option('두피 보호제', 5000),
  option('앞머리 펌 추가', 30000),
  option('영양 앰플', 20000),
  option('뿌리 볼륨', 25000),
  option('마무리 드라이와 고데기 스타일링', 10000),
];

const LONG_DESIGNERS = ['하윤', '제니퍼', '마리아 킴 안젤리나 원장', '도현', '새벽', '유이', '봄', '남궁민수'];

/** 옵션이 아주 많거나 이름이 긴 메뉴까지 24개. 디자이너 8명이 돌아가며 맡는다 */
const LONG_MENUS = [
  ['cut', '남성 커트', 8000, 30],
  ['cut', '여성 커트와 두피 스케일링, 앞머리 다듬기와 마무리 드라이까지', 38000, 90, TEN_OPTIONS],
  ['cut', '학생 커트(중·고등학생증을 보여 주세요)', 15000, 30],
  ['cut', '앞머리 커트', 5000, 30],
  ['perm', '디지털 셋팅 펌 + 뿌리 볼륨 + 단백질 클리닉 3종 세트', 450000, 300, TEN_OPTIONS],
  ['perm', '볼륨 매직', 180000, 210, HAIR_LENGTH],
  ['perm', '아이롱 펌', 120000, 120],
  ['perm', '다운 펌', 35000, 60],
  ['perm', '빌드 펌', 150000, 180, HAIR_LENGTH],
  ['color', '뿌리 염색', 70000, 90],
  ['color', '전체 염색', 110000, 150, HAIR_LENGTH],
  ['color', '탈색 2회 + 애쉬 그레이', 260000, 270, TEN_OPTIONS],
  ['color', '새치 커버', 60000, 90],
  ['color', '발레아쥬', 320000, 300, HAIR_LENGTH],
  ['clinic', '모발 클리닉', 50000, 60],
  ['clinic', '두피 케어 4주 과정 가운데 첫 번째 상담과 시술', 90000, 90],
  ['clinic', '단백질 집중 케어', 80000, 60],
  ['hair_other', '업스타일', 70000, 60],
  ['hair_other', '웨딩 촬영용 헤어와 메이크업', 250000, 150],
  ['hair_other', '드라이', 20000, 30],
  ['cut', '시니어 커트', 12000, 30],
  ['perm', '물결 펌', 140000, 180],
  ['color', '브릿지 염색', 90000, 120],
  ['clinic', '헤드 스파', 65000, 60],
].map(([serviceType, name, price, minutes, options], i) => ({
  serviceType,
  name,
  price,
  minutes,
  options,
  description: i % 3 === 1 ? LONG_MENU_DESCRIPTION : i % 3 === 0 ? '상담하고 시작해요.' : undefined,
  designer: LONG_DESIGNERS[i % LONG_DESIGNERS.length],
  hidden: i === 22,
}));

/** 샵 네 곳. SEED_SHOPS와 같은 모양에 디자이너 소개와 메뉴 옵션·설명을 더 쓴다. listings는 하루에 올릴 매물 수 */
export const MORE_SHOPS = [
  {
    key: 'p',
    name: '샘플 이름이 아주 긴 헤어 살롱 안산 고잔신도시 중앙역 본점',
    note: '이름과 글이 아주 길고 메뉴·옵션·디자이너가 많아요. 상태마다 다른 예약이 있어요',
    category: 'hair',
    area: DANWON,
    dong: '고잔동',
    addressDetail: '중앙역 로데오타운 상가 B동 4층 401호, 402호, 403호(엘리베이터에서 내려 왼쪽 끝)',
    lat: 37.3142,
    lng: 126.8351,
    links: { instagram: INSTAGRAM, naver: NAVER_PLACE },
    hours: HAIR_HOURS,
    description: LONG_DESCRIPTION,
    designers: LONG_DESIGNERS.map((name, i) => ({
      name,
      title: i === 2 ? '총괄 디렉터 원장' : i % 3 === 0 ? '실장' : null,
      intro: i % 2 === 0 ? '경력 12년이에요. 얼굴형에 맞는 커트와 손질이 쉬운 펌을 잘해요. '.repeat(4).trim() : null,
    })),
    menus: LONG_MENUS,
    listings: 5,
    photos: 11,
  },
  {
    key: 'q',
    name: '샘플',
    note: '메뉴 하나, 사진·소개·디자이너가 없는 가장 단순한 샵이에요',
    category: 'nail_lash',
    area: DANWON,
    dong: '선부동',
    lat: 37.3352,
    lng: 126.8081,
    links: {},
    hours: NAIL_HOURS,
    menus: [{ serviceType: 'nail_care', name: '케어', price: 9900, minutes: 30 }],
    listings: 1,
    photos: 0,
  },
  {
    key: 'r',
    name: '샘플 헤어 매물 많은 집',
    note: '디자이너 셋이 날마다 매물을 여러 개 올려요(목록이 길 때)',
    category: 'hair',
    area: SANGNOK,
    dong: '사동',
    lat: 37.2958,
    lng: 126.8552,
    links: { instagram: INSTAGRAM },
    hours: HAIR_HOURS,
    description: '하루에 매물을 여러 개 올리는 샘플 미용실이에요.',
    designers: ['가온', '나래', '다솜'].map((name) => ({ name, title: null, intro: null })),
    menus: ['가온', '나래', '다솜'].flatMap((designer, i) => [
      { serviceType: 'cut', name: '커트', price: 20000 + i * 3000, minutes: 60, designer },
      { serviceType: 'perm', name: '펌', price: 88000 + i * 10000, minutes: 120, designer, options: HAIR_LENGTH },
      { serviceType: 'clinic', name: '클리닉', price: 40000, minutes: 60, designer },
    ]),
    listings: 9,
    photos: 3,
  },
  {
    key: 's',
    name: '샘플 네일 사진 많은 집',
    note: '사진 11장(가로·세로·정사각형·아주 넓은 사진)과 시간대 매물이 있어요',
    category: 'nail_lash',
    area: DANWON,
    dong: '초지동',
    lat: 37.3087,
    lng: 126.8138,
    links: { instagram: INSTAGRAM, naver: NAVER_PLACE },
    hours: NAIL_HOURS,
    description: '사진 비율이 저마다 다른 샘플 네일샵이에요. 젤네일과 속눈썹을 같이 해요.',
    designers: [
      { name: '아라', title: '원장', intro: '손톱이 얇은 분도 편하게 받을 수 있게 해 드려요.' },
      { name: '바다', title: null, intro: null },
    ],
    menus: [
      { serviceType: 'gel_nail', name: '젤네일 원컬러', price: 40000, minutes: 60, designer: '아라' },
      {
        serviceType: 'gel_nail',
        name: '이달의 아트',
        price: 75000,
        minutes: 90,
        designer: '아라',
        options: [option('파츠 10개까지', 10000, '파츠'), option('파츠 마음껏', 30000, '파츠'), option('손톱 연장', 5000)],
      },
      { serviceType: 'pedicure', name: '젤 페디큐어', price: 55000, minutes: 90, designer: '바다' },
      { serviceType: 'lash_perm', name: '속눈썹 펌', price: 35000, minutes: 60, designer: '바다' },
      { serviceType: 'lash_extension', name: '속눈썹 연장 200모', price: 99000, minutes: 120, designer: '바다' },
    ],
    listings: 3,
    photos: 11,
  },
];

/** 사진을 더 붙일 시드 샵과 장수(대표 1장 + 스타일). 나머지 샵은 사진이 없는 경우로 둔다 */
export const MORE_PHOTOS = { a: 6, e: 4, g: 1, h: 2, i: 3, j: 1, m: 5, n: 2 };

export const MORE_CUSTOMERS = [
  {
    key: 'e',
    nickname: '닉네임을 아주 길게 쓴 샘플 고객 E',
    name: '샘플 황보가온누리',
    note: '예정·이용 완료·노쇼·취소·무효 예약과 쿠폰·이의제기·문의·알림이 모두 있어요',
  },
];

export const MORE_ACCOUNTS = [
  ...MORE_SHOPS.map(({ key }) => ({ key: `owner-${key}`, email: `owner-${key}@${SEED_EMAIL_DOMAIN}` })),
  ...MORE_CUSTOMERS.map(({ key }) => ({ key: `customer-${key}`, email: `customer-${key}@${SEED_EMAIL_DOMAIN}` })),
];
