// 카카오톡 안에서 열린 로그인 화면(#1012 손-1, 12/24 nnoinn). 구글이 앱 안의 브라우저에서 로그인을 막을 때가 있어서,
// 폰의 기본 브라우저(크롬·사파리)로 같은 화면을 여는 길을 준다. 안드로이드 폰에서는 됐고(12/26) 아이폰은 아직 모르므로,
// 문구는 "안 되나요?"로 묻는다

/** 카카오톡 안의 브라우저는 브라우저 이름(User-Agent)에 이 글자를 넣는다 */
const KAKAOTALK_MARK = /KAKAOTALK/i;

/**
 * 카카오톡 안이면 폰의 기본 브라우저로 이 화면을 여는 주소, 아니면 null.
 * currentHref에는 화면의 지금 주소(window.location.href)만 넘긴다. 주소에 붙어 온 값으로 만들면 엉뚱한 사이트로 보내는 데 쓰일 수 있다.
 * 널리 쓰지만 카카오 공식 문서에는 없는 방법이라, 화면에는 손으로 여는 안내도 같이 둔다
 */
export function openInBrowserHref(userAgent: string, currentHref: string): string | null {
  if (!KAKAOTALK_MARK.test(userAgent)) return null;
  return `kakaotalk://web/openExternal?url=${encodeURIComponent(currentHref)}`;
}
