// 화면 위 한 줄 띠의 틀 (공통 UI). 공지 띠(NoticeBanner, A-107)와 점검 배너(MaintenanceBanner, A-117)가 같이 쓴다.
// 높이는 한 줄 h-11(2.75rem)로 고정한다. 고객 화면 틀((customer)/(tabs)/layout.tsx)이 띠(data-notice-banner)가 있는 동안 이 높이를
// --notice-h에 넣어 화면 높이를 직접 정하는 홈이 그만큼 뺀다. 높이를 바꾸면 그 값도 같이 바꾼다

/** 띠 바탕색을 화면 오른쪽 끝까지 이어 그린다(#729). 화면 틀이 가운데 폭(max-w)으로 묶여 있으면 넓은 화면에서 띠가 틀 끝에서
 *  잘려 보여서다. 테두리 그림(border-image)을 오른쪽 바깥으로 그려서 가로 스크롤은 생기지 않고, 글자·버튼 자리는 그대로다 */
const BLEED_RIGHT_STYLE = {
  borderImage: 'conic-gradient(var(--color-secondary) 0 0) fill 0 / 0 / 0 100vw 0 0',
} as const;

export type NoticeBannerBleed = 'right';

export function NoticeStrip({
  label,
  bleed,
  children,
}: {
  /** 화면 읽기 프로그램에 읽히는 띠 이름 */
  label: string;
  /** 'right': 띠 바탕을 화면 오른쪽 끝까지 잇는다(원장님 화면 틀처럼 왼쪽에 메뉴가 있고 가운데 폭으로 묶인 화면). 없으면 자기 칸만 */
  bleed?: NoticeBannerBleed;
  children: React.ReactNode;
}) {
  return (
    <div
      role="region"
      aria-label={label}
      data-notice-banner
      className="flex h-11 shrink-0 items-center gap-2 border-b bg-secondary px-4 text-sm text-secondary-foreground"
      style={bleed === 'right' ? BLEED_RIGHT_STYLE : undefined}
    >
      {children}
    </div>
  );
}
