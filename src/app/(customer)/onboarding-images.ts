// 첫 로그인 안내(C-107) 장마다 글 위에 두는 그림(11/30 nnoinn). 그림 파일과 그림 설명(alt)은 이 목록 하나에서만 가져다 쓴다.
// 지금 그림은 임시다. 시드 고객 A로 우리 화면을 찍고(PC 1280×800, 폰 375×812) 그 장의 사용법이 보이는 부분만 잘랐다.
// 디자인 통일(사이클 4)에서 디자인한 그림으로 바꿀 때는 public/onboarding/의 파일만 갈아 끼운다.
// 그림 크기가 바뀌면 ONBOARDING_IMAGE_SIZE만 고친다. 그림 칸 비율이 이 값을 따라가서, 그림이 늦게 떠도 글이 밀리지 않는다.

import type { OnboardingStep } from './onboarding-rules';

/** 그림 파일의 가로×세로 픽셀(PC 16:10, 폰 1:1). 같은 화면의 그림은 모두 이 크기로 만든다(테스트가 확인한다) */
export const ONBOARDING_IMAGE_SIZE = {
  pc: { width: 1056, height: 660 },
  phone: { width: 750, height: 750 },
} as const;

export type OnboardingImage = {
  /** 그림 설명. 화면 읽기 프로그램이 읽는다 */
  alt: string;
  /** PC(md 이상)에서 보이는 그림 */
  pc: string;
  /** 폰에서 보이는 그림 */
  phone: string;
};

export const ONBOARDING_IMAGES: Record<OnboardingStep['key'], OnboardingImage> = {
  what: {
    alt: '홈의 곧 시작하는 매물 목록. 매물마다 할인율과 할인한 가격이 보여요',
    pc: '/onboarding/what-pc.webp',
    phone: '/onboarding/what-phone.webp',
  },
  how: {
    alt: '예약 확인 화면. 오른쪽 위에 결제할 수 있는 남은 시간이 보여요',
    pc: '/onboarding/how-pc.webp',
    phone: '/onboarding/how-phone.webp',
  },
  refund: {
    alt: '예약 확인 화면의 환불 규정과 환불 규정 동의 체크 칸',
    pc: '/onboarding/refund-pc.webp',
    phone: '/onboarding/refund-phone.webp',
  },
  alert: {
    alt: '매물 상세에서 샵 이름 옆에 있는 관심 샵 하트 버튼',
    pc: '/onboarding/alert-pc.webp',
    phone: '/onboarding/alert-phone.webp',
  },
};
