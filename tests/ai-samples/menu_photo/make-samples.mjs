// S-109 메뉴판 사진 견본 시험(12/13 nnoinn, #851·#852)의 견본 사진과 정답을 만든다.
// 견본 하나를 아래 SAMPLES에 한 번만 적고, 거기서 사진(.jpg)과 정답(.json)을 같이 만들어서 둘이 어긋나지 않게 한다.
// 모두 지어낸 샵 이름·메뉴·가격이고 전화번호·주소·사람 이름은 넣지 않는다(레포 공개). 사진 구석에 '견본' 표시를 넣는다.
// 다시 만들기: node tests/ai-samples/menu_photo/make-samples.mjs  (컴퓨터에 설치된 Chrome으로 찍는다)
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const require = createRequire(join(HERE, '../../../package.json'));
const { chromium } = require('playwright-core');

// ── 글자로 적는 방법 ──
/** 가격을 메뉴판에 적힌 모양으로 */
function priceText(won, format) {
  const comma = won.toLocaleString('en-US');
  if (format === 'won') return `${comma}원`;
  if (format === 'krw') return `₩${comma}`;
  if (format === 'dot') return comma.replace(/,/g, '.');
  if (format === 'thousand') return String(won / 1000);
  if (format === 'tenThousand') return String(won / 10000);
  if (format === 'man') {
    const man = Math.floor(won / 10000);
    const chun = (won % 10000) / 1000;
    return `${man ? `${man}만` : ''}${chun ? `${chun}천` : ''}원`;
  }
  return comma;
}
/** 소요 시간을 메뉴판에 적힌 모양으로 */
function minutesText(minutes, format) {
  if (format === 'min') return `${minutes}min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return [hours ? `${hours}시간` : '', rest ? `${rest}분` : ''].filter(Boolean).join(' ');
}
const smudge = (text, on, kind = 'smudge') => (on ? `<span class="${kind}">${text}</span>` : text);

// ── 견본 ──
// 메뉴 줄: n 이름, p 정가(범위면 낮은 값), range 범위 글자, m 사진에 적힌 소요 시간(분), o 추가 요금 [{ n, a(금액, 없으면 null), t(금액 대신 적힌 글자) }],
//          smudge 'name' | 'price' | 'time' (그 칸을 번지게 해서 읽지 못하게 한다. 정답은 비운 칸)
// 견본: price 가격 적는 법, time 'paren'(이름 옆 괄호) | 'col'(따로 칸) | 없음, timeFormat 'min'이면 90min
const SAMPLES = [
  {
    id: '01-hair-print',
    about: '인쇄한 한 단 가격표, 소요 시간 없음',
    category: 'hair',
    style: 'print',
    title: '견본헤어 가격표',
    columns: [
      [
        {
          title: '커트',
          items: [
            { n: '여성 커트', p: 25000 },
            { n: '남성 커트', p: 18000 },
            { n: '앞머리 커트', p: 5000 },
          ],
        },
        {
          title: '펌',
          items: [
            { n: '일반펌', p: 70000 },
            { n: '셋팅펌', p: 120000 },
            { n: '매직스트레이트', p: 150000 },
          ],
        },
        {
          title: '염색',
          items: [
            { n: '뿌리 염색', p: 55000 },
            { n: '전체 염색', p: 80000 },
          ],
        },
      ],
    ],
  },
  {
    id: '02-hair-two-columns',
    about: '두 단 메뉴판, 소요 시간 없음, 아래에 펌·염색 기장 추가',
    category: 'hair',
    style: 'print',
    price: 'won',
    title: 'SAMPLE SALON',
    columns: [
      [
        {
          title: 'CUT',
          items: [
            { n: '여성 커트', p: 22000 },
            { n: '남성 커트', p: 16000 },
            { n: '키즈 커트', p: 12000 },
          ],
        },
        {
          title: 'PERM',
          items: [
            { n: '볼륨펌', p: 80000 },
            { n: '디지털펌', p: 110000 },
          ],
        },
      ],
      [
        {
          title: 'COLOR',
          items: [
            { n: '뿌리 염색', p: 50000 },
            { n: '전체 염색', p: 75000 },
            { n: '탈색', p: 90000 },
          ],
        },
        {
          title: 'CLINIC',
          items: [
            { n: '케라틴 클리닉', p: 40000 },
            { n: '두피 클리닉', p: 35000 },
          ],
        },
      ],
    ],
    footerOptions: {
      text: '펌·염색 기장 추가: 어깨 아래 +10,000원 / 가슴 아래 +20,000원',
      appliesTo: ['볼륨펌', '디지털펌', '뿌리 염색', '전체 염색', '탈색'],
      options: [
        { n: '어깨 아래', a: 10000 },
        { n: '가슴 아래', a: 20000 },
      ],
    },
  },
  {
    id: '03-hair-times-paren',
    about: '이름 옆 괄호에 소요 시간',
    category: 'hair',
    style: 'paper',
    time: 'paren',
    title: '시술 안내',
    columns: [
      [
        {
          items: [
            { n: '남성 커트', p: 15000, m: 30 },
            { n: '여성 커트', p: 20000, m: 40 },
            { n: '다운펌', p: 20000, m: 30 },
            { n: '애쉬 염색', p: 70000, m: 120 },
            { n: '새치 커버 염색', p: 45000, m: 60 },
            { n: '헤드 스파', p: 30000, m: 50 },
          ],
        },
      ],
    ],
  },
  {
    id: '04-hair-times-column',
    about: '소요 시간 칸이 따로, 가격 앞에 ₩',
    category: 'hair',
    style: 'print',
    time: 'col',
    price: 'krw',
    title: '견본 헤어 스튜디오',
    columns: [
      [
        {
          title: 'MENU',
          items: [
            { n: '디자인 커트', p: 30000, m: 40 },
            { n: '히피펌', p: 130000, m: 150 },
            { n: '젤리펌', p: 100000, m: 120 },
            { n: '뿌리 볼륨 매직', p: 90000, m: 90 },
            { n: '전체 탈색', p: 120000, m: 180 },
          ],
        },
      ],
    ],
  },
  {
    id: '05-hair-chalkboard',
    about: '칠판에 분필 글씨, 가격을 "2만5천원"처럼, 조금 기울어짐',
    category: 'hair',
    style: 'chalk',
    price: 'man',
    rotate: -3,
    title: '오늘의 헤어 메뉴',
    columns: [
      [
        {
          items: [
            { n: '여성 커트', p: 25000 },
            { n: '남성 커트', p: 15000 },
            { n: '볼륨매직', p: 85000 },
            { n: '전체 염색', p: 65000 },
            { n: '클리닉', p: 30000 },
          ],
        },
      ],
    ],
  },
  {
    id: '06-hair-unit-thousand',
    about: '가격이 천 원 단위("단위: 천원", 25 = 25,000원)',
    category: 'hair',
    style: 'print',
    price: 'thousand',
    title: '견본 미용실 요금표',
    subtitle: '(단위: 천원)',
    columns: [
      [
        {
          title: '커트',
          items: [
            { n: '여성 커트', p: 25000 },
            { n: '남성 커트', p: 17000 },
          ],
        },
        {
          title: '펌',
          items: [
            { n: '일반펌', p: 60000 },
            { n: '아이롱펌', p: 75000 },
            { n: '셋팅펌', p: 110000 },
          ],
        },
        {
          title: '염색',
          items: [
            { n: '새치 염색', p: 40000 },
            { n: '멋내기 염색', p: 70000 },
          ],
        },
      ],
    ],
  },
  {
    id: '07-hair-price-range',
    about: '가격이 범위("70,000~90,000")나 "~부터"인 줄이 섞임',
    category: 'hair',
    style: 'print',
    title: '견본헤어 PRICE',
    columns: [
      [
        {
          items: [
            { n: '여성 커트', p: 20000 },
            { n: '레이어드 커트', p: 25000, range: '25,000~30,000' },
            { n: '일반펌', p: 70000, range: '70,000~90,000' },
            { n: '매직셋팅펌', p: 150000, range: '150,000~' },
            { n: '뿌리 염색', p: 50000 },
            { n: '전체 염색', p: 80000, range: '80,000~120,000' },
          ],
        },
      ],
    ],
  },
  {
    id: '08-hair-options-under',
    about: '메뉴마다 아래에 추가 요금(금액 없는 줄 하나 포함)',
    category: 'hair',
    style: 'print',
    title: '견본 살롱 메뉴',
    columns: [
      [
        {
          items: [
            { n: '여성 커트', p: 22000, o: [{ n: '샴푸 추가', a: 5000 }] },
            {
              n: '볼륨펌',
              p: 80000,
              o: [
                { n: '어깨 아래 기장', a: 10000 },
                { n: '가슴 아래 기장', a: 20000 },
              ],
            },
            {
              n: '전체 염색',
              p: 70000,
              o: [
                { n: '기장 추가', a: 15000 },
                { n: '숱 많은 경우', a: null, t: '상담 후 추가' },
              ],
            },
            { n: '케라틴 클리닉', p: 45000 },
          ],
        },
      ],
    ],
  },
  {
    id: '09-hair-blurry',
    about: '사진 전체가 조금 흐림(읽을 수는 있음)',
    category: 'hair',
    style: 'print',
    blur: 1.4,
    title: '견본헤어',
    columns: [
      [
        {
          items: [
            { n: '여성 커트', p: 23000 },
            { n: '남성 커트', p: 17000 },
            { n: '다운펌', p: 25000 },
            { n: '볼륨펌', p: 75000 },
            { n: '뿌리 염색', p: 48000 },
            { n: '두피 스케일링', p: 35000 },
            { n: '헤드 스파', p: 40000 },
          ],
        },
      ],
    ],
  },
  {
    id: '10-hair-smudged-cells',
    about: '이름 한 칸·가격 한 칸·소요 시간 한 칸이 번져서 읽을 수 없음',
    category: 'hair',
    style: 'paper',
    time: 'paren',
    title: '견본 헤어 안내',
    columns: [
      [
        {
          items: [
            { n: '남성 커트', p: 15000, m: 30 },
            { n: '매직셋팅펌', p: 130000, m: 150, smudge: 'name' },
            { n: '새치 커버 염색', p: 45000, m: 60, smudge: 'price' },
            { n: '애쉬 염색', p: 70000, m: 120, smudge: 'time' },
            { n: '헤드 스파', p: 30000, m: 50 },
          ],
        },
      ],
    ],
  },
  {
    id: '11-hair-tilted-photo',
    about: '책상 위 가격표를 비스듬히 찍은 사진, 소요 시간 칸',
    category: 'hair',
    style: 'print',
    time: 'col',
    price: 'won',
    rotate: 8,
    tilt: 14,
    title: '견본헤어 시술표',
    columns: [
      [
        {
          items: [
            { n: '여성 커트', p: 21000, m: 40 },
            { n: '남성 커트', p: 15000, m: 30 },
            { n: '쉐도우펌', p: 60000, m: 90 },
            { n: '애즈펌', p: 65000, m: 90 },
            { n: '전체 염색', p: 72000, m: 120 },
          ],
        },
      ],
    ],
  },
  {
    id: '12-hair-long-list',
    about: '메뉴 18개, 작은 글씨, 두 단',
    category: 'hair',
    style: 'print',
    small: true,
    title: '견본헤어 전체 메뉴',
    columns: [
      [
        {
          title: '커트',
          items: [
            { n: '여성 커트', p: 25000 },
            { n: '남성 커트', p: 18000 },
            { n: '키즈 커트', p: 13000 },
            { n: '앞머리 커트', p: 5000 },
          ],
        },
        {
          title: '펌',
          items: [
            { n: '일반펌', p: 70000 },
            { n: '디지털펌', p: 120000 },
            { n: '볼륨매직', p: 90000 },
            { n: '다운펌', p: 20000 },
            { n: '애즈펌', p: 65000 },
          ],
        },
      ],
      [
        {
          title: '염색',
          items: [
            { n: '뿌리 염색', p: 50000 },
            { n: '전체 염색', p: 80000 },
            { n: '새치 염색', p: 45000 },
            { n: '탈색 1회', p: 70000 },
            { n: '탈색 2회', p: 120000 },
          ],
        },
        {
          title: '케어',
          items: [
            { n: '단백질 클리닉', p: 40000 },
            { n: '두피 스케일링', p: 30000 },
            { n: '헤드 스파', p: 35000 },
            { n: '드라이', p: 15000 },
          ],
        },
      ],
    ],
  },
  {
    id: '13-hair-with-notices',
    about: '메뉴 아래에 안내 문구(주차·할인·결제)가 같이 있음. 안내는 메뉴가 아님',
    category: 'hair',
    style: 'print',
    title: '견본헤어',
    columns: [
      [
        {
          items: [
            { n: '여성 커트', p: 24000 },
            { n: '남성 커트', p: 16000 },
            { n: '일반펌', p: 65000 },
            { n: '전체 염색', p: 70000 },
          ],
        },
      ],
    ],
    notes: [
      '※ 학생 10% 할인 (학생증 지참)',
      '※ 건물 주차 1시간 무료',
      '※ 카드·계좌이체 가능',
      '※ 예약은 앱에서 해 주세요',
    ],
  },
  {
    id: '14-nail-print',
    about: '인쇄한 네일 가격표, 소요 시간 없음',
    category: 'nail_lash',
    style: 'print',
    title: '견본네일 PRICE',
    columns: [
      [
        {
          title: 'HAND',
          items: [
            { n: '젤 원컬러', p: 40000 },
            { n: '그라데이션', p: 50000 },
            { n: '프렌치', p: 50000 },
            { n: '자석젤', p: 55000 },
          ],
        },
        {
          title: 'CARE',
          items: [
            { n: '손 케어', p: 15000 },
            { n: '젤 제거', p: 10000 },
          ],
        },
      ],
    ],
  },
  {
    id: '15-nail-hand-foot-columns',
    about: '두 단(핸드·페디), 소요 시간 없음',
    category: 'nail_lash',
    style: 'print',
    price: 'won',
    title: '모의네일 메뉴',
    columns: [
      [
        {
          title: 'HAND',
          items: [
            { n: '핸드 원컬러', p: 40000 },
            { n: '핸드 그라데이션', p: 50000 },
            { n: '핸드 아트', p: 65000 },
          ],
        },
      ],
      [
        {
          title: 'FOOT',
          items: [
            { n: '페디 원컬러', p: 50000 },
            { n: '페디 그라데이션', p: 60000 },
            { n: '각질 케어', p: 30000 },
          ],
        },
      ],
    ],
  },
  {
    id: '16-nail-options',
    about: '네일 메뉴마다 추가 요금(파츠·제거·연장, 금액 없는 줄 하나)',
    category: 'nail_lash',
    style: 'print',
    title: '견본네일',
    columns: [
      [
        {
          items: [
            {
              n: '젤 원컬러',
              p: 40000,
              o: [
                { n: '타샵 제거', a: 10000 },
                { n: '파츠 1개', a: 1000 },
              ],
            },
            {
              n: '젤 아트',
              p: 60000,
              o: [
                { n: '연장 1개', a: 5000 },
                { n: '아트 추가', a: null, t: '디자인에 따라 다름' },
              ],
            },
            { n: '손 케어', p: 15000 },
          ],
        },
      ],
    ],
  },
  {
    id: '17-lash-times-column',
    about: '속눈썹 메뉴, 소요 시간 칸이 따로',
    category: 'nail_lash',
    style: 'paper',
    time: 'col',
    title: '견본 래쉬',
    columns: [
      [
        {
          items: [
            { n: '클래식 연장', p: 50000, m: 90 },
            { n: '볼륨 연장', p: 70000, m: 120 },
            { n: '속눈썹 펌', p: 40000, m: 60 },
            { n: '래쉬 리프트', p: 45000, m: 60 },
            { n: '연장 제거', p: 10000, m: 20 },
          ],
        },
      ],
    ],
  },
  {
    id: '18-nail-pastel-card',
    about: '꾸민 파스텔 카드(영어 제목), 가격 앞에 ₩',
    category: 'nail_lash',
    style: 'pastel',
    price: 'krw',
    title: 'Sample Nail Menu',
    columns: [
      [
        {
          title: 'Gel',
          items: [
            { n: '원컬러', p: 38000 },
            { n: '글리터', p: 45000 },
            { n: '마블', p: 55000 },
          ],
        },
        {
          title: 'Care',
          items: [
            { n: '큐티클 케어', p: 12000 },
            { n: '젤 오프', p: 10000 },
          ],
        },
      ],
    ],
  },
  {
    id: '19-nail-glare',
    about: '코팅한 메뉴판에 빛이 반사됨(글자는 보임)',
    category: 'nail_lash',
    style: 'print',
    glare: true,
    title: '견본네일 가격',
    columns: [
      [
        {
          items: [
            { n: '젤 원컬러', p: 42000 },
            { n: '시럽 젤', p: 48000 },
            { n: '프렌치', p: 52000 },
            { n: '젤 연장', p: 70000 },
            { n: '페디 원컬러', p: 50000 },
          ],
        },
      ],
    ],
  },
  {
    id: '20-lash-price-range',
    about: '속눈썹, 가격 범위와 기간별 리터치',
    category: 'nail_lash',
    style: 'print',
    title: '견본 속눈썹',
    columns: [
      [
        {
          items: [
            { n: '클래식 연장', p: 50000, range: '50,000~70,000' },
            { n: '볼륨 연장', p: 70000, range: '70,000~90,000' },
            { n: '리터치 3주 이내', p: 30000 },
            { n: '리터치 4주 이내', p: 40000 },
            { n: '속눈썹 펌', p: 40000 },
          ],
        },
      ],
    ],
  },
  {
    id: '21-nail-neon-minutes',
    about: '어두운 바탕 네온 글씨, 소요 시간을 "60min"처럼',
    category: 'nail_lash',
    style: 'neon',
    time: 'col',
    timeFormat: 'min',
    title: 'SAMPLE NAIL BAR',
    columns: [
      [
        {
          items: [
            { n: '원컬러', p: 40000, m: 60 },
            { n: '그라데이션', p: 50000, m: 75 },
            { n: '아트 젤', p: 65000, m: 90 },
            { n: '젤 제거', p: 10000, m: 20 },
          ],
        },
      ],
    ],
  },
  {
    id: '22-not-menu-storefront',
    about: '메뉴판이 아님: 가게 앞 간판 그림',
    category: 'hair',
    html: `<div class="storefront"><div class="sign">견본헤어</div><div class="door"><span>OPEN</span></div>
      <div class="window"></div><div class="window right"></div></div>`,
  },
  {
    id: '23-not-menu-hours',
    about: '메뉴판이 아님: 영업시간 안내문(숫자는 있지만 메뉴·가격 없음)',
    category: 'nail_lash',
    html: `<div class="board print"><h1>영업시간 안내</h1>
      <p class="big">평일 10:00 ~ 20:00</p><p class="big">토요일 10:00 ~ 18:00</p><p class="big">일요일·공휴일 휴무</p>
      <p class="note">점심시간 13:00 ~ 14:00</p></div>`,
  },
  {
    id: '24-not-menu-receipt',
    about: '메뉴판이 아님: 결제 영수증',
    category: 'hair',
    html: `<div class="receipt"><h3>영 수 증</h3><p>견본헤어</p><hr>
      <div class="r"><span>여성 커트</span><span>25,000</span></div><div class="r"><span>클리닉</span><span>30,000</span></div><hr>
      <div class="r b"><span>합계</span><span>55,000</span></div><div class="r"><span>카드</span><span>55,000</span></div>
      <p class="small">2026-12-01 14:32 · 승인번호 00000000</p></div>`,
  },
  // ── 어려운 견본(12/14 nnoinn, #856): 실제 원장님 사진에 가까운 것 ──
  {
    id: '25-hair-handwriting',
    about: '손글씨 메뉴판(줄 공책), 이름 옆 괄호 소요 시간',
    category: 'hair',
    style: 'hand',
    time: 'paren',
    price: 'won',
    rotate: -2,
    title: '견본 헤어 메뉴',
    columns: [
      [
        {
          items: [
            { n: '여자 커트', p: 22000, m: 40 },
            { n: '남자 커트', p: 15000, m: 30 },
            { n: '볼륨매직', p: 110000, m: 150 },
            { n: '뿌리펌', p: 40000, m: 60 },
            { n: '새치 염색', p: 45000, m: 70 },
            { n: '두피 클리닉', p: 35000, m: 40 },
          ],
        },
      ],
    ],
  },
  {
    id: '26-nail-screen-photo',
    about: '모니터에 띄운 가격표를 비스듬히 찍은 사진(모아레 무늬), 소요 시간 칸',
    category: 'nail_lash',
    style: 'print',
    screen: true,
    time: 'col',
    price: 'won',
    rotate: -4,
    tilt: 12,
    title: '견본네일 가격 안내',
    columns: [
      [
        {
          items: [
            { n: '젤 원컬러', p: 45000, m: 60 },
            { n: '젤 그라데이션', p: 55000, m: 70 },
            { n: '자석젤', p: 60000, m: 80 },
            { n: '젤 제거', p: 10000, m: 20 },
            { n: '케어', p: 15000, m: 30 },
          ],
        },
      ],
    ],
  },
  {
    id: '27-hair-app-capture',
    about: '예약 앱 가격표 화면 캡처 모양(카드 목록, 설명 줄, 소요시간 줄, 범위 가격)',
    category: 'hair',
    style: 'app',
    price: 'won',
    title: '견본헤어 강남점',
    columns: [
      [
        {
          title: '커트',
          items: [
            { n: '디자인 컷', p: 28000, m: 50, desc: '샴푸·스타일링 포함' },
            { n: '남성 컷', p: 20000, m: 40 },
          ],
        },
        {
          title: '펌',
          items: [
            { n: '젤리펌', p: 90000, m: 150, desc: '기장에 따라 금액이 달라져요' },
            { n: '다운펌', p: 25000, m: 30 },
          ],
        },
        {
          title: '컬러',
          items: [{ n: '전체 컬러', p: 70000, range: '70,000원~', m: 120 }],
        },
      ],
    ],
  },
  {
    id: '28-nail-low-res',
    about: '작게 찍혀 글자가 뭉개진 낮은 해상도 사진',
    category: 'nail_lash',
    style: 'print',
    lowres: 0.36,
    title: '견본 네일',
    columns: [
      [
        {
          items: [
            { n: '젤 기본', p: 40000 },
            { n: '젤 아트', p: 55000 },
            { n: '페디 젤', p: 50000 },
            { n: '연장', p: 30000 },
            { n: '속눈썹 연장', p: 65000 },
            { n: '속눈썹 제거', p: 10000 },
          ],
        },
      ],
    ],
  },
  {
    id: '29-hair-glare-over-text',
    about: '조명 빛 반사가 가격 한 칸과 소요 시간 한 칸의 글자를 덮음',
    category: 'hair',
    style: 'print',
    glare: true,
    smudgeKind: 'wash',
    time: 'paren',
    title: '견본헤어 시술 안내',
    columns: [
      [
        {
          items: [
            { n: '여성 커트', p: 24000, m: 40 },
            { n: '히피펌', p: 95000, m: 160, smudge: 'price' },
            { n: '셋팅펌', p: 110000, m: 150, smudge: 'time' },
            { n: '전체 탈색', p: 90000, m: 120 },
            { n: '클리닉', p: 30000, m: 30 },
          ],
        },
      ],
    ],
  },
  {
    id: '30-nail-cropped',
    about: '가격표 아래쪽이 사진 밖으로 잘림(보이는 7줄만 정답)',
    category: 'nail_lash',
    style: 'paper',
    price: 'won',
    cropAfter: 7,
    title: '견본 네일 가격표',
    columns: [
      [
        {
          items: [
            { n: '손 케어', p: 15000 },
            { n: '젤 원컬러', p: 42000 },
            { n: '젤 프렌치', p: 50000 },
            { n: '글리터 그라데이션', p: 52000 },
            { n: '젤 보수(1개)', p: 5000 },
            { n: '발 케어', p: 20000 },
            { n: '페디 원컬러', p: 48000 },
            { n: '페디 아트', p: 60000 },
            { n: '젤 제거', p: 10000 },
            { n: '연장(1개)', p: 4000 },
            { n: '파라핀 팩', p: 15000 },
          ],
        },
      ],
    ],
  },
  {
    id: '31-hair-abbreviations',
    about: '줄임말 이름(C/T, D/P 등)과 만원 단위 가격(2.5 = 25,000원)',
    category: 'hair',
    style: 'print',
    price: 'tenThousand',
    title: '견본헤어 PRICE',
    subtitle: '(단위: 만원)',
    columns: [
      [
        {
          items: [
            { n: '여 C/T', p: 25000 },
            { n: '남 C/T', p: 18000 },
            { n: 'D/P', p: 120000 },
            { n: 'S/P', p: 110000 },
            { n: 'M/S', p: 150000 },
            { n: '전체 C/L', p: 80000 },
          ],
        },
      ],
    ],
  },
  {
    id: '32-nail-handwriting-corrections',
    about: '손글씨 가격표, 옛 가격에 줄을 긋고 옆에 새 가격을 씀(새 가격이 정답)',
    category: 'nail_lash',
    style: 'hand',
    price: 'won',
    rotate: 2,
    title: '견본 네일·속눈썹',
    columns: [
      [
        {
          items: [
            { n: '젤 원컬러', p: 45000, old: 40000 },
            { n: '젤 아트', p: 60000 },
            { n: '속눈썹 연장', p: 70000, old: 65000 },
            { n: '속눈썹 펌', p: 50000 },
            { n: '젤 제거', p: 10000 },
          ],
        },
      ],
    ],
  },
];

// ── 정답 ──
function expectOf(sample) {
  if (sample.html) return { outcome: 'unreadable', category: sample.category };
  const footer = sample.footerOptions;
  const items = sample.columns.flat().flatMap((section) =>
    section.items.map((item) => {
      const options = (item.o ?? []).map((option) => ({ name: option.n, amount: option.a }));
      if (footer?.appliesTo.includes(item.n)) {
        options.push(...footer.options.map((option) => ({ name: option.n, amount: option.a })));
      }
      return {
        name: item.smudge === 'name' ? '' : item.n,
        price: item.smudge === 'price' ? null : item.p,
        priceRange: item.smudge === 'price' ? '' : (item.range ?? ''),
        durationMinutes: item.m === undefined || item.smudge === 'time' ? null : item.m,
        durationWritten: item.m !== undefined,
        options,
      };
    }),
  );
  // 사진에 그린 소제목. AI가 메뉴 줄로 읽으면 지어낸 줄과 따로 센다(12/16 nnoinn, #869)
  const headings = [
    ...new Set(
      sample.columns
        .flat()
        .map((section) => section.title)
        .filter(Boolean),
    ),
  ];
  return {
    outcome: 'read',
    category: sample.category,
    items: sample.cropAfter ? items.slice(0, sample.cropAfter) : items,
    ...(headings.length > 0 ? { headings } : {}),
  };
}

// ── 사진 ──
function itemHtml(item, sample) {
  const minutes = item.m === undefined ? '' : minutesText(item.m, sample.timeFormat);
  const nameCell =
    smudge(item.n, item.smudge === 'name', sample.smudgeKind) +
    (sample.time === 'paren' && minutes
      ? ` <span class="t">(${smudge(minutes, item.smudge === 'time', sample.smudgeKind)})</span>`
      : '');
  const timeCell =
    sample.time === 'col'
      ? `<td class="t">${smudge(minutes, item.smudge === 'time', sample.smudgeKind)}</td>`
      : '';
  const price = item.range ?? priceText(item.p, sample.price);
  const old = item.old ? `<s class="old">${priceText(item.old, sample.price)}</s> ` : '';
  const row = `<tr><td>${nameCell}</td>${timeCell}<td class="p">${old}${smudge(price, item.smudge === 'price', sample.smudgeKind)}</td></tr>`;
  if (!item.o) return row;
  const options = item.o
    .map(
      (option) =>
        `${option.n} ${option.a === null ? option.t : `+${priceText(option.a, sample.price)}`}`,
    )
    .join(' · ');
  const span = sample.time === 'col' ? 3 : 2;
  return `${row}<tr class="opt"><td colspan="${span}">└ 추가 요금: ${options}</td></tr>`;
}
function appHtml(sample) {
  const sections = sample.columns
    .flat()
    .map(
      (section) =>
        `<h2>${section.title}</h2>${section.items
          .map(
            (item) =>
              `<div class="card"><div><b>${item.n}</b>${item.desc ? `<p>${item.desc}</p>` : ''}${
                item.m === undefined ? '' : `<p>소요시간 ${minutesText(item.m)}</p>`
              }</div><div class="p">${item.range ?? priceText(item.p, sample.price)}</div></div>`,
          )
          .join('')}`,
    )
    .join('');
  return `<div class="app"><div class="bar"><span>12:30</span><span>▮▮▮ 76%</span></div>
    <div class="top">‹ ${sample.title}</div><div class="tabs"><span class="on">메뉴</span><span>리뷰</span><span>정보</span></div>${sections}
    <span class="mark">견본 SAMPLE</span></div>`;
}
function boardHtml(sample) {
  if (sample.html) return sample.html;
  if (sample.style === 'app') return appHtml(sample);
  const head =
    sample.time === 'col'
      ? '<tr class="head"><td>시술</td><td class="t">소요 시간</td><td class="p">가격</td></tr>'
      : '';
  const columns = sample.columns
    .map(
      (sections) =>
        `<div>${sections
          .map(
            (section) =>
              `${section.title ? `<h2>${section.title}</h2>` : ''}<table>${head}${section.items
                .map((item) => itemHtml(item, sample))
                .join('')}</table>`,
          )
          .join('')}</div>`,
    )
    .join('');
  const notes = [
    ...(sample.footerOptions ? [sample.footerOptions.text] : []),
    ...(sample.notes ?? []),
  ]
    .map((note) => `<p class="note">${note}</p>`)
    .join('');
  const classes = [
    'board',
    sample.style,
    sample.columns.length > 1 ? 'wide' : '',
    sample.small ? 'small' : '',
  ]
    .filter(Boolean)
    .join(' ');
  return `<div class="${classes}"><h1>${sample.title}</h1>${sample.subtitle ? `<p class="sub">${sample.subtitle}</p>` : ''}
    <div class="cols n${sample.columns.length}">${columns}</div>${notes}<span class="mark${sample.cropAfter ? ' top' : ''}">견본 SAMPLE</span></div>`;
}

const CSS = `
body{margin:0;width:1000px;height:1250px;display:flex;align-items:center;justify-content:center;overflow:hidden;
  background:radial-gradient(circle at 30% 20%,#a88a6a,#6b5440);font-family:'Apple SD Gothic Neo',sans-serif}
.stage{transform-origin:center}
.board{position:relative;width:640px;padding:44px 52px;border-radius:6px;box-shadow:0 18px 40px rgba(0,0,0,.45)}
.board.wide{width:860px}
.print{background:#fdfdfb;color:#1f1f1f}
.paper{background:#f4ecd6;color:#3a2f25;font-family:'AppleMyungjo',serif}
.chalk{background:#23302a;color:#f4f4ec;text-shadow:0 0 2px rgba(255,255,255,.5);border:14px solid #7a5a3a}
.chalk td{font-weight:500}
.pastel{background:linear-gradient(160deg,#fde2ea,#e7e1fb);color:#5a3a55;border-radius:28px}
.neon{background:#121018;color:#ff8ad8;text-shadow:0 0 6px #ff4fc3,0 0 14px #ff4fc3}
.cols{display:grid;gap:52px}.cols.n2{grid-template-columns:1fr 1fr}
h1{font-size:42px;text-align:center;margin:0 0 20px}.sub{text-align:right;font-size:20px;margin:-8px 0 8px}
h2{font-size:26px;margin:22px 0 6px;border-bottom:2px solid currentColor;padding-bottom:4px}
table{width:100%;font-size:27px;border-collapse:collapse;color:inherit}td{padding:7px 0;vertical-align:top}
.p{text-align:right;white-space:nowrap}.t{white-space:nowrap;padding:7px 16px}
td .t{padding:0;font-size:22px}
tr.head td{font-size:19px;opacity:.7;border-bottom:1px solid currentColor}
tr.opt td{font-size:19px;padding:0 0 8px 18px;opacity:.85}
.small table{font-size:20px}.small h2{font-size:21px;margin-top:14px}.small td{padding:4px 0}
.note{font-size:20px;margin:10px 0 0}
.smudge{filter:blur(7px);display:inline-block}
.mark{position:absolute;right:14px;bottom:8px;font-size:13px;opacity:.35}
.board.glare{background:#e6e5df}
.glare::after{content:'';position:absolute;inset:0;border-radius:6px;pointer-events:none;
  background:radial-gradient(ellipse 300px 120px at 40% 52%,rgba(255,255,255,.78),rgba(255,255,255,0) 75%)}
.big{font-size:34px;margin:18px 0}
.hand{background:#fbfaf3;color:#1d2a5a;font-family:'Nanum Pen Script','NanumPen',cursive;border-radius:2px;
  background-image:repeating-linear-gradient(#fbfaf3 0 43px,#c9d6ea 43px 44px)}
.hand table{font-size:40px}.hand h1{font-size:54px}.hand h2{font-size:38px;border:0}.hand td .t{font-size:32px}
.old{opacity:.8;margin-right:8px}
.wash{display:inline-block;color:rgba(255,255,255,0);border-radius:40%;
  background:radial-gradient(ellipse at center,rgba(255,255,255,1) 55%,rgba(255,255,255,.85) 80%);box-shadow:0 0 26px 20px #fff}
.screen{padding:26px;background:#111;border-radius:22px;box-shadow:0 18px 40px rgba(0,0,0,.5)}
.screen .board{box-shadow:none}
.moire{position:absolute;inset:0;pointer-events:none;mix-blend-mode:multiply;opacity:.85;
  background:repeating-linear-gradient(83deg,rgba(90,120,255,.35) 0 2px,rgba(255,255,255,0) 2px 5px),
    repeating-linear-gradient(-7deg,rgba(255,90,170,.25) 0 2px,rgba(255,255,255,0) 2px 6px)}
.app{position:relative;width:560px;background:#fff;color:#222;padding:0 0 30px;box-shadow:0 0 0 1px #ddd;font-size:22px}
.app .bar{display:flex;justify-content:space-between;padding:10px 22px;font-size:17px}
.app .top{font-size:26px;font-weight:700;padding:10px 22px 14px}
.app .tabs{display:flex;gap:34px;padding:0 22px;border-bottom:1px solid #e3e3e3;font-size:21px;color:#888}
.app .tabs .on{color:#222;font-weight:700;border-bottom:3px solid #222;padding-bottom:10px}
.app h2{font-size:20px;color:#666;border:0;margin:18px 22px 4px;padding:0}
.app .card{display:flex;justify-content:space-between;gap:16px;padding:14px 22px;border-bottom:1px solid #f0f0f0}
.app .card b{font-size:23px}.app .card p{margin:4px 0 0;font-size:17px;color:#888}.app .card .p{font-weight:700;white-space:nowrap}
.mark.top{top:8px;bottom:auto}
.storefront{position:relative;width:760px;height:620px;background:#d9d3c7;border:10px solid #444}
.storefront .sign{position:absolute;left:0;right:0;top:0;height:130px;background:#1e5b4f;color:#fff;font-size:72px;
  font-weight:700;text-align:center;line-height:130px}
.storefront .door{position:absolute;left:300px;bottom:0;width:160px;height:380px;background:#8fb4c9;border:8px solid #333}
.storefront .door span{position:absolute;top:60px;left:28px;background:#d33;color:#fff;font-size:30px;padding:4px 12px}
.storefront .window{position:absolute;left:40px;bottom:90px;width:200px;height:260px;background:#a9c7d6;border:8px solid #333}
.storefront .window.right{left:520px}
.receipt{width:420px;background:#fff;padding:30px 34px;font-family:'Apple SD Gothic Neo',monospace;font-size:22px;
  box-shadow:0 12px 30px rgba(0,0,0,.4)}
.receipt h3{text-align:center;font-size:30px;margin:0 0 6px}.receipt p{text-align:center;margin:4px 0}
.receipt .r{display:flex;justify-content:space-between;margin:6px 0}.receipt .b{font-weight:700}.receipt .small{font-size:16px}
`;

const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage({ viewport: { width: 1000, height: 1250 } });
for (const sample of SAMPLES) {
  const transform = [
    sample.tilt ? `perspective(1400px) rotateX(${sample.tilt}deg)` : '',
    sample.rotate ? `rotate(${sample.rotate}deg)` : '',
  ]
    .filter(Boolean)
    .join(' ');
  const board = boardHtml(sample).replace(
    'class="board',
    `class="board${sample.glare ? ' glare' : ''}`,
  );
  const filter = sample.blur ? `filter:blur(${sample.blur}px);` : '';
  const inner = sample.screen
    ? `<div class="screen"><div style="position:relative">${board}<div class="moire"></div></div></div>`
    : board;
  const file = `${sample.id}.jpg`;
  if (sample.lowres) {
    // 작게 찍은 사진을 다시 크게 늘린다(글자가 뭉개진 낮은 해상도)
    const small = await browser.newPage({
      viewport: {
        width: Math.round(1000 * sample.lowres),
        height: Math.round(1250 * sample.lowres),
      },
    });
    await small.setContent(
      `<style>${CSS}body{width:auto;height:100vh}.stage{transform:scale(${sample.lowres})}</style><div class="stage">${inner}</div>`,
    );
    const bytes = await small.screenshot({ type: 'jpeg', quality: 55 });
    await small.close();
    await page.setContent(
      `<style>body{margin:0}</style><img src="data:image/jpeg;base64,${bytes.toString('base64')}" style="width:1000px;height:1250px">`,
    );
  } else {
    await page.setContent(
      `<style>${CSS}</style><div class="stage" style="transform:${transform || 'none'};${filter}">${inner}</div>`,
    );
  }
  if (sample.cropAfter) {
    // cropAfter 줄까지만 사진에 들어오게 판을 내린다. 다음 줄은 글자가 시작되기 전에서 잘린다
    const rowTop = await page.evaluate(
      (index) => document.querySelectorAll('tr:not(.opt)')[index].getBoundingClientRect().top,
      sample.cropAfter,
    );
    await page.evaluate(
      (shift) => {
        document.querySelector('.stage').style.transform = `translateY(${shift}px)`;
      },
      1250 - (rowTop + 3),
    );
  }
  await page.screenshot({ path: join(HERE, file), type: 'jpeg', quality: 72 });
  const answer = { about: sample.about, files: [file], expect: expectOf(sample) };
  writeFileSync(join(HERE, `${sample.id}.json`), `${JSON.stringify(answer, null, 2)}\n`);
  console.log(sample.id);
}
await browser.close();
// 정답 파일을 레포의 글 모양(Prettier)으로 맞춘다. 다시 만들어도 npm run format이 바꾸지 않게
execFileSync(process.execPath, [
  require.resolve('prettier/bin/prettier.cjs'),
  '--write',
  ...SAMPLES.map((sample) => join(HERE, `${sample.id}.json`)),
]);
