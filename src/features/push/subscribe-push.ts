import type { AccountType } from '@/db/schema/accounts';
import {
  getPushSubscriptionStatus,
  removeDevicePushSubscriptions,
  removePushSubscription,
  restoreDevicePushSubscriptions,
  savePushSubscription,
} from '@/server/notifications/subscriptions';

import { clearRecentRecords } from '../recent/recent-records';
import {
  keepPushRestore,
  parsePushRestore,
  PUSH_RESTORE_KEY,
  type PushRestoreMemory,
  pushRestoreAction,
  withdrawWithPushCleanup,
  withoutAccountType,
} from './push-restore';
import { urlBase64ToUint8Array } from './push-support';

export type SubscribePushResult =
  | { status: 'subscribed' }
  /** 알림 권한을 막았다. 브라우저 설정에서 허용해야 한다 */
  | { status: 'denied' }
  /** 권한 창을 닫았다. 다시 누르면 다시 묻는다 */
  | { status: 'dismissed' }
  | { status: 'failed'; message: string };

const SUBSCRIBE_FAILED = '푸시 알림을 켜지 못했어요. 잠시 후 다시 시도해 주세요';
const UNSUBSCRIBE_FAILED = '푸시 알림을 끄지 못했어요. 잠시 후 다시 시도해 주세요';

/** 이 기기의 브라우저 구독. 서비스 워커를 등록한 적이 없거나 구독이 없으면 null(등록하지 않고 보기만 한다) */
async function deviceSubscription(): Promise<PushSubscription | null> {
  if (!('serviceWorker' in navigator)) return null;
  const registration = await navigator.serviceWorker.getRegistration('/');
  return (await registration?.pushManager.getSubscription()) ?? null;
}

/** 이 기기의 브라우저 구독 주소. 없으면 null */
async function deviceEndpoint(): Promise<string | null> {
  return (await deviceSubscription())?.endpoint ?? null;
}

// 로그아웃 때 지운 구독의 기억(push-restore.ts). 저장소를 못 쓰면(사생활 보호 모드 등) 기억하지 않고, 다시 로그인하면 직접 켠다
function readPushRestore(): PushRestoreMemory | null {
  try {
    return parsePushRestore(localStorage.getItem(PUSH_RESTORE_KEY));
  } catch {
    return null;
  }
}

function writePushRestore(memory: PushRestoreMemory) {
  try {
    localStorage.setItem(PUSH_RESTORE_KEY, JSON.stringify(memory));
  } catch {
    // 기억하지 못해도 로그아웃은 한다
  }
}

function clearPushRestore() {
  try {
    localStorage.removeItem(PUSH_RESTORE_KEY);
  } catch {
    // 지우지 못해도 서버가 다시 로그인한 사람을 확인한다
  }
}

/**
 * 이 기기에서 지금 계정(고객/원장님 모드)의 웹 푸시를 켠다 (J14, X-505-1, #131).
 * 사용자가 버튼을 눌렀을 때만 부른다(처음 들어오자마자 묻지 않는다, 기술 가이드 C-601·C-602).
 * 1) 알림 권한 2) 서비스 워커(/sw.js) 등록 3) 브라우저 구독(이미 있으면 그대로) 4) 서버에 저장(savePushSubscription, 강규민)
 * 이미 있는 브라우저 구독은 다른 계정이 켠 것일 수 있어서 풀지 않고 그대로 저장한다(한 기기 두 계정, 11/1 결정)
 */
export async function subscribePush(): Promise<SubscribePushResult> {
  const permission = await Notification.requestPermission();
  if (permission === 'denied') return { status: 'denied' };
  if (permission !== 'granted') return { status: 'dismissed' };

  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
  if (!publicKey) return { status: 'failed', message: SUBSCRIBE_FAILED };
  try {
    await navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' });
    const registration = await navigator.serviceWorker.ready;
    const subscription =
      (await registration.pushManager.getSubscription()) ??
      (await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey),
      }));
    const { endpoint, keys } = subscription.toJSON();
    if (!endpoint || !keys?.p256dh || !keys.auth) {
      return { status: 'failed', message: SUBSCRIBE_FAILED };
    }
    const result = await savePushSubscription({
      endpoint,
      keys: { p256dh: keys.p256dh, auth: keys.auth },
    });
    return result.ok
      ? { status: 'subscribed' }
      : { status: 'failed', message: result.error.message };
  } catch {
    return { status: 'failed', message: SUBSCRIBE_FAILED };
  }
}

/**
 * 이 기기에서 지금 계정의 알림이 켜져 있는지(#131). 서버의 구독 기록으로 본다.
 * 브라우저 구독은 한 기기에 하나라서, 그것만 보면 다른 계정이 켠 알림을 내가 켠 것으로 보여주게 된다
 */
export async function readPushStatus(): Promise<boolean> {
  const endpoint = await deviceEndpoint();
  if (!endpoint) return false;
  const result = await getPushSubscriptionStatus(endpoint);
  return result.ok && result.data.subscribed;
}

/**
 * 이 기기에서 지금 계정의 알림을 끈다(#131). 서버의 구독 기록만 지우고 브라우저 구독은 풀지 않는다.
 * 풀면 이 기기에서 켜 둔 다른 계정의 알림까지 끊긴다
 */
export async function unsubscribePush(): Promise<{ ok: true } | { ok: false; message: string }> {
  try {
    const endpoint = await deviceEndpoint();
    if (!endpoint) return { ok: true };
    const result = await removePushSubscription(endpoint);
    return result.ok ? { ok: true } : { ok: false, message: result.error.message };
  } catch {
    return { ok: false, message: UNSUBSCRIBE_FAILED };
  }
}

/**
 * 로그아웃 직전에 부른다(#131). 이 기기의 내 구독을 두 계정 모두 지운다. 공용 기기에서 로그아웃한 뒤에도
 * 내 알림이 오지 않게 한다. 지운 계정은 이 기기에 기억해 두고, 같은 사람이 다시 로그인하면 되살린다(restorePushAfterSignIn, 11/23).
 * 실패해도 로그아웃은 막지 않는다
 */
export async function clearDevicePushSubscriptions(): Promise<void> {
  try {
    const endpoint = await deviceEndpoint();
    if (!endpoint) return;
    const result = await removeDevicePushSubscriptions(endpoint);
    if (result.ok && result.data.accountTypes.length > 0) {
      writePushRestore({ ...result.data, endpoint, savedAt: Date.now() });
    }
  } catch {
    // 구독을 지우지 못해도 로그아웃은 한다. 다른 로그인이 이 기기에서 알림을 켜면 서버가 지운다(#131)
  }
}

/**
 * 로그인한 화면이 열리면 부른다(PushRestorer). 로그아웃 때 기억해 둔 구독이 있으면, 이 기기의 알림 허용과 브라우저 구독이
 * 그대로일 때 서버에 되살려 달라고 한다. 서버가 같은 사람인지 확인하고 그때 켜져 있던 계정의 구독만 되살린다.
 * 로그인하지 않은 화면이면 기억을 남겨 두고, 되살렸거나 다른 사람이 로그인했으면 버린다. 실패하면 다음에 다시 한다
 */
export async function restorePushAfterSignIn(): Promise<void> {
  const memory = readPushRestore();
  if (!memory) return;
  try {
    const subscription = await deviceSubscription();
    const action = pushRestoreAction(memory, {
      now: Date.now(),
      permission: 'Notification' in window ? Notification.permission : 'unsupported',
      endpoint: subscription?.endpoint ?? null,
    });
    const { endpoint, keys } = subscription?.toJSON() ?? {};
    if (action === 'clear' || !endpoint || !keys?.p256dh || !keys.auth) {
      clearPushRestore();
      return;
    }
    const result = await restoreDevicePushSubscriptions({
      subscription: { endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth } },
      userId: memory.userId,
      accountTypes: memory.accountTypes,
    });
    if (!keepPushRestore(result)) clearPushRestore();
  } catch {
    // 다음에 로그인한 화면이 열리면 다시 한다
  }
}

/**
 * 회원 탈퇴 화면(고객 내 정보, 원장님 내 계정)이 탈퇴 함수를 이것으로 감싸 부른다(11/24 nnoinn, NOTI-09).
 * 순서는 withdrawWithPushCleanup: 이 기기 구독을 지우고 기억 → 탈퇴 → 탈퇴했으면 그 계정을 기억에서 빼고, 못 했으면 되살린다.
 * 탈퇴하면 로그아웃도 되므로, 로그아웃(useSignOut)처럼 이 기기의 최근 본 매물과 최근 검색어도 지운다(12/26 정찬형)
 */
export async function withdrawWithDevicePush<T extends { ok: boolean }>(
  accountType: AccountType,
  withdraw: () => Promise<T>,
): Promise<T> {
  const result = await withdrawWithPushCleanup(withdraw, {
    clear: clearDevicePushSubscriptions,
    forget: () => forgetPushRestoreAccount(accountType),
    restore: restorePushAfterSignIn,
  });
  if (result.ok) clearRecentRecords();
  return result;
}

/** 탈퇴한 계정을 이 기기의 기억에서 뺀다. 남는 계정이 없으면 기억을 버린다 */
function forgetPushRestoreAccount(accountType: AccountType) {
  const memory = readPushRestore();
  if (!memory) return;
  const rest = withoutAccountType(memory, accountType);
  if (rest) writePushRestore(rest);
  else clearPushRestore();
}
