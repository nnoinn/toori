// 브라우저가 푸시 구독 주소를 바꾸거나 없앴을 때 켜 둔 알림을 되살리는 규칙(#1127). 브라우저 값은 받아서 판단만 한다(테스트할 수 있게).
// 주소가 바뀌면 서버는 예전 주소로 보내다 끝난 구독으로 보고 지운다(404·410). 그 뒤에는 서버에 켜 뒀던 기록이 없으므로,
// 이 기기(localStorage)가 켜 둔 계정과 주소를 기억해 두고 투리를 열 때 지금 주소와 비교한다.
// 브라우저가 주는 신호(pushsubscriptionchange)는 쓰지 않는다. 크롬은 알림을 막았다가 다시 허용했을 때만 보내고 예전·새 주소가 비어 있으며,
// 아이폰에는 신호가 없다.

import type { AccountType } from '@/db/schema/accounts';
import type { Result } from '@/lib/result';

/** 기억해 두는 곳(localStorage) */
export const PUSH_NOTE_KEY = 'toori:push-device';

/** 이 기기에서 켜 둔 계정과 그때의 구독 주소. 켜 둔 계정이 없으면 빈 목록으로 남긴다(열 때마다 서버에 묻지 않게) */
export type PushNote = { userId: string; endpoint: string; accountTypes: AccountType[] };

const ACCOUNT_TYPE_VALUES: readonly unknown[] = ['customer', 'owner'];

/** 기억해 둔 값(localStorage)을 읽는다. 없거나 모양이 틀리면 null(서버에 다시 묻는다) */
export function parsePushNote(raw: string | null): PushNote | null {
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== 'object' || value === null) return null;
    const { userId, endpoint, accountTypes } = value as Record<string, unknown>;
    if (typeof userId !== 'string' || userId === '') return null;
    if (typeof endpoint !== 'string' || endpoint === '') return null;
    if (!Array.isArray(accountTypes)) return null;
    const known = accountTypes.filter((type): type is AccountType =>
      ACCOUNT_TYPE_VALUES.includes(type),
    );
    return { userId, endpoint, accountTypes: [...new Set(known)] };
  } catch {
    return null;
  }
}

/**
 * 투리를 열었을 때 할 일.
 * none: 할 일 없음(알림이 허용돼 있지 않음, 켜 둔 계정이 없음, 주소가 그대로)
 * ask: 기억이 없다. 켜 둔 계정을 서버에 한 번 물어 기억한다(이 기능 전부터 켜 둔 기기)
 * renew: 켜 둔 계정이 있는데 주소가 바뀌었거나 없어졌다. 새 주소로 되살린다
 */
export function pushAddressAction(
  note: PushNote | null,
  env: { permission: NotificationPermission | 'unsupported'; endpoint: string | null },
): 'none' | 'ask' | 'renew' {
  if (env.permission !== 'granted') return 'none';
  if (!note) return env.endpoint === null ? 'none' : 'ask';
  if (note.accountTypes.length === 0 || note.endpoint === env.endpoint) return 'none';
  return 'renew';
}

export type DeviceSubscription = { endpoint: string; keys: { p256dh: string; auth: string } };

/** 비교하고 되살릴 때 쓰는 브라우저·서버 일. 받아서 쓴다(테스트할 수 있게) */
export type PushAddressDevice = {
  permission: () => NotificationPermission | 'unsupported';
  endpoint: () => Promise<string | null>;
  /** 새 구독을 받는다. 이미 있으면 그대로. 받지 못하면 null */
  subscribe: () => Promise<DeviceSubscription | null>;
  readNote: () => PushNote | null;
  writeNote: (note: PushNote) => void;
  clearNote: () => void;
  /** 그 주소에 켜 둔 내 계정(getDevicePushAccounts). 지금 누가 로그인했는지도 알려 준다 */
  accounts: (endpoint: string) => Promise<Result<{ userId: string; accountTypes: AccountType[] }>>;
  /** 새 주소로 켜 둔 계정을 저장한다(restoreDevicePushSubscriptions) */
  restore: (input: {
    subscription: DeviceSubscription;
    userId: string;
    accountTypes: AccountType[];
  }) => Promise<Result<{ sameUser: boolean; restored: AccountType[] }>>;
  /** 예전 주소에 남은 내 구독을 지운다(removeDevicePushSubscriptions) */
  removeOld: (endpoint: string) => Promise<unknown>;
};

/**
 * 투리를 열 때 구독 주소를 비교하고, 바뀌었으면 켜 둔 계정만 새 주소로 되살린다. 주소가 그대로면 서버를 부르지 않는다.
 * 로그인하지 않았거나 서버가 답하지 않으면 기억을 남기고 다음에 다시 한다. 다른 사람이 로그인했으면 기억을 버린다(공용 기기).
 * 새 구독을 받는 동안 알림을 끄거나 로그아웃했으면(기억이 바뀌었으면) 되살리지 않는다
 */
export async function syncPushAddress(device: PushAddressDevice): Promise<void> {
  const note = device.readNote();
  const endpoint = await device.endpoint();
  const action = pushAddressAction(note, { permission: device.permission(), endpoint });
  if (action === 'none') return;

  const asked = note?.endpoint ?? endpoint;
  if (asked === null) return;
  const mine = await device.accounts(asked);
  if (!mine.ok) return;
  if (!note) {
    device.writeNote({ ...mine.data, endpoint: asked });
    return;
  }
  if (mine.data.userId !== note.userId) {
    device.clearNote();
    return;
  }

  const subscription = await device.subscribe();
  if (!subscription || !isSameNote(device.readNote(), note)) return;
  const { userId, accountTypes } = note;
  const saved = await device.restore({ subscription, userId, accountTypes });
  if (!saved.ok || !saved.data.sameUser) return;
  device.writeNote({
    userId,
    endpoint: subscription.endpoint,
    accountTypes: saved.data.restored,
  });
  // 저장한 주소가 예전 주소와 같으면(다른 탭이 먼저 되살림) 지우지 않는다
  if (subscription.endpoint !== note.endpoint) await device.removeOld(note.endpoint);
}

function isSameNote(now: PushNote | null, before: PushNote): boolean {
  return JSON.stringify(now) === JSON.stringify(before);
}
