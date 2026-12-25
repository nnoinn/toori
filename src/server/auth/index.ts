// 로그인·계정·권한 함수(연결 #2, Issue #47). 서버에서만 쓴다. 예: import { requireShopOwner } from '@/server/auth';
// loadAccount는 아무 userId나 읽을 수 있어서 내보내지 않는다(로그인 콜백과 테스트만 파일에서 직접 쓴다).
// 화면('use client')에서도 부르는 함수는 여기 말고 파일에서 직접 가져온다(이 파일은 server-only 파일을 같이 내보내서 화면에서 가져올 수 없다).
// - 로그인·로그아웃·계정 전환(signInWithProvider, signOut, switchAccountMode): '@/server/auth/session'
// - 고객 가입·선택 동의(createCustomerAccount, takeConsentNotices, setOptionalConsent, getOptionalConsents.
//   예전 함수 takeMarketingConsentNotice, setMarketingConsent, getMarketingConsent): '@/server/auth/customer-account'

export { type AccountMode, toSwitchableMode } from './account-mode';
export {
  type ConsentNotice,
  type MarketingConsent,
  type OptionalConsent,
  type OptionalConsents,
  type OptionalConsentType,
  type OptionalTerms,
} from './account-store';
export { type CurrentAccount, getCheckedAccount, getCurrentAccount } from './current-account';
export { canHandleDesigner, type DesignerScope, ownDesignerCondition } from './designer-scope';
export { type OwnerProfile, readOwnerProfile } from './owner-profile';
export {
  ensureAdminPage,
  ensureCustomerPage,
  ensureManagerPage,
  ensureMemberPage,
  ensureOwnerPage,
} from './pages';
export {
  AUTH_ERRORS,
  type MemberAuth,
  type OwnerAccountAuth,
  type OwnerAuth,
  requireAccount,
  requireAdmin,
  requireCustomer,
  requireManager,
  requireMember,
  requireOwner,
  requireOwnerAccount,
  requireShopManager,
  requireShopMember,
  requireShopOwner,
} from './require';
