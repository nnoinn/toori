// 초대 받기 화면(/owner/invite/[토큰])의 문구와, 링크를 연 사람의 상태마다 무엇을 보여 줄지 (S-415, #795).
// 화면은 [token]/page.tsx(서버)·invite-accept.tsx(화면). 서버 함수는 강규민 readShopInvite·acceptShopInvite(#898)

import type { CurrentAccount } from '@/server/auth';
import { INVITE_BLOCK_CODES, type InviteBlockCode } from '@/server/members/errors';

export const INVITE_TEXT = {
  pageTitle: '샵 초대',
  shop: '샵',
  role: '역할',
  expires: '링크 기한',
  enter: '이 샵에 들어가기',
  entering: '들어가는 중…',
  ownerLogin: '원장님 쪽으로 로그인',
  otherLogin: '다른 계정으로 로그인',
  signingOut: '로그아웃하는 중…',
  restore: '계정 되살리기',
  toOwner: '원장님 화면으로',
  toHome: '첫 화면으로',
  newAccount: '처음이라 원장님 쪽 계정을 만들어요. 입점 신청은 하지 않아요',
  personTitle: '내 정보',
  agreementsTitle: '동의',
  agreeAll: '전체 동의',
  termsPreparing: '약관 내용은 준비 중이에요.',
  failed: '샵에 들어가지 못했어요. 잠시 후 다시 시도해 주세요',
} as const;

/**
 * 손님 계정으로 로그인한 채 링크를 열었을 때(손님으로 투리를 쓰던 폰·앱에서 열 때).
 * 디자이너가 '나는 원장님이 아닌데?' 하고 헷갈리지 않게 지금 계정과 받는 쪽을 나눠 알린다(명세 S-415 '초대 받기', 12/22 #928)
 */
export const INVITE_CUSTOMER_MODE_TEXT = {
  title: '지금은 손님 계정으로 들어와 있어요',
  lines: [
    '샵 초대는 원장님 쪽 계정으로 받아요. 디자이너·매니저도 이쪽이에요',
    '아래 버튼을 누르면 로그아웃한 뒤 원장님 쪽으로 다시 로그인하고, 이 화면으로 돌아와요. 손님 계정과 예약은 그대로예요',
  ],
} as const;

/**
 * 쓸 수 없는 링크를 이미 샵에 들어와 있는 계정이 열었을 때. 카카오톡에 남은 초대 링크를 다시 누르는 일이 많은데,
 * 그때마다 새 링크를 받으라고 하면 샵에서 빠진 줄 안다(MEMBER-27)
 */
export const INVITE_JOINED_TEXT = {
  title: '지금 계정은 이미 샵에 들어와 있어요',
  body: '새 링크를 받지 않아도 돼요. 원장님 화면에서 이어서 쓸 수 있어요',
} as const;

/**
 * 쓸 수 없는 링크(지남·씀·취소됨·없음)를 열었을 때 보여 줄 것. 어느 샵의 링크였는지는 서버가 알려 주지 않아서
 * 지금 계정만 보고 정한다.
 * - joined: 원장님 쪽으로 들어와 있고 연결된 샵이 있다 → 원장님 화면으로
 * - closed: 그 밖(손님, 샵이 없는 계정) → 새 링크를 받으라고 안내
 */
export function closedLinkView(
  account: Pick<CurrentAccount, 'mode' | 'shopId'> | null,
): 'joined' | 'closed' {
  return account?.mode === 'owner' && account.shopId !== null ? 'joined' : 'closed';
}

/** 서브관리자 필수 동의 2개(동의 문구 9-1·9-2). 키는 acceptShopInvite의 agreements와 같다 */
export const INVITE_AGREEMENT_ITEMS = [
  { key: 'staff', label: '서브관리자 이용 조건 동의' },
  { key: 'privacy', label: '개인정보 수집·이용 동의(서브관리자)' },
] as const;

/** 들어갈 역할. 매니저만 초대면 '매니저', 디자이너면 '디자이너 김민지', 둘 다면 '디자이너 김민지 · 매니저' */
export function inviteRoleLabel(designerName: string | null, grantManager: boolean): string {
  if (designerName === null) return '매니저';
  return grantManager ? `디자이너 ${designerName} · 매니저` : `디자이너 ${designerName}`;
}

/** 원장님 쪽 계정이 이미 있을 때 [이 샵에 들어가기] 위 한 줄. 이름이 비어 있으면 '지금 계정' */
export function readyLine(name: string): string {
  const trimmed = name.trim();
  return trimmed ? `${trimmed}님 계정으로 들어가요` : '지금 계정으로 들어가요';
}

/**
 * 들어갈 수 없을 때 문구 아래 둘 버튼.
 * - restore: 탈퇴한 지 30일이 안 된 계정 → 되살린 뒤 받는다(#154)
 * - other_login: 다른 샵의 원장님 → 다른 간편 로그인으로 받는다(로그아웃 뒤 원장님 쪽 로그인)
 * - owner_home: 그 밖(다른 샵 서브관리자, 이미 이 샵에 있음) → 원장님 화면
 */
export type BlockedAction = 'restore' | 'other_login' | 'owner_home';

export function blockedAction(code: InviteBlockCode): BlockedAction {
  if (code === 'WITHDRAWN_RESTORABLE') return 'restore';
  if (code === 'OTHER_SHOP_OWNER') return 'other_login';
  return 'owner_home';
}

/**
 * [이 샵에 들어가기]가 실패했을 때 보여 줄 곳.
 * - agreements: 동의 칸 아래
 * - refresh: 화면을 연 뒤 링크나 계정 상태가 바뀜(링크를 쓸 수 없음, 다른 샵에 연결됨 등) → 화면을 새로 읽어 바뀐 상태를 보여 준다
 * - form: 버튼 옆
 */
export type AcceptFailure = { kind: 'agreements' | 'refresh' | 'form'; message: string };

const REFRESH_CODES: ReadonlySet<string> = new Set([
  'INVITE_CLOSED',
  'WRONG_MODE',
  'UNAUTHENTICATED',
  ...INVITE_BLOCK_CODES,
]);

export function acceptFailure(error: { code: string; message: string }): AcceptFailure {
  if (error.code === 'REQUIRED_TERMS_MISSING')
    return { kind: 'agreements', message: error.message };
  if (REFRESH_CODES.has(error.code)) return { kind: 'refresh', message: error.message };
  return { kind: 'form', message: error.message };
}
