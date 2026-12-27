import {
  AUTO_VISIT_AFTER_HOURS,
  BUSINESS_DOC_WAIT_DAYS,
  CRON_FAILURE_ALERT_COUNT,
  DISPUTE_DEADLINE_BUSINESS_HOURS,
  HOLD_MINUTES,
  INACTIVE_SHOP_DAYS,
  MAINTENANCE_MAX_HOURS,
  NO_SHOW_PENALTY_RATE,
  NOTICE_BANNER_DAYS_MAX,
  NOTIFICATION_INBOX_DAYS,
  OPTION_REFUND_ANSWER_HOURS,
  OWNER_FAULT_COUPON_AMOUNT,
  OWNER_FAULT_PENALTY_AMOUNT,
  PRICE_RAISE_DAYS,
  PRICE_RAISE_LIST_DAYS,
  PUSH_QUIET_HOURS,
  REUSE_DAYS,
} from '@/server/policy';

// 운영자 이용 매뉴얼의 내용 (A-114). 매뉴얼 글은 이 파일 하나에만 두고, 화면(page.tsx)은 그대로 보여 준다.
// 운영자 화면을 만들거나 바꾸면 같은 PR에서 여기도 고친다. 새 화면에 설명이 없으면 manual.test.ts가 실패한다.
// 정책 숫자는 직접 쓰지 않고 @/server/policy에서 가져와서, 숫자가 바뀌면 매뉴얼도 같이 바뀐다.
// 버튼과 칸 이름은 화면에 보이는 그대로 [ ] 안에 쓴다.
// 사진은 main에 머지될 때마다 GitHub 검사(E2E)가 새로 찍고, at에 적은 버튼에 번호를 붙인다(tests/e2e/admin-manual.spec.ts).
// 사진에 표시할 버튼을 찾지 못하면 그 검사가 실패한다. 화면의 글이 바뀌면 manual.test.ts가 이 설명을 다시 보게 한다.

/** 순서 하나. 사진에서 at에 적은 버튼이나 칸에 같은 번호가 붙는다 */
export type ManualStep = { at: string; text: string };

/** 사진 한 장과 그 사진에서 하는 일 */
export type ManualScreen = {
  /** 사진 파일 이름. 영어 소문자와 하이픈 */
  shot: string;
  /** 사진 높이(화면 px). 화면이 길어져서 번호가 더 아래로 가면 거기까지 저절로 늘어난다 */
  height: number;
  /** 첫 번호 위로 더 보여 줄 높이(px). 안 적으면 칸 제목이 보일 만큼만 */
  above?: number;
  /** 왼쪽 메뉴와 위 줄까지 넣은 사진 */
  whole?: boolean;
  steps: readonly ManualStep[];
};

/** 사진에서 번호를 붙일 자리 중 화면에 글자로 이름이 없는 것(찾는 법은 admin-manual.spec.ts) */
export const FIRST_ROW = '목록의 첫 줄';
export const LOGO = '로고';
export const MY_NAME = '내 이름';
export const CHECK_BOX = '체크 칸';
export const CHECK_ALL = '맨 위 체크 칸';

export type ManualSection = {
  /** 목차에서 누르면 가는 자리(#id). 영어 소문자와 하이픈 */
  id: string;
  title: string;
  /** [화면 열기]로 여는 주소. 목록에서 골라 들어가는 상세 화면은 비운다 */
  href?: string;
  when: string;
  /** 사진과 순서 */
  screens: readonly ManualScreen[];
  /** 사진 없이 덧붙이는 설명 */
  how?: readonly string[];
  careful?: readonly string[];
};

export type ManualGroup = { title: string; sections: readonly ManualSection[] };

export type ManualCheck = { text: string; href: string };

const won = (amount: number) => `${amount.toLocaleString('ko-KR')}원`;

/** 날마다 볼 것. 돈이나 답을 기다리는 사람이 있는 것부터 */
export const DAILY_CHECKS: readonly ManualCheck[] = [
  { text: '화면 맨 위에 예약 작업 경고가 있으면 그것부터 보기', href: '/admin/jobs' },
  { text: '정리되지 않은 결제와 환불 처리하기', href: '/admin/payment-issues' },
  { text: '새 이의제기 확인하기', href: '/admin/disputes' },
  { text: '문의에 답하기', href: '/admin/inquiries' },
  { text: '입점 신청 심사하기', href: '/admin/shops' },
  { text: '새 신고 확인하기', href: '/admin/reports' },
];

/** 목요일 정산서는 새벽에 만들어져서 수요일까지 끝낸다 */
export const WEEKLY_CHECKS: readonly ManualCheck[] = [
  { text: '확인이 끝난 이의제기에 결론 기록하기', href: '/admin/disputes' },
  { text: '넘어온 옵션 환불 신청에 답하기', href: '/admin/disputes/option-refunds' },
  { text: '확인이 끝난 정산 보류 풀기', href: '/admin/settlements' },
];

export const MANUAL_GROUPS: readonly ManualGroup[] = [
  {
    title: '시작',
    sections: [
      {
        id: 'home',
        title: '첫 화면',
        href: '/admin',
        when: '하루를 시작할 때 봐요. 확인할 일이 카드마다 몇 건인지 보여요.',
        screens: [
          {
            shot: 'home',
            height: 700,
            whole: true,
            steps: [
              {
                at: '결제·환불 확인',
                text: '카드를 누르면 그 일을 처리하는 화면으로 가요. 손님 돈이 걸린 [결제·환불 확인]부터 봐요.',
              },
              { at: LOGO, text: '왼쪽 위 로고를 누르면 언제든 첫 화면으로 돌아와요.' },
              { at: MY_NAME, text: '이름을 누르면 이름을 바꾸거나 로그아웃할 수 있어요.' },
            ],
          },
          {
            shot: 'home-metrics',
            height: 1240,
            steps: [
              {
                at: '최근 30일',
                text: '카드 아래로 내리면 [핵심 지표]가 있어요. 최근 7일과 30일 중에서 골라요. 오늘은 지금까지의 수예요.',
              },
              {
                at: '거래액',
                text: '큰 숫자 아래에 어떻게 센 숫자인지 적혀 있어요. 거래액은 취소·무효가 된 예약을 뺀 금액이고, 뺀 금액은 [취소된 예약 금액]에 따로 보여요.',
              },
              {
                at: '판매율',
                text: '할인율마다 얼마나 팔렸는지 견줘 봐요. 판매율은 운영자만 보고, 원장님 통계에는 나오지 않아요.',
              },
              {
                at: '표로 보기',
                text: '막대에 마우스를 올리면 그날의 수가 보여요. 모든 날의 수는 [표로 보기]를 눌러요.',
              },
            ],
          },
        ],
        how: [
          `핵심 지표에서 '-'는 0이 아니라 아직 셀 것이 없다는 뜻이에요. ${REUSE_DAYS}일 재이용률은 첫 예약 뒤 ${REUSE_DAYS}일이 지난 고객이 생겨야 나와요.`,
          '[등록증 가리기 대기]: 주민등록번호 뒷자리를 아직 가리지 못한 새 등록증이에요. 저절로 다시 가리니 기다리면 돼요. 샵 이름을 누르면 샵 상세로 가요.',
        ],
        careful: [
          '버튼을 누른 뒤 "결과를 받지 못했어요"가 보이면 연결이 끊겨 처리됐는지 모르는 거예요. 적던 글은 그대로 남아 있어요. 이미 처리됐는지 확인하고 다시 눌러 주세요. 다시 눌러도 두 번 처리되지는 않아요.',
          '사유와 메모는 운영자 기록에 남고 지울 수 없어요. 전화번호나 계좌번호 같은 개인정보는 적지 마세요.',
          `화면 맨 위에 등록증 AI 한도 경고가 보이면 개발 담당에게 바로 알려 주세요. ${BUSINESS_DOC_WAIT_DAYS}일 안에 가리지 못하면 파일이 저절로 지워져서 원장님이 다시 올려야 해요.`,
          '자리를 비울 때는 로그아웃해 주세요.',
        ],
      },
    ],
  },
  {
    title: '샵',
    sections: [
      {
        id: 'shops',
        title: '입점 승인',
        href: '/admin/shops',
        when: '원장님이 입점을 신청했을 때 써요. 승인해야 매물을 올릴 수 있어요.',
        screens: [
          {
            shot: 'shops',
            height: 330,
            steps: [
              { at: '승인 대기', text: '[승인 대기]에 심사할 신청이 모여 있어요.' },
              {
                at: FIRST_ROW,
                text: '줄을 두 번 누르면 심사 화면이 열려요. 샵이 많으면 표 아래 번호로 쪽을 넘겨요.',
              },
              { at: 'AI 자동 승인', text: 'AI가 저절로 승인한 샵은 [AI 자동 승인]에서 모아 봐요.' },
              {
                at: '입점 승인 검색',
                text: '샵 이름, 상호, 대표자나 사업자등록번호 전체로 찾아요. 고른 상태 안에서만 찾으니, 다 보려면 [전체]를 먼저 골라요.',
              },
            ],
          },
          {
            shot: 'shop-review',
            height: 800,
            steps: [
              {
                at: 'AI 확인',
                text: '[AI 확인] 칸에서 걸린 이유를 봐요. AI가 읽은 값과 원장님이 적은 값도 나란히 보여요.',
              },
              {
                at: '사업자 정보',
                text: '[사업자 정보] 칸에서 등록증을 열어 직접 보고, 적은 값과 견줘요.',
              },
              { at: '네이버에서 찾기', text: '[네이버에서 찾기]로 진짜 있는 샵인지 봐요.' },
              { at: '승인', text: '문제가 없으면 [승인]을 눌러요.' },
              {
                at: '반려',
                text: '고칠 것이 있으면 [반려]를 눌러요. 사유는 원장님에게 그대로 보이니 무엇을 고치면 되는지 적어 주세요.',
              },
            ],
          },
        ],
        how: ['AI 자동 승인을 켜 두면 모두 맞는 신청은 저절로 승인돼요.'],
        careful: [
          '승인은 되돌릴 수 없어요.',
          '등록증을 가리는 중이면 아직 승인할 수 없어요. 가린 뒤에 승인하거나, 문제가 있으면 바로 반려해요.',
          '등록증에 주민등록번호 뒷자리가 보이면 반려하면서 [등록증 파일도 지우기]를 골라요.',
          '같은 사업자등록번호의 다른 샵이 보이면 그 샵의 취소 기록을 먼저 확인해요.',
        ],
      },
      {
        id: 'shop-detail',
        title: '샵 상세',
        when: '샵 하나를 자세히 보거나, 매물을 내리거나, 사업자 정보를 고칠 때 써요.',
        screens: [
          {
            shot: 'shop-detail-info',
            height: 560,
            steps: [
              {
                at: '사업자 정보 수정',
                text: '[사업자 정보 수정]: 원장님이 보낸 새 등록증을 확인한 뒤 고쳐요.',
              },
              {
                at: '회원 정보 보기',
                text: '[회원 정보 보기]: 원장님의 가입일과 이메일을 봐요.',
              },
              {
                at: '원장님 이력 보기',
                text: '[원장님 이력 보기]: 이 원장님에게 있었던 일을 시각 순으로 봐요.',
              },
              { at: '알림 보내기', text: '[알림 보내기]: 이 원장님 한 분에게 알림을 보내요.' },
              {
                at: '네이버에서 보기',
                text: '[네이버에서 보기]: 네이버에 올라온 가격과 샵 정보를 견줘 봐요.',
              },
              {
                at: '이 샵 정산 보기',
                text: '[이 샵 정산 보기]: 정산서를 보고, 이 샵 전체의 정산을 보류하거나 풀어요.',
              },
            ],
          },
          {
            shot: 'shop-detail-work',
            height: 760,
            steps: [
              {
                at: '연결된 계정',
                text: '[연결된 계정]: 이 샵에 들어온 디자이너와 매니저를 봐요. 신고나 분쟁이 있을 때만 [연결 끊기]로 내보내요.',
              },
              {
                at: '샵 작업 기록',
                text: '[샵 작업 기록]: 원장님, 매니저, 디자이너가 매물·예약·메뉴와 계정 초대·내보내기를 언제 했는지 봐요. 매물을 고쳤으면 무엇을 바꿨는지, 부분 마감과 다시 열기는 몇 개인지도 나와요. 바꾸기 전과 후의 값은 남지 않아요. 다시 올린 매물은 [원래 매물]을 눌러 취소된 매물을 봐요.',
              },
              {
                at: '판매율',
                text: '[판매율]: 이 샵의 매물이 얼마나 팔렸는지 최근 7일과 30일을 나란히 봐요. 매물이 적은 샵은 하나만 팔려도 비율이 크게 바뀌니 괄호 안의 개수도 같이 봐요. 원장님에게는 보이지 않는 숫자예요.',
              },
              {
                at: '게시 멈추기',
                text: '[게시 멈추기]: 새 매물을 올리지 못하게 막아요. 이미 올린 매물과 예약은 그대로예요. 확인이 끝나면 [다시 열기]를 눌러요.',
              },
              {
                at: '강제 마감',
                text: '[강제 마감]: 아직 예약되지 않은 매물을 고객 목록에서 바로 내려요.',
              },
            ],
          },
        ],
        how: [
          '입점 승인이나 회원의 [원장님]에서 줄을 두 번 누르면 열려요.',
          '아래 [취소 기록]에서 원장님 사정으로 취소한 횟수와 시작 몇 시간 전이었는지 기간을 골라 봐요.',
        ],
        careful: [
          '강제 마감은 되돌릴 수 없어요. 손님이 결제 중인 매물은 마감되지 않아요.',
          '연결 끊기도 되돌릴 수 없어요. 그 사람과 원장님에게 알림이 가고, 다시 들어오려면 원장님이 새로 초대해야 해요.',
          '고른 사유는 원장님에게 보이고, 운영자 메모는 보이지 않아요.',
        ],
      },
      {
        id: 'inactive-shops',
        title: '활동이 줄어든 샵',
        href: '/admin/shops/inactive',
        when: `승인된 샵이 ${INACTIVE_SHOP_DAYS}일 넘게 새 매물을 올리지 않았을 때 연락하려고 써요.`,
        screens: [
          {
            shot: 'inactive-shops',
            height: 360,
            steps: [
              {
                at: CHECK_BOX,
                text: '여러 곳에 보내려면 체크 칸으로 골라 한꺼번에 보내요. 샵이 많으면 표 아래 번호로 쪽을 넘기고, 쪽마다 골라서 보내요.',
              },
              { at: '알림 보내기', text: '한 곳에 보낼 때는 그 줄의 [알림 보내기]를 눌러요.' },
              {
                at: '연락함',
                text: '전화나 카카오톡으로 연락했으면 [연락함]을 눌러 남겨요. 최근에 연락한 샵은 첫 화면에서 빠져요.',
              },
            ],
          },
        ],
      },
      {
        id: 'price-raises',
        title: '정가 확인',
        href: '/admin/shops/price-raises',
        when: `정가를 올린 지 ${PRICE_RAISE_DAYS}일 안에 그 메뉴로 매물을 올린 곳이 있을 때 봐요. 할인율이 커 보이게 정가를 부풀렸는지 확인해요.`,
        screens: [
          {
            shot: 'price-raises',
            height: 360,
            steps: [
              {
                at: FIRST_ROW,
                text: '할인가를 예전 정가와 견줘요. 예전 정가보다 싸지 않으면 빨간 글씨로 보여요. 이상하면 줄을 두 번 눌러 샵 상세로 가요. 건수가 많으면 표 아래 번호로 쪽을 넘겨요.',
              },
              { at: '네이버', text: '[네이버에서 보기]로 네이버에 올린 가격도 견줘 봐요.' },
              {
                at: '확인함',
                text: '문제가 없으면 [확인함]을 눌러요. 그 메뉴로 의심되는 매물을 또 올리면 다시 나와요.',
              },
            ],
          },
        ],
        how: ['이상하면 샵 상세에서 원장님에게 알림을 보내거나 매물을 내려요.'],
        careful: [
          '값을 잘못 적어 고쳤거나 재료값이 올라서 바꾼 경우도 있어요. 먼저 원장님에게 물어봐요.',
          `최근 ${PRICE_RAISE_LIST_DAYS}일 안에 올린 매물만 보여요. 처음부터 비싸게 적은 정가는 여기에 나오지 않아요.`,
        ],
      },
    ],
  },
  {
    title: '회원과 예약',
    sections: [
      {
        id: 'users',
        title: '회원',
        href: '/admin/users',
        when: '고객이나 원장님 한 사람을 찾을 때 써요.',
        screens: [
          {
            shot: 'users',
            height: 420,
            steps: [
              { at: '원장님', text: '[고객]과 [원장님] 중에 골라요.' },
              {
                at: '회원 검색',
                text: '이름, 이메일, 휴대폰 전체 번호로 찾아요. 찾은 회원이 많으면 표 아래 번호로 쪽을 넘겨요.',
              },
              {
                at: FIRST_ROW,
                text: '줄을 두 번 누르면 그 회원의 상세가 열려요. 고객은 쿠폰과 최근 예약이, 원장님은 역할과 샵이 보여요. 쿠폰이 "탈퇴로 없어짐"이면 손님이 탈퇴할 때 없어진 쿠폰이에요. 계정을 되살려도 돌아오지 않아요.',
              },
            ],
          },
          {
            shot: 'owner-detail',
            height: 480,
            steps: [
              { at: '이력 보기', text: '이 회원에게 있었던 일을 시각 순으로 봐요.' },
              {
                at: '번호 보기',
                text: '가린 이메일과 휴대폰 번호를 보여 줘요. 누가 언제 봤는지 기록에 남아요.',
              },
              {
                at: '샵 상세 보기',
                text: '사업자 정보, 정산 계좌, 매물 관리는 샵 상세에서 봐요. 디자이너와 매니저는 지금 연결된 샵이 열려요.',
              },
            ],
          },
          {
            shot: 'users-notify',
            height: 420,
            steps: [
              { at: CHECK_BOX, text: '여러 명에게 같은 알림을 보내려면 체크 칸으로 골라요.' },
              {
                at: CHECK_ALL,
                text: '표 맨 위 체크 칸을 누르면 다른 쪽에 있는 회원까지 찾은 회원을 모두 골라요.',
              },
              {
                at: '알림 보내기',
                text: '위에 나온 [알림 보내기]를 눌러 제목과 내용을 적어요. 보내기 전에 받는 사람 수를 다시 봐요.',
              },
            ],
          },
        ],
        how: ['회원 상세의 [이력 보기]에서 그 계정에 있었던 일을 시각 순으로 봐요.'],
        careful: ['[번호 보기]를 누르면 누가 언제 봤는지 기록에 남아요. 꼭 필요할 때만 눌러요.'],
      },
      {
        id: 'reservations',
        title: '매물·예약',
        href: '/admin/reservations',
        when: '예약번호나 샵 이름, 메뉴로 예약이나 매물을 찾을 때 써요.',
        screens: [
          {
            shot: 'reservations',
            height: 420,
            steps: [
              { at: '매물', text: '[예약], [매물], [시간대 매물] 중에 골라요.' },
              {
                at: '매물·예약 검색',
                text: '예약번호나 샵 이름, 메뉴로 찾아요. 띄어 적으면 모두 맞는 것만 나와요. 예를 들어 샵 이름과 커트를 같이 적으면 그 샵의 커트만 보여요.',
              },
              {
                at: '확인 필요',
                text: '상태로 좁혀요. [확인 필요]는 환불 금액을 확인해야 하는 예약이에요.',
              },
              {
                at: FIRST_ROW,
                text: '줄을 두 번 누르면 상세가 열려요. 목록이 길면 표 아래 번호로 쪽을 넘겨요.',
              },
            ],
          },
        ],
        how: ['매물 목록에서도 [강제 마감]을 할 수 있어요.'],
      },
      {
        id: 'reservation-detail',
        title: '예약 상세',
        when: '원장님이 직접 할 수 없는 예약 처리를 대신할 때 써요. 매물·예약에서 예약을 두 번 누르면 열려요.',
        screens: [
          {
            shot: 'reservation-visit',
            height: 860,
            steps: [
              {
                at: '예약 무효',
                text: '[예약 무효]: 원장님이 손님에게 전액 환불을 요청했을 때만 써요. 손님은 남은 결제액 전부와 쓴 쿠폰을 돌려받고, 원장님 정산은 0원이에요.',
              },
              {
                at: '방문 완료',
                text: `[방문 완료]·[노쇼]: 원장님 대신 처리해요. 서비스 시작부터 ${AUTO_VISIT_AFTER_HOURS}시간이 지나면 저절로 방문 완료가 돼요. 노쇼는 위약금 ${NO_SHOW_PENALTY_RATE}%예요.`,
              },
              {
                at: '이의제기 등록',
                text: '[이의제기 등록]: 카카오톡 채널로 받은 이의제기를 남겨요.',
              },
              { at: '정산 보류', text: '[정산 보류]: 이 거래만 목요일 정산에서 빼요.' },
            ],
          },
          {
            shot: 'reservation-owner-fault',
            height: 520,
            above: 360,
            steps: [
              {
                at: '원장님 사정으로 취소',
                text: `[원장님 사정으로 취소]: 서비스 시작 전에 원장님이 못 하게 됐을 때 써요. 손님은 결제액 전부와 ${won(OWNER_FAULT_COUPON_AMOUNT)} 쿠폰을 받고, 원장님 정산에서 ${won(OWNER_FAULT_PENALTY_AMOUNT)}을 빼요.`,
              },
            ],
          },
        ],
        how: ['[방문으로 바꾸기]: 원장님이 노쇼를 잘못 눌렀을 때 바로잡아요.'],
        careful: [
          '원장님 사정으로 서비스를 못 했으면 무효가 아니라 [원장님 사정으로 취소]예요.',
          '취소와 무효는 되돌릴 수 없어요. 정산에 묶인 예약은 무효로 할 수 없어요.',
          '합의 후 취소는 운영자가 대신할 수 없어요. 원장님이 요청하고 손님이 동의해야 해요.',
        ],
      },
    ],
  },
  {
    title: '이의제기와 문의',
    sections: [
      {
        id: 'disputes',
        title: '이의제기',
        href: '/admin/disputes',
        when: '손님이 노쇼나 서비스에 이의를 냈을 때 써요. 결론이 날 때까지 그 거래는 정산하지 않아요.',
        screens: [
          {
            shot: 'disputes',
            height: 300,
            steps: [
              {
                at: FIRST_ROW,
                text: '줄을 두 번 눌러 내용을 보고, 원장님과 손님에게 확인해요. 이의제기가 많으면 표 아래 번호로 쪽을 넘겨요.',
              },
            ],
          },
          {
            shot: 'dispute-detail',
            height: 760,
            above: 620,
            steps: [
              {
                at: '결론 기록',
                text: '결론을 고르고 메모를 적은 뒤 [결론 기록]을 눌러요. 정산 보류가 풀려요.',
              },
            ],
          },
        ],
        how: ['카카오톡 채널로 받은 것은 예약 상세의 [이의제기 등록]으로 먼저 남겨요.'],
        careful: [
          '기록한 결론은 되돌릴 수 없어요.',
          `접수 기한은 영업일 기준 ${DISPUTE_DEADLINE_BUSINESS_HOURS}시간이에요. 지난 뒤에 받은 것은 등록할 수 없으니 카카오톡 채널에서 답해요.`,
          '전액 환불로 정했으면 결론을 고르지 말고 예약 상세에서 [예약 무효]를 해요. 결론은 저절로 남아요.',
        ],
      },
      {
        id: 'option-refunds',
        title: '옵션 환불 신청',
        href: '/admin/disputes/option-refunds',
        when: `손님이 받지 않은 옵션의 환불을 신청했는데 원장님이 ${OPTION_REFUND_ANSWER_HOURS}시간 안에 답하지 않았거나 노쇼로 처리돼 넘어왔을 때 써요.`,
        screens: [
          {
            shot: 'option-refunds',
            height: 300,
            steps: [
              {
                at: FIRST_ROW,
                text: '줄을 두 번 누르면 예약 상세가 열려요. 원장님에게 그 옵션을 했는지 확인해요. 신청이 많으면 표 아래 번호로 쪽을 넘겨요.',
              },
            ],
          },
          {
            shot: 'option-refund-answer',
            height: 420,
            above: 260,
            steps: [{ at: '답하기', text: '[답하기]에서 옵션마다 [돌려주기]나 [거절]을 골라요.' }],
          },
        ],
        careful: [
          '거절 사유는 손님과 원장님에게 보여요. 답은 되돌릴 수 없어요.',
          '노쇼로 처리된 예약은 옵션을 돌려줄 수 없어요. 손님이 왔다면 먼저 [방문으로 바꾸기]를 눌러요.',
        ],
      },
      {
        id: 'reports',
        title: '신고',
        href: '/admin/reports',
        when: '고객이 매물이나 샵을 신고했을 때 써요.',
        screens: [
          {
            shot: 'reports',
            height: 360,
            steps: [
              {
                at: FIRST_ROW,
                text: '대상을 눌러 신고 내용이 맞는지 확인해요. 문제가 있으면 샵 상세나 매물 상세에서 [강제 마감]이나 [게시 멈추기]를 먼저 해요.',
              },
              { at: '조치함', text: '그다음 [조치함]을 눌러요.' },
              { at: '문제 없음', text: '문제가 없으면 [문제 없음]을 눌러요.' },
              { at: '신고 검색', text: '샵 이름이나 메뉴로 지난 신고를 찾아요.' },
            ],
          },
        ],
        careful: ['[조치함]은 기록만 남겨요. 매물이 저절로 내려가지 않아요.'],
      },
      {
        id: 'inquiries',
        title: '문의',
        href: '/admin/inquiries',
        when: '고객이나 원장님이 앱에서 문의를 보냈을 때 써요.',
        screens: [
          {
            shot: 'inquiries',
            height: 300,
            steps: [
              {
                at: FIRST_ROW,
                text: '오래 기다린 것부터 보여요. 줄을 눌러 내용과 사진, 관련 예약을 봐요.',
              },
              {
                at: '문의 검색',
                text: '보낸 사람, 샵 이름, 문의 내용이나 예약번호로 찾아요. 답변한 문의까지 찾으려면 [모두]를 골라요.',
              },
            ],
          },
          {
            shot: 'inquiry-answer',
            height: 760,
            above: 620,
            steps: [
              {
                at: '답변 보내기',
                text: '답변을 쓰고 [답변 보내기]를 누르면 문의한 계정에 알림이 가요.',
              },
            ],
          },
        ],
        careful: ['답변은 한 번만 할 수 있고 고칠 수 없어요. 보내기 전에 다시 읽어 봐요.'],
      },
    ],
  },
  {
    title: '돈',
    sections: [
      {
        id: 'payment-issues',
        title: '결제·환불 확인',
        href: '/admin/payment-issues',
        when: '저절로 정리되지 않은 결제나 환불이 있을 때 써요. 손님 돈이 걸려 있어서 가장 먼저 봐요.',
        screens: [
          {
            shot: 'payment-issues',
            height: 640,
            steps: [
              {
                at: '다시 시도',
                text: '[다시 시도]를 누르면 결제 정리를 한 번 더 해요. 금액은 바뀌지 않아요.',
              },
              {
                at: '확인함',
                text: '금액 확인이 필요한 환불은 포트원 콘솔에서 본 뒤 [확인함]을 눌러요.',
              },
            ],
          },
        ],
        how: [
          '결과를 모르면 포트원 콘솔에서 결제 번호로 찾아봐요.',
          '표마다 오래된 것부터 20건씩 보여요. 더 있으면 그 표 아래 번호로 쪽을 넘겨요.',
        ],
        careful: ['[확인함]은 확인했다고 기록만 해요. 돈을 보내거나 돌려주지 않아요.'],
      },
      {
        id: 'settlements',
        title: '정산',
        href: '/admin/settlements',
        when: '샵마다 이번에 얼마를 주는지 볼 때, 정산을 보류하거나 풀 때 써요.',
        screens: [
          {
            shot: 'settlements',
            height: 420,
            steps: [
              { at: '지급 전', text: '상태로 좁혀요. 새로 만든 정산서는 [지급 전]에 있어요.' },
              { at: '샵 이름으로 찾기', text: '샵 이름으로 찾아요.' },
              {
                at: FIRST_ROW,
                text: '줄을 두 번 누르면 정산서가 열려요. 정산서가 많으면 표 아래 번호로 쪽을 넘겨요.',
              },
            ],
          },
        ],
        how: [
          '매주 목요일(공휴일이면 다음 영업일) 새벽에 샵마다 정산서가 한 장씩 만들어져요. 결제 수수료율이 정해지기 전에는 만들지 않아요.',
          '[샵 전체 정산 보류]는 샵 상세의 [이 샵 정산 보기]에서 해요.',
          '보류 중인 거래와 샵은 위쪽 정산 보류 칸에 늦게 건 것부터 20건씩 보여요. 쪽은 정산서 표와 따로 넘어가요.',
          '확인이 끝나면 [보류 풀기]를 눌러요. 다음 지급일 정산에 들어가요.',
          '첫 화면의 [미수 패널티]는 아직 걷지 못한 원장님 패널티예요. 다음 정산에서 저절로 빼요.',
        ],
        careful: [
          '지급일 0시가 지난 뒤에 풀면 그날이 아니라 그다음 지급일에 들어가요. 수요일까지 풀어 주세요.',
          '이미 묶인 정산서는 보류되지 않아요.',
        ],
      },
    ],
  },
  {
    title: '알림과 안내',
    sections: [
      {
        id: 'notifications',
        title: '알림 확인',
        href: '/admin/notifications',
        when: '"알림을 못 받았어요"라는 문의가 왔을 때 써요.',
        screens: [
          {
            shot: 'notifications',
            height: 340,
            steps: [
              {
                at: '다시 보내기',
                text: '받는 사람이 푸시 알림을 켰으면 [다시 보내기]를 눌러요. 때가 지난 예약 리마인드는 다시 보내지지 않아요.',
              },
            ],
          },
        ],
        how: [
          `최근 ${NOTIFICATION_INBOX_DAYS}일 동안 푸시가 가지 않은 알림이 보여요. 모든 알림은 받는 사람의 알림함에 남아 있어요.`,
          '이유가 "보내다 멈춤"이면 이미 받았을 수도 있어요. 받는 사람에게 물어보고 다시 보내요.',
          '이유가 "차례를 기다리다 아직 보내지 못함"이면 저절로 이어서 보내요. 하루가 지나도 남아 있으면 다시 보내요.',
          `이유가 "밤 ${PUSH_QUIET_HOURS.start - 12}시가 지나 광고성 푸시를 보내지 않음"이면 아침 ${PUSH_QUIET_HOURS.end}시 뒤에 다시 보내요. 알림함에는 이미 있어요.`,
        ],
      },
      {
        id: 'notify',
        title: '알림 보내기',
        href: '/admin/notify',
        when: '일부 고객이나 원장님에게만 알릴 일이 있을 때 써요. 모두에게 알릴 일은 공지를 써요.',
        screens: [
          {
            shot: 'notify',
            height: 900,
            steps: [
              { at: '원장님', text: '받는 사람을 골라요.' },
              {
                at: '광고성',
                text: '[정보성]인지 [광고성]인지 골라요. 할인이나 이벤트 안내는 [광고성]이에요.',
              },
              {
                at: '받을 사람 확인',
                text: '지역과 업종을 고르고 [받을 사람 확인]으로 몇 명인지 봐요.',
              },
              { at: '보내기', text: '[보내기]를 누르면 확인 창이 떠요. 내용을 다시 보고 보내요.' },
            ],
          },
        ],
        how: [
          '한 사람에게 보낼 때는 회원 상세나 샵 상세의 [알림 보내기]를 눌러요.',
          '받는 사람 수에 제한은 없어요. 알림함에는 바로 들어가고, 받는 사람이 많으면 푸시는 몇 분에 걸쳐 차례로 가요.',
        ],
        careful: [
          '할인이나 이벤트 안내는 [광고성]으로 보내요. 광고성 정보 수신에 동의한 고객에게만 가요.',
          `광고성은 밤 ${PUSH_QUIET_HOURS.start - 12}시~아침 ${PUSH_QUIET_HOURS.end}시에 보낼 수 없어요. 원장님에게는 광고성을 보내지 않아요.`,
          '보낸 알림은 되돌릴 수 없어요.',
          '"결과를 받지 못했어요"가 보이면 내용을 바꾸지 말고 그대로 다시 보내 주세요. 이미 간 알림이면 두 번 가지 않아요.',
        ],
      },
      {
        id: 'notices',
        title: '공지',
        href: '/admin/notices',
        when: '고객이나 원장님 모두에게 알릴 일이 있을 때 써요.',
        screens: [
          {
            shot: 'notices',
            height: 340,
            steps: [
              {
                at: '새 공지',
                text: `[새 공지]에서 제목, 본문, 대상, 띠 기간(최대 ${NOTICE_BANNER_DAYS_MAX}일)을 정해요.`,
              },
              { at: '띠 내리기', text: '일찍 내리려면 [띠 내리기]를 눌러요.' },
            ],
          },
        ],
        how: ['알림함에 들어가고, 화면 위 띠로도 보여요. 푸시 알림은 가지 않아요.'],
        careful: [
          '올린 뒤에는 고칠 수 없어요. 틀렸으면 띠를 내리고 새로 써요.',
          '띠가 겹치면 가장 최근 공지 하나만 보여요.',
        ],
      },
      {
        id: 'ads',
        title: '광고',
        href: '/admin/ads',
        when: '고객이나 원장님 화면의 광고 자리에 그림을 걸 때 써요.',
        screens: [
          {
            shot: 'ads',
            height: 420,
            steps: [
              {
                at: '새 광고',
                text: '[새 광고]에서 자리, 그림, 링크, 기간, 순서를 정해요. 그림 규격은 자리 이름 옆에 적혀 있고, 링크는 [링크 확인]으로 열어 볼 수 있어요.',
              },
              { at: '끄기', text: '그만 보이려면 [끄기]를 눌러요. 광고는 지우지 않아요.' },
            ],
          },
        ],
        how: ['[켜기]를 눌러 켜 두었고 기간 안인 광고만 보여요.'],
        careful: ['그림 비율이 자리와 다르면 경고가 떠요. 저장은 되지만 그림이 잘릴 수 있어요.'],
      },
    ],
  },
  {
    title: '시스템',
    sections: [
      {
        id: 'jobs',
        title: '예약 작업',
        href: '/admin/jobs',
        when: '화면 맨 위에 "예약 작업 확인이 필요해요"가 떴을 때 봐요. 결제 정리나 정산처럼 정해진 시각에 저절로 도는 일이에요.',
        screens: [
          {
            shot: 'jobs',
            height: 700,
            steps: [
              {
                at: FIRST_ROW,
                text: `마지막 성공이 늦었거나 ${CRON_FAILURE_ALERT_COUNT}번 이어서 실패한 작업을 찾아요.`,
              },
              { at: '최근 실행 기록', text: '[최근 실행 기록]에서 실패 이유를 봐요.' },
            ],
          },
        ],
        how: [
          '실패 이유를 개발 담당에게 알려 주세요. 이 화면에서 다시 돌릴 수는 없어요.',
          '처리 개수에 빨간 글씨로 "하지 못함"이 있으면 그 일만 못 한 거예요. 나머지 일은 했어요.',
          '"빠진 예약 알림"은 예약 확정·취소 뒤에 보내지 못한 알림을 찾아서 보낸 수예요. 실패한 것은 5분 뒤 저절로 다시 보내요.',
          '"여러 사람에게 보내는 푸시"의 "다음 차례로 넘김"은 시간이 다 돼서 남긴 수예요. 5분 뒤 저절로 이어서 보내요.',
          '지우기 실패는 다음 날 저절로 다시 지워요. 며칠 이어지면 개발 담당에게 알려 주세요.',
        ],
      },
      {
        id: 'maintenance',
        title: '서비스 점검',
        href: '/admin/maintenance',
        when: '결제만 멈추거나 서비스 전체를 잠시 닫아야 할 때 써요.',
        screens: [
          {
            shot: 'maintenance',
            height: 420,
            steps: [
              { at: '점검 예약', text: '미리 정한 점검은 [점검 예약]을 눌러요.' },
              { at: '지금 시작', text: '급하면 [지금 시작]을 눌러요.' },
            ],
          },
        ],
        how: [
          `한 번에 ${MAINTENANCE_MAX_HOURS}시간까지 할 수 있고, 끝 시각이 되면 저절로 열려요.`,
          '일찍 끝나면 [지금 끝내기]를 눌러요.',
        ],
        careful: [
          '모든 사용자에게 영향이 있어요. 통합 담당과 정한 뒤에만 켜요.',
          `[지금 시작]은 결제하던 손님도 막아요. 예약한 점검은 시작 ${HOLD_MINUTES}분 전부터 새 예약을 막아서 결제가 먼저 끝나요.`,
          '점검으로 손님이 취소할 수 없던 시간만큼 위약금 구간과 답 기한이 저절로 늦어져요. 따로 할 일은 없어요.',
        ],
      },
      {
        id: 'logs',
        title: '운영자 기록',
        href: '/admin/logs',
        when: '누가 언제 무엇을 처리했는지, 누가 개인정보를 봤는지 확인할 때 써요.',
        screens: [
          {
            shot: 'logs',
            height: 420,
            steps: [
              { at: '열람 기록', text: '[처리 기록]과 [열람 기록] 중에 골라요.' },
              { at: '보기', text: '운영자나 한 일, 기간으로 좁히고 [보기]를 눌러요.' },
              { at: FIRST_ROW, text: '줄을 두 번 누르면 그 대상의 화면으로 가요.' },
            ],
          },
        ],
        careful: ['기록은 고치거나 지울 수 없고, 이 화면을 연 것도 기록에 남아요.'],
      },
    ],
  },
];
