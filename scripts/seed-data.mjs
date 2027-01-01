// 시드 데이터 내용 (연결 #3, #18·#22). 넣는 방법은 scripts/seed.mjs.
// 매물 시각(at)은 시드를 넣는 시각 기준 몇 시간 뒤인지다(음수는 지난 시각). 언제 넣어도 같은 상태가 된다.
// 계정·샵·메뉴·매물·시간대 매물과 예약·결제·환불(W1b), 샘플 정산 묶음을 채운다. 샵 사진은 O6 뒤에 더한다.
// 샵·사람 이름은 실제 가게와 헷갈리지 않게 '샘플'로 시작하고, 전화·사업자 번호는 쓸 수 없는 번호(0000)로 둔다.
// 계정·샵의 note는 개발용 로그인 화면(/dev/login)에 보이는 설명이다. 어떤 화면을 볼 때 쓰는 계정인지 적고,
// 시간이 지나면 틀려지는 말(예: 예정된 예약이 있어요)은 쓰지 않는다(12/22).

/** 시드 계정 이메일 도메인. 이 도메인의 계정과 그 데이터만 시드로 보고 지우고 다시 넣는다 */
export const SEED_EMAIL_DOMAIN = 'seed.test';

export const DANWON = { sido: '경기', sigungu: '안산시 단원구', sigunguCode: '41273' };
export const SANGNOK = { sido: '경기', sigungu: '안산시 상록구', sigunguCode: '41271' };
// 이웃 지역. 승인된 샵은 있지만 매물이 하나도 없다(빈 화면 확인, #18)
const SIHEUNG = { sido: '경기', sigungu: '시흥시', sigunguCode: '41390' };

// weekday 0=일 ~ 6=토 (docs/schema-v1.md shops.business_hours)
export const HAIR_HOURS = [
  { weekday: 0, open: '10:00', close: '19:00' },
  { weekday: 1, closed: true },
  ...[2, 3, 4, 5, 6].map((weekday) => ({ weekday, open: '10:00', close: '20:00' })),
];
export const NAIL_HOURS = [
  { weekday: 0, closed: true },
  ...[1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, open: '11:00', close: '21:00' })),
];

export const INSTAGRAM = 'https://www.instagram.com/';
export const NAVER_PLACE = 'https://map.naver.com/';

/**
 * 샵 15곳. 샵마다 원장님 계정이 하나씩 있다(owner-<key>@seed.test).
 * a: 원장님 A(#22). 메뉴·매물 상태가 모두 모여 있다. e·f는 a 옆에 붙어 있다(지도 마커 묶기)
 * b: 승인 대기, c: 반려, d: 다른 원장님(권한 확인용, 영업시간 미입력), l: 시흥시(매물 없음)
 * m·n·o: 디자이너 이름 비교용(S-110, 12/6). 메뉴의 designer가 디자이너 이름이고, 매물·시간대 서비스에 그대로 복사된다
 * 매물: status 기본 published, newOnly = 신규 고객 전용, hold = 다른 고객이 결제 중(true면 customer-a, 'd'처럼 쓰면 그 고객),
 *       closeReason = 원장님 직접 마감, id·relistOf = 취소된 매물과 그 재등록 매물
 *       book = 예약한 고객(customer-<key>). visit = 방문 결과(visited·no_show), 취소된 매물은 고객 취소로 넣는다
 * m·n·o의 디자이너·매니저 계정은 SEED_STAFF, 디자이너 직급·소개·사진은 SEED_DESIGNERS에 있다
 */
export const SEED_SHOPS = [
  {
    key: 'a',
    name: '샘플 헤어 중앙역점',
    note: '여러 상태의 매물, 지난 예약, 샘플 정산이 있어요',
    category: 'hair',
    status: 'approved',
    area: DANWON,
    dong: '고잔동',
    lat: 37.3163,
    lng: 126.8389,
    links: { instagram: INSTAGRAM, naver: NAVER_PLACE },
    hours: HAIR_HOURS,
    description: '중앙역 2번 출구 앞 샘플 미용실이에요. 커트부터 펌·염색까지 해요.',
    menus: [
      { key: 'cut', serviceType: 'cut', name: '여성 커트', price: 25000, minutes: 60 },
      { key: 'perm', serviceType: 'perm', name: '디자인 펌', price: 98000, minutes: 150 },
      { key: 'color', serviceType: 'color', name: '전체 염색', price: 85000, minutes: 120 },
      { key: 'clinic', serviceType: 'clinic', name: '두피 클리닉', price: 45000, minutes: 60 },
      { key: 'mcut', serviceType: 'cut', name: '남성 커트', price: 18000, minutes: 30, hidden: true },
    ],
    slots: [
      { menu: 'cut', at: 1, rate: 30 },
      { menu: 'cut', at: 3, rate: 20, status: 'reserved', book: 'c' },
      { menu: 'perm', at: 5, rate: 40, newOnly: true },
      { menu: 'cut', at: 8, rate: 30, status: 'closed', closeReason: 'other_channel' },
      { menu: 'clinic', at: 10, rate: 20, hold: true },
      // 저장 값은 게시예정이지만 게시 시각이 지나서 화면에서는 게시중으로 계산된다(#57)
      { menu: 'cut', at: 12, rate: 10, status: 'scheduled' },
      // 브라우저 자동 테스트(E2E)가 다시 돌 때 쓸 여분(#666). 24시간 안의 이 둘은 원장님 취소 E2E가 쓴다
      { menu: 'cut', at: 15, rate: 20 },
      { menu: 'clinic', at: 17, rate: 30 },
      { menu: 'color', at: 20, rate: 20 },
      { id: 'a-cancelled', menu: 'perm', at: 26, rate: 30, status: 'cancelled', book: 'c' },
      { menu: 'perm', at: 26, rate: 30, relistOf: 'a-cancelled' },
      { menu: 'clinic', at: 30, rate: 10 },
      // E2E 여분(#666). 24시간 넘게 남은 이 둘은 결제 E2E(24시간 넘게 남았을 때 취소)가 쓴다
      { menu: 'cut', at: 34, rate: 20 },
      { menu: 'clinic', at: 37, rate: 30 },
      { menu: 'cut', at: 47, rate: 50 },
      // 게시 시각(시작 48시간 전)이 아직 안 와서 게시예정
      { menu: 'cut', at: 72, rate: 30, status: 'scheduled' },
      // 시작 시각이 지났는데 방문·노쇼 처리를 안 한 예약
      { menu: 'cut', at: -2, rate: 20, status: 'reserved', book: 'b' },
      // 팔리지 않고 시작 시각이 지나서 화면에서는 마감으로 계산된다(X-302)
      { menu: 'cut', at: -4, rate: 40 },
      { menu: 'color', at: -26, rate: 30, status: 'completed', book: 'b', visit: 'visited' },
      { menu: 'perm', at: -50, rate: 20, status: 'completed', book: 'b', visit: 'no_show' },
    ],
  },
  {
    key: 'e',
    name: '샘플 네일 중앙역점',
    category: 'nail_lash',
    status: 'approved',
    area: DANWON,
    dong: '고잔동',
    lat: 37.3168,
    lng: 126.8396,
    links: { instagram: INSTAGRAM },
    hours: NAIL_HOURS,
    description: '젤네일 전문 샘플 네일샵이에요.',
    menus: [
      { key: 'gel', serviceType: 'gel_nail', name: '젤네일 원컬러', price: 40000, minutes: 60 },
      { key: 'art', serviceType: 'gel_nail', name: '아트 젤네일', price: 65000, minutes: 90 },
      { key: 'pedi', serviceType: 'pedicure', name: '젤 페디큐어', price: 50000, minutes: 60 },
    ],
    slots: [
      { menu: 'gel', at: 2, rate: 20 },
      { menu: 'art', at: 6, rate: 30, newOnly: true },
      { menu: 'pedi', at: 25, rate: 10 },
    ],
  },
  {
    key: 'f',
    name: '샘플 래쉬 고잔',
    category: 'nail_lash',
    status: 'approved',
    area: DANWON,
    dong: '고잔동',
    lat: 37.3157,
    lng: 126.838,
    links: {},
    hours: NAIL_HOURS,
    menus: [
      { key: 'ext', serviceType: 'lash_extension', name: '속눈썹 연장', price: 60000, minutes: 90 },
      { key: 'lperm', serviceType: 'lash_perm', name: '속눈썹 펌', price: 35000, minutes: 60 },
    ],
    slots: [
      { menu: 'ext', at: 4, rate: 40 },
      { menu: 'lperm', at: 28, rate: 20, newOnly: true },
    ],
  },
  {
    key: 'g',
    name: '샘플 헤어 초지',
    category: 'hair',
    status: 'approved',
    area: DANWON,
    dong: '초지동',
    lat: 37.3205,
    lng: 126.8065,
    links: { naver: NAVER_PLACE },
    hours: HAIR_HOURS,
    menus: [
      { key: 'cut', serviceType: 'cut', name: '커트', price: 22000, minutes: 60 },
      { key: 'set', serviceType: 'perm', name: '셋팅 펌', price: 150000, minutes: 180 },
      { key: 'color', serviceType: 'color', name: '뿌리 염색', price: 80000, minutes: 120 },
    ],
    slots: [
      { menu: 'cut', at: 2, rate: 50 },
      { menu: 'set', at: 9, rate: 30 },
      { menu: 'color', at: 40, rate: 20, newOnly: true },
    ],
  },
  {
    key: 'h',
    name: '샘플 헤어 안산역',
    category: 'hair',
    status: 'approved',
    area: DANWON,
    dong: '원곡동',
    lat: 37.3279,
    lng: 126.789,
    links: {},
    hours: HAIR_HOURS,
    menus: [
      { key: 'perm', serviceType: 'perm', name: '볼륨 펌', price: 90000, minutes: 150 },
      { key: 'cut', serviceType: 'cut', name: '커트', price: 20000, minutes: 60 },
    ],
    slots: [
      { menu: 'perm', at: 3, rate: 10 },
      { menu: 'cut', at: 22, rate: 40 },
    ],
  },
  {
    key: 'i',
    name: '샘플 네일 호수공원',
    category: 'nail_lash',
    status: 'approved',
    area: DANWON,
    dong: '고잔동',
    lat: 37.3088,
    lng: 126.8275,
    links: {},
    hours: NAIL_HOURS,
    menus: [
      { key: 'care', serviceType: 'nail_care', name: '손톱 케어', price: 20000, minutes: 30 },
      { key: 'gel', serviceType: 'gel_nail', name: '젤네일 그라데이션', price: 45000, minutes: 60 },
    ],
    slots: [
      { menu: 'care', at: 5, rate: 30 },
      { menu: 'gel', at: 44, rate: 50, newOnly: true },
    ],
  },
  {
    key: 'd',
    name: '샘플 헤어 한대앞',
    note: '영업시간을 아직 적지 않은 샵이에요',
    category: 'hair',
    status: 'approved',
    area: SANGNOK,
    dong: '사동',
    lat: 37.3098,
    lng: 126.8533,
    links: {},
    hours: [],
    menus: [
      { key: 'cut', serviceType: 'cut', name: '커트', price: 24000, minutes: 60 },
      { key: 'color', serviceType: 'color', name: '전체 염색', price: 78000, minutes: 120 },
    ],
    slots: [
      { menu: 'cut', at: 2, rate: 20 },
      { menu: 'color', at: 18, rate: 30 },
      { menu: 'cut', at: 27, rate: 10, status: 'reserved', book: 'b' },
      { menu: 'color', at: -30, rate: 20, status: 'completed', book: 'c', visit: 'visited' },
    ],
  },
  {
    key: 'j',
    name: '샘플 네일 상록수',
    category: 'nail_lash',
    status: 'approved',
    area: SANGNOK,
    dong: '본오동',
    lat: 37.3026,
    lng: 126.8662,
    links: {},
    hours: NAIL_HOURS,
    menus: [
      { key: 'gel', serviceType: 'gel_nail', name: '젤네일 원컬러', price: 42000, minutes: 60 },
      { key: 'ext', serviceType: 'lash_extension', name: '속눈썹 연장', price: 58000, minutes: 90 },
    ],
    slots: [
      { menu: 'gel', at: 1, rate: 40 },
      { menu: 'ext', at: 33, rate: 20 },
    ],
  },
  {
    key: 'k',
    name: '샘플 헤어 월피',
    category: 'hair',
    status: 'approved',
    area: SANGNOK,
    dong: '월피동',
    lat: 37.3271,
    lng: 126.8601,
    links: {},
    hours: HAIR_HOURS,
    menus: [
      { key: 'clinic', serviceType: 'clinic', name: '모발 클리닉', price: 40000, minutes: 60 },
      { key: 'perm', serviceType: 'perm', name: '매직 펌', price: 120000, minutes: 150 },
    ],
    slots: [
      { menu: 'clinic', at: 7, rate: 10 },
      { menu: 'perm', at: 46, rate: 50, newOnly: true },
    ],
  },
  {
    key: 'b',
    name: '샘플 헤어 성포',
    note: '입점 승인을 기다리는 샵이에요',
    category: 'hair',
    status: 'pending',
    area: SANGNOK,
    dong: '성포동',
    lat: 37.3226,
    lng: 126.846,
    links: {},
    hours: HAIR_HOURS,
    menus: [{ key: 'cut', serviceType: 'cut', name: '커트', price: 23000, minutes: 60 }],
    slots: [],
  },
  {
    key: 'c',
    name: '샘플 네일 선부',
    note: '입점이 반려된 샵이에요',
    category: 'nail_lash',
    status: 'rejected',
    rejectionReason: '사업자등록증 사진이 흐려서 확인하기 어려워요. 다시 올려 주세요.',
    area: DANWON,
    dong: '선부동',
    lat: 37.3338,
    lng: 126.8108,
    links: {},
    hours: NAIL_HOURS,
    menus: [{ key: 'gel', serviceType: 'gel_nail', name: '젤네일', price: 38000, minutes: 60 }],
    slots: [],
  },
  {
    key: 'l',
    name: '샘플 헤어 정왕',
    note: '매물이 하나도 없는 시흥시 샵이에요',
    category: 'hair',
    status: 'approved',
    area: SIHEUNG,
    dong: '정왕동',
    lat: 37.346,
    lng: 126.739,
    links: {},
    hours: HAIR_HOURS,
    menus: [{ key: 'cut', serviceType: 'cut', name: '커트', price: 21000, minutes: 60 }],
    slots: [],
  },
  // 디자이너 이름(S-110) 비교용 샵 3곳(12/6 nnoinn). m은 디자이너 3명과 이름이 빈 메뉴, n은 2명, o는 1명이다.
  // 모두 상록구에 둔다: 단원구 시드 매물을 고르는 E2E(designer-name·extra-options)와 섞이지 않게.
  // E2E가 고르는 시드 매물(tests/e2e/support/seed.ts)에서도 이 세 샵은 뺀다. 같은 시간 묶음이 있어서 다른 흐름이 꼬이지 않게
  {
    key: 'm',
    name: '샘플 헤어 본오',
    note: '디자이너가 셋이에요. 서윤은 연결된 계정이 없어서 초대해 볼 수 있어요',
    category: 'hair',
    status: 'approved',
    area: SANGNOK,
    dong: '본오동',
    lat: 37.2985,
    lng: 126.853,
    links: { instagram: INSTAGRAM },
    hours: HAIR_HOURS,
    description: '디자이너 세 명이 함께 일하는 샘플 미용실이에요.',
    // 같은 서비스도 디자이너마다 메뉴가 따로다(여성 커트: 지수·민호, 가격도 다르다). 두피 클리닉은 디자이너 이름이 비어 있다
    menus: [
      { key: 'cut-js', serviceType: 'cut', name: '여성 커트', designer: '지수', price: 26000, minutes: 60 },
      { key: 'cut-mh', serviceType: 'cut', name: '여성 커트', designer: '민호', price: 24000, minutes: 60 },
      { key: 'mcut-sy', serviceType: 'cut', name: '남성 커트', designer: '서윤', price: 18000, minutes: 30 },
      { key: 'perm-js', serviceType: 'perm', name: '디자인 펌', designer: '지수', price: 98000, minutes: 150 },
      { key: 'color-mh', serviceType: 'color', name: '전체 염색', designer: '민호', price: 85000, minutes: 120 },
      { key: 'clinic', serviceType: 'clinic', name: '두피 클리닉', price: 45000, minutes: 60 },
    ],
    slots: [
      // 같은 시각에 디자이너 셋의 매물: 서로 다른 사람이라 모두 예약할 수 있다
      { menu: 'cut-js', at: 3, rate: 30 },
      { menu: 'cut-mh', at: 3, rate: 20 },
      { menu: 'mcut-sy', at: 3, rate: 30 },
      // 지수의 펌을 고객 D가 결제 중: 겹치는 지수의 커트는 "다른 고객이 결제 중", 같은 시각 민호의 염색은 그대로 예약할 수 있다
      { menu: 'perm-js', at: 5, rate: 40, hold: 'd' },
      { menu: 'cut-js', at: 5.5, rate: 20 },
      { menu: 'color-mh', at: 5, rate: 30 },
      // 디자이너 이름이 빈 매물(이름이 보이지 않고, 같은 샵의 모든 매물과 묶인다)과 서윤의 매물이 같은 시각
      { menu: 'clinic', at: 9, rate: 20 },
      { menu: 'mcut-sy', at: 9, rate: 10 },
      // 민호의 커트를 고객 D가 예약: 같은 시각 민호의 염색은 "같은 시간 예약"으로 마감, 지수의 커트는 그대로 게시중
      { menu: 'cut-mh', at: 12, rate: 30, status: 'reserved', book: 'd' },
      { menu: 'color-mh', at: 12, rate: 20, status: 'closed', closeReason: 'same_time_booked' },
      { menu: 'cut-js', at: 12, rate: 20 },
      { menu: 'perm-js', at: 27, rate: 30, newOnly: true },
    ],
  },
  {
    key: 'n',
    name: '샘플 네일 부곡',
    note: '디자이너가 둘이에요. 소이는 연결된 계정이 없어서 초대해 볼 수 있어요',
    category: 'nail_lash',
    status: 'approved',
    area: SANGNOK,
    dong: '부곡동',
    lat: 37.3352,
    lng: 126.8687,
    links: {},
    hours: NAIL_HOURS,
    description: '네일 아티스트 두 명이 있는 샘플 네일샵이에요.',
    // 디자이너 2명. 같은 젤네일 원컬러도 디자이너마다 가격이 다르다
    menus: [
      { key: 'gel-yn', serviceType: 'gel_nail', name: '젤네일 원컬러', designer: '유나', price: 40000, minutes: 60 },
      { key: 'gel-so', serviceType: 'gel_nail', name: '젤네일 원컬러', designer: '소이', price: 45000, minutes: 60 },
      { key: 'art-yn', serviceType: 'gel_nail', name: '아트 젤네일', designer: '유나', price: 65000, minutes: 90 },
      { key: 'ext-so', serviceType: 'lash_extension', name: '속눈썹 연장', designer: '소이', price: 60000, minutes: 90 },
    ],
    slots: [
      { menu: 'gel-yn', at: 4, rate: 20 },
      { menu: 'gel-so', at: 4, rate: 30 },
      { menu: 'art-yn', at: 7, rate: 30, newOnly: true },
      { menu: 'ext-so', at: 25, rate: 20 },
    ],
  },
  {
    key: 'o',
    name: '샘플 헤어 사동',
    note: '디자이너가 도윤 한 명이에요',
    category: 'hair',
    status: 'approved',
    area: SANGNOK,
    dong: '사동',
    lat: 37.294,
    lng: 126.8365,
    links: { naver: NAVER_PLACE },
    hours: HAIR_HOURS,
    description: '원장님 혼자 운영하는 샘플 미용실이에요.',
    // 디자이너 1명. 혼자 하는 샵이지만 메뉴마다 이름을 적었다
    menus: [
      { key: 'cut', serviceType: 'cut', name: '커트', designer: '도윤', price: 23000, minutes: 60 },
      { key: 'perm', serviceType: 'perm', name: '볼륨 펌', designer: '도윤', price: 95000, minutes: 150 },
      { key: 'color', serviceType: 'color', name: '뿌리 염색', designer: '도윤', price: 75000, minutes: 120 },
    ],
    slots: [
      { menu: 'cut', at: 3, rate: 20 },
      { menu: 'perm', at: 6, rate: 30 },
      { menu: 'color', at: 28, rate: 20 },
    ],
  },
];

/** 디자이너 이름 비교용 시드 샵(S-110, 12/6). E2E가 고르는 시드 매물에서 뺀다(tests/e2e/support/seed.ts) */
export const DESIGNER_SEED_SHOP_KEYS = ['m', 'n', 'o'];

/**
 * 고객 계정 (#18)
 * a: 이력 없음. 원장님 A 샵 매물 하나를 결제 중(홀딩)
 * b: 원장님 A 샵 이용 완료·노쇼 이력 있음 → A 샵의 신규 고객 전용 매물이 안 보여야 한다. 샘플 정산 거래(SETTLEMENT_SAMPLES)도 모두 b의 예약이다
 * c: 예정·이용 완료·취소 예약이 하나씩(내 예약 탭)
 * name은 예약자 이름(#375)이다. 원장님 화면에 닉네임이 아니라 이름이 보이는지 가려 볼 수 있게 닉네임과 다르게 둔다
 */
/**
 * 계속 쓰는 시험 매물(11/2). 위 매물은 시드를 넣는 시각 기준이라 이틀쯤 지나면 대부분 지나간다.
 * 그래서 매물이 있는 승인된 샵마다 넣은 날(한국 날짜)로부터 fromDay~toDay일째의 times시(쉬는 요일 제외)에
 * 게시예정 매물을 더 넣는다. 게시 시각(시작 48시간 전)이 되면 차례로 게시중이 되어 3주 동안 예약해 볼 매물이 이어진다.
 * fromDay는 위 매물(최대 72시간 뒤)과 시간이 겹치지 않게 4일째부터다. 메뉴·할인율은 돌아가며 쓰고 newOnlyEvery번째마다 신규 고객 전용
 */
export const ROLLING_SLOTS = {
  fromDay: 4,
  toDay: 21,
  times: [11, 15],
  rates: [10, 20, 30, 40, 50],
  newOnlyEvery: 7,
};

/**
 * 시간대 매물(#308, 11/22). 고객 목록·상세와 원장님 대시보드에서 시간대 매물을 볼 수 있게 몇 개 넣는다.
 * at이 있으면 시드를 넣는 시각 기준 at시간 뒤부터 hours시간(바로 게시중)이다. rollingDays가 있으면 넣은 날(한국 날짜)로부터
 * 그 날째의 from~to이고(쉬는 요일 제외) 게시예정이었다가 시작 48시간 전부터 게시중이 된다.
 * 같은 샵의 매물과 시간이 겹치면 DB가 막는다. 그래서 at은 그 샵의 위 매물과 겹치지 않는 시각이고,
 * rollingDays의 from은 계속 쓰는 시험 매물(11·15시 시작, 가장 긴 메뉴 150분)이 끝난 뒤다
 */
export const WINDOW_SAMPLES = [
  {
    shop: 'e',
    at: 10,
    hours: 3,
    menus: [
      { menu: 'gel', rate: 20 },
      { menu: 'art', rate: 30 },
    ],
  },
  {
    shop: 'g',
    at: 13,
    hours: 3,
    menus: [
      { menu: 'cut', rate: 30 },
      { menu: 'color', rate: 20 },
    ],
  },
  {
    shop: 'a',
    rollingDays: [5, 6, 7, 8],
    from: '17:30',
    to: '19:00',
    menus: [
      { menu: 'cut', rate: 20 },
      { menu: 'clinic', rate: 30 },
    ],
  },
  // 디자이너 이름 비교(12/6): 디자이너 셋(m)·둘(n)·하나(o)가 든 시간대. 서비스마다 그 메뉴의 디자이너 이름이 붙는다.
  // 시간대를 고르는 E2E(report·interest-slot)가 지금처럼 가장 이른 e의 시간대(10시간 뒤)를 쓰게 그보다 늦게 둔다
  {
    shop: 'm',
    at: 14,
    hours: 3,
    menus: [
      { menu: 'cut-js', rate: 20 },
      { menu: 'cut-mh', rate: 30 },
      { menu: 'mcut-sy', rate: 20 },
    ],
  },
  {
    shop: 'n',
    at: 11,
    hours: 3,
    menus: [
      { menu: 'gel-yn', rate: 20 },
      { menu: 'gel-so', rate: 30 },
      { menu: 'ext-so', rate: 10 },
    ],
  },
  {
    shop: 'o',
    at: 12,
    hours: 2,
    menus: [{ menu: 'cut', rate: 30 }],
  },
];

/**
 * 샘플 정산 묶음(11/13 결정, 11/22). 운영자 정산 관리(A-105)와 원장님 정산 내역·정산서(S-501) 화면 확인용이다.
 * payout 1은 넣는 날 바로 전 목요일, 2는 그 전 목요일이 지급일이다(공휴일은 따지지 않는다). 거래(items)는 그 지급일 day일 전
 * (한국 날짜) hour시에 시작한 매물이고 모두 고객 B의 예약이다. result: visited(이용 완료)·no_show(노쇼)·cancelled(시작
 * cancelHours시간 전에 고객 취소 → 위약금). 이의제기 접수 기한(영업일 48시간)이 지급일 전에 지나도록 지급일 4~6일 전으로 둔다.
 * 금액은 docs/settlement-examples.md의 임시 결제 수수료율 3.0%(VAT 별도)로 계산한다. 정책값 PAYMENT_FEE_RATE는 정해질 때까지 비워 둔다
 */
export const SETTLEMENT_SAMPLE_FEE_RATE = 3;
export const SETTLEMENT_SAMPLES = [
  {
    shop: 'a',
    payout: 2,
    status: 'paid',
    items: [
      { menu: 'cut', rate: 20, day: 6, hour: 11, result: 'visited' },
      { menu: 'perm', rate: 30, day: 5, hour: 15, result: 'cancelled', cancelHours: 30 },
      { menu: 'clinic', rate: 10, day: 4, hour: 11, result: 'no_show' },
    ],
  },
  {
    shop: 'a',
    payout: 1,
    status: 'pending',
    items: [
      { menu: 'color', rate: 30, day: 6, hour: 15, result: 'visited' },
      { menu: 'cut', rate: 40, day: 5, hour: 11, result: 'visited' },
    ],
  },
  {
    shop: 'd',
    payout: 1,
    status: 'failed',
    items: [{ menu: 'color', rate: 20, day: 6, hour: 13, result: 'visited' }],
  },
];

export const SEED_CUSTOMERS = [
  { key: 'a', nickname: '샘플 고객 A', name: '샘플 김하나', note: '예약한 적이 없어요' },
  {
    key: 'b',
    nickname: '샘플 고객 B',
    name: '샘플 이두리',
    note: '샘플 헤어 중앙역점의 기존 고객이에요(이용 완료·노쇼)',
  },
  {
    key: 'c',
    nickname: '샘플 고객 C',
    name: '샘플 박세나',
    note: '이용한 예약과 취소한 예약이 있어요',
  },
  // 디자이너 샵 m에서 하나를 결제 중이고 하나를 예약했다(같은 시간 묶음 확인용, 12/6). E2E는 쓰지 않는다
  {
    key: 'd',
    nickname: '샘플 고객 D',
    name: '샘플 최다온',
    note: '디자이너가 있는 샵(샘플 헤어 본오)에 예약했어요',
  },
];

/**
 * 디자이너·매니저와 샵이 없는 계정 (S-415, 12/22 nnoinn). 입점 신청 없이 초대로 들어온 원장님 쪽 계정이다(<key>@seed.test).
 * 디자이너 비교용 샵(m·n·o)에 둔다. 다른 샵에는 두지 않아서 그 샵을 쓰는 E2E가 흔들리지 않는다.
 * shop·designer: 연결된 샵과 그 샵의 디자이너 이름(없으면 매니저만), manager: 매니저 권한.
 * ended: 그 연결이 끝난 이유(left 스스로 나감, removed 원장님이 내보냄). 끝났으면 지금은 샵이 없는 계정이다.
 * 서윤(m)·소이(n)는 지금 연결된 계정이 없어서 원장님이 초대 링크를 만들고 샵이 없는 계정으로 받아 볼 수 있다.
 * 이 계정들만 처음 상태로 되돌리기: npm run db:seed -- --staff-only
 */
export const SEED_STAFF = [
  {
    key: 'designer-jisu',
    name: '샘플 한지수',
    shop: 'm',
    designer: '지수',
    note: '자기 매물과 예약만 다뤄요',
  },
  {
    key: 'designer-minho',
    name: '샘플 강민호',
    shop: 'm',
    designer: '민호',
    note: '지수와 같은 샵이에요. 서로의 예약이 안 보이는지 볼 때 써요',
  },
  {
    key: 'manager-m',
    name: '샘플 윤가람',
    shop: 'm',
    manager: true,
    note: '디자이너가 아닌 매니저예요. 샵 전체 매물과 예약을 다뤄요',
  },
  {
    key: 'designer-yuna',
    name: '샘플 오유나',
    shop: 'n',
    designer: '유나',
    manager: true,
    note: '디자이너이면서 매니저예요',
  },
  {
    key: 'designer-doyun',
    name: '샘플 신도윤',
    shop: 'o',
    designer: '도윤',
    note: '샵에 하나뿐인 디자이너예요',
  },
  {
    key: 'noshop-a',
    name: '샘플 문서윤',
    shop: 'm',
    designer: '서윤',
    ended: 'left',
    note: '샵에서 스스로 나갔어요. 초대 링크를 받아 볼 때 써요',
  },
  {
    key: 'noshop-b',
    name: '샘플 백소이',
    shop: 'n',
    designer: '소이',
    ended: 'removed',
    note: '원장님이 내보냈어요. 초대 링크를 받아 볼 때 써요',
  },
  {
    key: 'noshop-c',
    name: '샘플 노하람',
    shop: 'o',
    manager: true,
    ended: 'left',
    note: '매니저였다가 나갔어요. 입점 신청 화면을 볼 때 써요',
  },
];

/**
 * 디자이너 비교용 샵(m·n·o) 디자이너의 직급·소개·사진(S-414, 12/22). 사진은 실제 사람이 아니라 직접 그린 그림이고
 * scripts/seed-images/에 있다. 서윤은 일부러 사진과 소개를 비워 두어 빈 모양을 볼 수 있게 한다
 */
export const SEED_DESIGNERS = [
  {
    shop: 'm',
    name: '지수',
    title: '실장',
    intro: '10년째 머리를 만지고 있어요. 얼굴형에 맞는 레이어드 커트와 자연스러운 펌을 좋아해요.',
    photo: 'designer-jisu.png',
  },
  {
    shop: 'm',
    name: '민호',
    title: '디자이너',
    intro: '염색을 주로 해요. 원하는 색 사진을 보여 주시면 머리 상태에 맞춰 골라 드려요.',
    photo: 'designer-minho.png',
  },
  { shop: 'm', name: '서윤', title: '인턴' },
  {
    shop: 'n',
    name: '유나',
    title: '원장',
    intro: '손톱이 상하지 않게 케어부터 꼼꼼히 해요.',
    photo: 'designer-yuna.png',
  },
  {
    shop: 'n',
    name: '소이',
    title: '디자이너',
    intro: '젤네일과 속눈썹 연장을 맡고 있어요.',
    photo: 'designer-soi.png',
  },
  { shop: 'o', name: '도윤', title: '디자이너', intro: '커트부터 펌, 염색까지 혼자 맡아요. 천천히 상담하고 시작해요.', photo: 'designer-doyun.png' },
];

/**
 * 시드 광고(A-110 ③, 12/10). 광고 칸을 넣는 화면(고객 홈 배너·목록 사이 카드, 원장님 대시보드 배너·사장님 혜택)과
 * 운영자 광고 관리(/admin/ads)를 시드로 보려고 둔다. 시드 운영자(admin-a)가 만든 광고로 넣는다.
 * 그림은 배너 자리는 투리 표지(3:1), 목록 사이 카드는 매물 카드처럼 정사각형 앱 아이콘(12/10 nnoinn #824 리뷰)이고,
 * ad-images 버킷 seed/ 아래에 올려서 쓴다(npm run db:seed가 덮어써서 올린다).
 * 기간은 넣은 때 하루 전부터 1년 뒤. stats는 [며칠 전, 보인 수, 누른 수] 샘플(운영자 목록 합계가 0이 아니게)
 */
export const SEED_AD_IMAGES = {
  light: { file: 'public/brand/sns/cover-light-1500x500.png', path: 'seed/cover-light-1500x500.png' },
  dark: { file: 'public/brand/sns/cover-dark-1500x500.png', path: 'seed/cover-dark-1500x500.png' },
  square: {
    file: 'public/brand/app-icon/toori-app-icon-light-square-512.png',
    path: 'seed/app-icon-light-square-512.png',
  },
};

/** 시드 광고를 누르면 가는 곳(https만 받는다) */
export const SEED_AD_LINK = 'https://toori.kr';

export const SEED_ADS = [
  // 배너는 여러 개면 돌아가며 보여서(#751 12/6) 고객 홈 배너만 둘을 둔다
  {
    audience: 'customer',
    placement: 'home_banner',
    image: 'light',
    title: '샘플 광고 · 빈 시간 할인 모아 보기',
    sortOrder: 0,
    stats: [
      [1, 120, 6],
      [2, 95, 4],
    ],
  },
  {
    audience: 'customer',
    placement: 'home_banner',
    image: 'dark',
    title: '샘플 광고 · 오늘 임박 특가',
    sortOrder: 1,
    stats: [[1, 80, 2]],
  },
  {
    audience: 'customer',
    placement: 'list_card',
    image: 'square',
    title: '샘플 광고 · 관심 동네 알림 받기',
    description: '새 할인 매물이 올라오면 알려 드려요',
    sortOrder: 0,
    stats: [[1, 64, 3]],
  },
  {
    audience: 'owner',
    placement: 'dashboard_banner',
    image: 'dark',
    title: '샘플 광고 · 빈 시간 매물 올리기',
    sortOrder: 0,
    stats: [],
  },
  {
    audience: 'owner',
    placement: 'owner_benefit',
    image: 'light',
    title: '샘플 광고 · 원장님 혜택 안내',
    sortOrder: 0,
    stats: [],
  },
];

/**
 * 시드 운영자(11/14 nnoinn). 운영자 화면을 Claude가 직접 열어 보고 PR 사진을 찍으려고 둔다(`--as admin-a`).
 * 개발 DB에만 있고 고객·원장님 계정은 없다. 운영자 권한(profiles.is_admin)만 켠다
 */
export const SEED_ADMINS = [{ key: 'a' }];

/**
 * 시드 계정 전체. key는 owner-a, customer-a, admin-a, designer-jisu처럼 쓴다. admin이 true면 운영자,
 * staff가 true면 디자이너·매니저와 샵이 없는 계정(SEED_STAFF)이다
 */
export const SEED_ACCOUNTS = [
  ...SEED_SHOPS.map((shop) => ({ key: `owner-${shop.key}`, email: `owner-${shop.key}@${SEED_EMAIL_DOMAIN}` })),
  ...SEED_CUSTOMERS.map((c) => ({
    key: `customer-${c.key}`,
    email: `customer-${c.key}@${SEED_EMAIL_DOMAIN}`,
  })),
  ...SEED_STAFF.map((s) => ({ key: s.key, email: `${s.key}@${SEED_EMAIL_DOMAIN}`, staff: true })),
  ...SEED_ADMINS.map((a) => ({
    key: `admin-${a.key}`,
    email: `admin-${a.key}@${SEED_EMAIL_DOMAIN}`,
    admin: true,
  })),
];
