// 브라우저가 푸시 구독 주소를 바꿨을 때 되살리는 규칙(#1127, NOTI-35): 기억 읽기, 할 일 정하기, 되살리는 순서.

import { beforeEach, describe, expect, it } from 'vitest';

import { fail, ok, type Result } from '@/lib/result';

import {
  type DeviceSubscription,
  parsePushNote,
  pushAddressAction,
  type PushAddressDevice,
  type PushNote,
  syncPushAddress,
} from './push-address';

const OLD = 'https://push.test.invalid/old';
const NEW = 'https://push.test.invalid/new';
const ME = 'user-1';
const NOTE: PushNote = { userId: ME, endpoint: OLD, accountTypes: ['customer', 'owner'] };
const SUBSCRIPTION: DeviceSubscription = { endpoint: NEW, keys: { p256dh: 'key', auth: 'auth' } };

describe('parsePushNote: 기억 읽기', () => {
  it('저장한 모양 그대로 읽는다. 켜 둔 계정이 없는 것(빈 목록)도 기억이다', () => {
    expect(parsePushNote(JSON.stringify(NOTE))).toEqual(NOTE);
    const empty = { ...NOTE, accountTypes: [] };
    expect(parsePushNote(JSON.stringify(empty))).toEqual(empty);
  });

  it('모르는 계정 종류는 빼고 같은 것은 한 번만', () => {
    const raw = JSON.stringify({ ...NOTE, accountTypes: ['owner', 'admin', 'owner', 3] });
    expect(parsePushNote(raw)).toEqual({ ...NOTE, accountTypes: ['owner'] });
  });

  it('없거나 모양이 틀리면 null', () => {
    const wrong = [
      null,
      '',
      'not json',
      'null',
      '3',
      JSON.stringify({ ...NOTE, userId: '' }),
      JSON.stringify({ ...NOTE, userId: 1 }),
      JSON.stringify({ ...NOTE, endpoint: '' }),
      JSON.stringify({ ...NOTE, endpoint: 1 }),
      JSON.stringify({ ...NOTE, accountTypes: 'customer' }),
    ];
    for (const raw of wrong) expect(parsePushNote(raw), String(raw)).toBeNull();
  });
});

describe('pushAddressAction: 투리를 열었을 때 할 일', () => {
  const at = (endpoint: string | null, permission: NotificationPermission = 'granted') => ({
    permission,
    endpoint,
  });

  it('켜 둔 계정이 있는데 주소가 바뀌었거나 없어졌으면 되살린다', () => {
    expect(pushAddressAction(NOTE, at(NEW))).toBe('renew');
    expect(pushAddressAction(NOTE, at(null))).toBe('renew');
  });

  it('주소가 그대로거나 켜 둔 계정이 없으면 할 일이 없다', () => {
    expect(pushAddressAction(NOTE, at(OLD))).toBe('none');
    expect(pushAddressAction({ ...NOTE, accountTypes: [] }, at(NEW))).toBe('none');
  });

  it('알림이 허용돼 있지 않으면 아무것도 하지 않는다', () => {
    for (const permission of ['default', 'denied', 'unsupported'] as const) {
      expect(pushAddressAction(NOTE, { permission, endpoint: null })).toBe('none');
      expect(pushAddressAction(null, { permission, endpoint: OLD })).toBe('none');
    }
  });

  it('기억이 없으면 구독이 있을 때만 서버에 묻는다', () => {
    expect(pushAddressAction(null, at(OLD))).toBe('ask');
    expect(pushAddressAction(null, at(null))).toBe('none');
  });
});

describe('syncPushAddress: 비교하고 되살리기', () => {
  const state = {
    note: null as PushNote | null,
    endpoint: null as string | null,
    permission: 'granted' as NotificationPermission,
    accounts: ok({ userId: ME, accountTypes: [] }) as Awaited<
      ReturnType<PushAddressDevice['accounts']>
    >,
    subscription: SUBSCRIPTION as DeviceSubscription | null,
    onSubscribe: () => {},
    restored: ok({ sameUser: true, restored: ['customer', 'owner'] }) as Result<{
      sameUser: boolean;
      restored: ('customer' | 'owner')[];
    }>,
    calls: [] as unknown[],
  };
  const device: PushAddressDevice = {
    permission: () => state.permission,
    endpoint: async () => state.endpoint,
    subscribe: async () => {
      state.calls.push('subscribe');
      state.onSubscribe();
      return state.subscription;
    },
    readNote: () => state.note,
    writeNote: (note) => {
      state.note = note;
    },
    clearNote: () => {
      state.note = null;
    },
    accounts: async (endpoint) => {
      state.calls.push(['accounts', endpoint]);
      return state.accounts;
    },
    restore: async (input) => {
      state.calls.push(['restore', input]);
      return state.restored;
    },
    removeOld: async (endpoint) => {
      state.calls.push(['removeOld', endpoint]);
    },
  };

  beforeEach(() => {
    state.note = NOTE;
    state.endpoint = null;
    state.permission = 'granted';
    state.accounts = ok({ userId: ME, accountTypes: [] });
    state.subscription = SUBSCRIPTION;
    state.onSubscribe = () => {};
    state.restored = ok({ sameUser: true, restored: ['customer', 'owner'] });
    state.calls = [];
  });

  it('주소가 없어졌으면 새 주소를 받아 켜 둔 계정을 되살리고, 기억을 바꾼 뒤 예전 주소를 지운다', async () => {
    await syncPushAddress(device);
    expect(state.calls).toEqual([
      ['accounts', OLD],
      'subscribe',
      ['restore', { subscription: SUBSCRIPTION, userId: ME, accountTypes: ['customer', 'owner'] }],
      ['removeOld', OLD],
    ]);
    expect(state.note).toEqual({ ...NOTE, endpoint: NEW });
  });

  it('서버가 되살린 계정만 기억한다(그사이 없어진 계정은 뺀다)', async () => {
    state.restored = ok({ sameUser: true, restored: ['owner'] });
    await syncPushAddress(device);
    expect(state.note).toEqual({ userId: ME, endpoint: NEW, accountTypes: ['owner'] });
  });

  it('주소가 그대로면 서버를 부르지 않는다', async () => {
    state.endpoint = OLD;
    await syncPushAddress(device);
    expect(state.calls).toEqual([]);
    expect(state.note).toEqual(NOTE);
  });

  it('알림을 막아 두면 기억만 남기고, 다시 허용하면 되살린다', async () => {
    state.permission = 'denied';
    await syncPushAddress(device);
    expect(state.calls).toEqual([]);
    expect(state.note).toEqual(NOTE);
    state.permission = 'granted';
    await syncPushAddress(device);
    expect(state.note).toEqual({ ...NOTE, endpoint: NEW });
  });

  it('기억이 없는 기기는 켜 둔 계정을 한 번 물어 기억한다. 켜 둔 것이 없어도 남겨서 다시 묻지 않는다', async () => {
    state.note = null;
    state.endpoint = OLD;
    await syncPushAddress(device);
    expect(state.note).toEqual({ userId: ME, endpoint: OLD, accountTypes: [] });
    await syncPushAddress(device);
    expect(state.calls).toEqual([['accounts', OLD]]);
  });

  it('로그인하지 않았거나 서버가 답하지 않으면 새 구독을 받지 않고 기억을 남긴다', async () => {
    for (const code of ['UNAUTHENTICATED', 'LOGIN_UNCHECKED']) {
      state.accounts = fail(code, '');
      state.calls = [];
      await syncPushAddress(device);
      expect(state.calls).toEqual([['accounts', OLD]]);
      expect(state.note).toEqual(NOTE);
    }
  });

  it('다른 사람이 로그인했으면 되살리지 않고 기억을 버린다(공용 기기)', async () => {
    state.accounts = ok({ userId: 'user-2', accountTypes: ['customer'] });
    await syncPushAddress(device);
    expect(state.calls).toEqual([['accounts', OLD]]);
    expect(state.note).toBeNull();
  });

  it('새 구독을 받는 동안 알림을 끄거나 로그아웃했으면 되살리지 않는다', async () => {
    const changed = { ...NOTE, accountTypes: [] };
    state.onSubscribe = () => {
      state.note = changed;
    };
    await syncPushAddress(device);
    expect(state.calls).toEqual([['accounts', OLD], 'subscribe']);
    expect(state.note).toEqual(changed);
  });

  it('구독을 받지 못했거나 저장하지 못했으면 기억과 예전 주소를 그대로 두고 다음에 다시 한다', async () => {
    state.subscription = null;
    await syncPushAddress(device);
    expect(state.note).toEqual(NOTE);
    state.subscription = SUBSCRIPTION;
    for (const failed of [fail('UNAUTHENTICATED', ''), ok({ sameUser: false, restored: [] })]) {
      state.restored = failed;
      state.calls = [];
      await syncPushAddress(device);
      expect(state.note).toEqual(NOTE);
      expect(state.calls).not.toContainEqual(['removeOld', OLD]);
    }
  });

  it('받은 구독이 예전 주소 그대로면 방금 저장한 구독을 지우지 않는다', async () => {
    state.subscription = { ...SUBSCRIPTION, endpoint: OLD };
    await syncPushAddress(device);
    expect(state.calls).not.toContainEqual(['removeOld', OLD]);
    expect(state.note).toEqual(NOTE);
  });
});
