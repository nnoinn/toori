// 이 기기 푸시 알림의 켜기·끄기·로그아웃과 구독 주소 되살리기가 서로 맞물리는지(NOTI-09, NOTI-35, #1127).
// 브라우저(권한·서비스 워커·저장소)와 서버 함수는 가짜다. 서버 가짜는 구독 표처럼 주소와 계정 종류로 기억한다.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { fail, ok } from '@/lib/result';

import { PUSH_RESTORE_KEY } from './push-restore';

type Row = { endpoint: string; userId: string; accountType: 'customer' | 'owner' };

const server = vi.hoisted(() => ({
  rows: [] as Row[],
  user: 'user-1' as string | null,
  mode: 'customer' as 'customer' | 'owner',
  calls: [] as string[],
  /** 이 이름의 함수는 실패를 돌려준다 */
  failing: null as string | null,
  /** 이 이름의 함수는 오류를 던진다(연결 끊김) */
  throwing: null as string | null,
  /** 저장할 때 받은 구독 */
  saved: [] as unknown[],
}));

vi.mock('../recent/recent-records', () => ({
  clearRecentRecords: () => void server.calls.push('clearRecent'),
}));
vi.mock('@/server/notifications/subscriptions', () => {
  const signedOut = () => fail('UNAUTHENTICATED', '로그인이 필요해요');
  const mine = (endpoint: string) =>
    server.rows.filter((row) => row.endpoint === endpoint && row.userId === server.user);
  const save = (endpoint: string, accountType: Row['accountType']) => {
    server.rows = server.rows.filter(
      (row) =>
        row.endpoint !== endpoint ||
        (row.userId === server.user && row.accountType !== accountType),
    );
    server.rows.push({ endpoint, userId: server.user!, accountType });
  };
  const answer =
    <A extends unknown[], T>(name: string, run: (...args: A) => T) =>
    async (...args: A) => {
      server.calls.push(name);
      if (server.throwing === name) throw new Error('연결이 끊겼어요');
      if (server.failing === name) return fail('SERVER', '서버가 답하지 않아요');
      return server.user ? ok(run(...args)) : signedOut();
    };
  return {
    getDevicePushAccounts: answer('accounts', (endpoint: string) => ({
      userId: server.user!,
      accountTypes: mine(endpoint).map((row) => row.accountType),
    })),
    getPushSubscriptionStatus: answer('status', (endpoint: string) => ({
      subscribed: mine(endpoint).some((row) => row.accountType === server.mode),
    })),
    savePushSubscription: answer('save', (input: { endpoint: string }) => {
      server.saved.push(input);
      save(input.endpoint, server.mode);
      return null;
    }),
    removePushSubscription: answer('remove', (endpoint: string) => {
      const gone = mine(endpoint).filter((row) => row.accountType === server.mode);
      server.rows = server.rows.filter((row) => !gone.includes(row));
      return null;
    }),
    removeDevicePushSubscriptions: answer('removeDevice', (endpoint: string) => {
      const gone = mine(endpoint);
      server.rows = server.rows.filter((row) => !gone.includes(row));
      return { userId: server.user!, accountTypes: gone.map((row) => row.accountType) };
    }),
    restoreDevicePushSubscriptions: answer(
      'restore',
      (input: {
        subscription: { endpoint: string };
        userId: string;
        accountTypes: Row['accountType'][];
      }) => {
        if (input.userId !== server.user) return { sameUser: false, restored: [] };
        server.saved.push(input.subscription);
        input.accountTypes.forEach((type) => save(input.subscription.endpoint, type));
        return { sameUser: true, restored: input.accountTypes };
      },
    ),
  };
});

const {
  checkDevicePush,
  clearDevicePushSubscriptions,
  readPushStatus,
  subscribePush,
  unsubscribePush,
  withdrawWithDevicePush,
} = await import('./subscribe-push');

const browser = {
  permission: 'granted' as NotificationPermission,
  endpoint: null as string | null,
  issued: 0,
  storage: new Map<string, string>(),
  storageBroken: false,
  registered: [] as unknown[],
  subscribed: [] as unknown[],
  subscribing: Promise.resolve() as Promise<void>,
};

const subscription = () =>
  browser.endpoint && {
    endpoint: browser.endpoint,
    toJSON: () => ({ endpoint: browser.endpoint, keys: { p256dh: 'key', auth: 'auth' } }),
  };

/** 브라우저가 주소를 없앤다. 서버는 예전 주소로 보내다 끝난 구독으로 보고 지운다 */
function loseAddress() {
  const gone = browser.endpoint;
  browser.endpoint = null;
  server.rows = server.rows.filter((row) => row.endpoint !== gone);
}

const onRows = () => server.rows.map((row) => `${row.endpoint} ${row.userId} ${row.accountType}`);

/** 지금 계정의 알림을 켠다 */
async function turnOn(mode: 'customer' | 'owner' = 'customer') {
  server.mode = mode;
  expect(await subscribePush()).toEqual({ status: 'subscribed' });
}

beforeEach(() => {
  server.rows = [];
  server.user = 'user-1';
  server.mode = 'customer';
  browser.permission = 'granted';
  browser.endpoint = null;
  browser.issued = 0;
  browser.storage.clear();
  browser.storageBroken = false;
  browser.registered = [];
  browser.subscribed = [];
  browser.subscribing = Promise.resolve();
  server.failing = null;
  server.throwing = null;
  server.calls = [];
  server.saved = [];
  const registration = {
    pushManager: {
      getSubscription: async () => subscription(),
      subscribe: async (options: unknown) => {
        browser.subscribed.push(options);
        await browser.subscribing;
        browser.endpoint = `address-${++browser.issued}`;
        return subscription();
      },
    },
  };
  const notification = {
    get permission() {
      return browser.permission;
    },
    requestPermission: async () => browser.permission,
  };
  vi.stubEnv('NEXT_PUBLIC_VAPID_PUBLIC_KEY', 'BPublicKey');
  vi.stubGlobal('window', { Notification: notification });
  vi.stubGlobal('Notification', notification);
  vi.stubGlobal('navigator', {
    serviceWorker: {
      getRegistration: async () => registration,
      register: async (...args: unknown[]) => {
        browser.registered.push(args);
        return registration;
      },
      ready: Promise.resolve(registration),
    },
  });
  const storage = () => {
    if (browser.storageBroken) throw new Error('저장소를 쓸 수 없어요');
    return browser.storage;
  };
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => storage().get(key) ?? null,
    setItem: (key: string, value: string) => void storage().set(key, value),
    removeItem: (key: string) => void storage().delete(key),
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('구독 주소가 바뀌었을 때 (NOTI-35)', () => {
  it('투리를 열면 켜 뒀던 고객·원장님 알림이 새 주소로 되살아난다', async () => {
    await turnOn('customer');
    await turnOn('owner');
    loseAddress();
    await checkDevicePush();
    expect(onRows()).toEqual(['address-2 user-1 customer', 'address-2 user-1 owner']);
  });

  it('주소가 그대로면 투리를 열어도 서버를 부르지 않는다', async () => {
    await turnOn();
    server.calls = [];
    await checkDevicePush();
    expect(server.calls).toEqual([]);
  });

  it('직접 끈 계정은 다시 켜지지 않는다', async () => {
    await turnOn('customer');
    await turnOn('owner');
    expect(await unsubscribePush()).toEqual({ ok: true });
    loseAddress();
    await checkDevicePush();
    expect(onRows()).toEqual(['address-2 user-1 customer']);
  });

  it('화면을 열어 둔 사이 주소가 없어진 뒤에 꺼도, 끈 계정은 다시 켜지지 않는다', async () => {
    await turnOn('customer');
    await turnOn('owner');
    loseAddress();
    expect(await unsubscribePush()).toEqual({ ok: true });
    expect(onRows()).toEqual(['address-2 user-1 customer']);
    await checkDevicePush();
    expect(onRows()).toEqual(['address-2 user-1 customer']);
  });

  it('이 기능 전부터 켜 둔 기기도 처음 열 때 기억해서, 그 뒤에 바뀌면 되살아난다', async () => {
    await turnOn('owner');
    browser.storage.clear();
    await checkDevicePush();
    loseAddress();
    await checkDevicePush();
    expect(onRows()).toEqual(['address-2 user-1 owner']);
  });

  it('되살리는 중에 연결이 끊기면 다음에 열 때 다시 한다', async () => {
    await turnOn();
    loseAddress();
    for (const name of ['accounts', 'restore']) {
      server.throwing = name;
      await checkDevicePush();
      expect(onRows()).toEqual([]);
    }
    server.throwing = null;
    await checkDevicePush();
    expect(onRows()).toEqual(['address-2 user-1 customer']);
  });

  it('서버에 예전 주소의 구독이 남아 있으면 되살린 뒤 지운다', async () => {
    await turnOn('customer');
    await turnOn('owner');
    browser.endpoint = null;
    await checkDevicePush();
    expect(onRows()).toEqual(['address-2 user-1 customer', 'address-2 user-1 owner']);
  });

  it('예전 주소의 구독을 지우지 못해도 새 주소의 알림은 켜져 있다', async () => {
    await turnOn();
    browser.endpoint = null;
    server.throwing = 'removeDevice';
    await checkDevicePush();
    server.throwing = null;
    expect(onRows()).toContain('address-2 user-1 customer');
    expect(await readPushStatus()).toBe(true);
  });

  it('켜짐·꺼짐은 되살린 뒤에 읽는다. 여러 곳에서 함께 불러도 한 번만 되살린다', async () => {
    await turnOn();
    loseAddress();
    server.calls = [];
    const [, status] = await Promise.all([checkDevicePush(), readPushStatus()]);
    expect(status).toBe(true);
    expect(server.calls.filter((name) => name === 'restore')).toHaveLength(1);
  });

  it('푸시 서버가 답하지 않으면 5초만 기다리고 상태를 읽는다', async () => {
    await turnOn();
    loseAddress();
    vi.useFakeTimers();
    let answer = () => {};
    browser.subscribing = new Promise((resolve) => {
      answer = resolve;
    });
    let status: boolean | null = null;
    const reading = readPushStatus().then((on) => {
      status = on;
    });
    await vi.advanceTimersByTimeAsync(4999);
    expect(status).toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    await reading;
    expect(status).toBe(false);
    answer();
    await checkDevicePush();
    expect(onRows()).toEqual(['address-2 user-1 customer']);
  });

  it('알림을 막아 둔 동안에는 되살리지 않고, 다시 허용한 뒤 열면 되살린다', async () => {
    await turnOn();
    loseAddress();
    browser.permission = 'denied';
    await checkDevicePush();
    expect(onRows()).toEqual([]);
    browser.permission = 'granted';
    await checkDevicePush();
    expect(onRows()).toEqual(['address-2 user-1 customer']);
  });
});

describe('켜기와 끄기', () => {
  it('서비스 워커를 등록하고 받은 구독을 그대로 저장한다', async () => {
    await turnOn();
    expect(browser.registered).toEqual([['/sw.js', { scope: '/', updateViaCache: 'none' }]]);
    expect(browser.subscribed).toEqual([
      { userVisibleOnly: true, applicationServerKey: expect.any(Uint8Array) },
    ]);
    expect(server.saved).toEqual([
      { endpoint: 'address-1', keys: { p256dh: 'key', auth: 'auth' } },
    ]);
  });

  it('권한을 막았거나 창을 닫았으면 저장하지 않고 알려 준다', async () => {
    browser.permission = 'denied';
    expect(await subscribePush()).toEqual({ status: 'denied' });
    browser.permission = 'default';
    expect(await subscribePush()).toEqual({ status: 'dismissed' });
    expect(server.calls).toEqual([]);
  });

  it('켜지 못하면 까닭을 알려 주고 기억하지 않는다', async () => {
    server.failing = 'save';
    expect(await subscribePush()).toEqual({ status: 'failed', message: '서버가 답하지 않아요' });
    expect(server.calls).not.toContain('accounts');
    vi.stubEnv('NEXT_PUBLIC_VAPID_PUBLIC_KEY', '');
    const failed = { status: 'failed', message: expect.stringContaining('켜지 못했어요') };
    expect(await subscribePush()).toEqual(failed);
    vi.stubEnv('NEXT_PUBLIC_VAPID_PUBLIC_KEY', 'BPublicKey');
    browser.endpoint = null;
    browser.subscribing = Promise.reject(new Error('푸시 서버 오류'));
    expect(await subscribePush()).toEqual(failed);
  });

  it('켠 뒤 기억하지 못했어도 켜진 것이고, 다음에 열 때 다시 물어 두 계정을 모두 기억한다', async () => {
    for (const broken of ['failing', 'throwing'] as const) {
      await turnOn('customer');
      server[broken] = 'accounts';
      await turnOn('owner');
      server[broken] = null;
      await checkDevicePush();
      loseAddress();
      await checkDevicePush();
      expect(server.rows.map((row) => row.accountType)).toEqual(['customer', 'owner']);
      await clearDevicePushSubscriptions();
    }
  });

  it('켜짐은 지금 계정의 구독이 있을 때만이다', async () => {
    expect(await readPushStatus()).toBe(false);
    await turnOn('customer');
    expect(await readPushStatus()).toBe(true);
    server.mode = 'owner';
    expect(await readPushStatus()).toBe(false);
    server.user = null;
    expect(await readPushStatus()).toBe(false);
  });

  it('끄지 못하면 까닭을 알려 주고, 켜 둔 기억을 그대로 둔다', async () => {
    await turnOn();
    server.failing = 'remove';
    expect(await unsubscribePush()).toEqual({ ok: false, message: '서버가 답하지 않아요' });
    server.failing = null;
    server.throwing = 'remove';
    expect(await unsubscribePush()).toEqual({
      ok: false,
      message: expect.stringContaining('끄지 못했어요'),
    });
    server.throwing = null;
    loseAddress();
    await checkDevicePush();
    expect(onRows()).toEqual(['address-2 user-1 customer']);
  });

  it('구독도 없고 알림도 막힌 채로 끄면 기억을 버려서, 다시 허용해도 켜지지 않는다', async () => {
    await turnOn();
    loseAddress();
    browser.permission = 'denied';
    expect(await unsubscribePush()).toEqual({ ok: true });
    browser.permission = 'granted';
    await checkDevicePush();
    expect(onRows()).toEqual([]);
  });

  it('저장소를 쓸 수 없는 브라우저에서도 켜기·끄기·로그아웃은 된다', async () => {
    browser.storageBroken = true;
    await turnOn('customer');
    await turnOn('owner');
    expect(await unsubscribePush()).toEqual({ ok: true });
    expect(onRows()).toEqual(['address-1 user-1 customer']);
    await clearDevicePushSubscriptions();
    expect(onRows()).toEqual([]);
  });
});

describe('로그아웃과 함께 (NOTI-09, NOTI-35)', () => {
  it('로그아웃하면 끊고, 같은 사람이 다시 로그인하면 되살리고, 그 뒤에 주소가 바뀌어도 되살아난다', async () => {
    await turnOn();
    await clearDevicePushSubscriptions();
    server.user = null;
    await checkDevicePush();
    expect(onRows()).toEqual([]);
    server.user = 'user-1';
    server.saved = [];
    await checkDevicePush();
    expect(onRows()).toEqual(['address-1 user-1 customer']);
    expect(server.saved).toEqual([
      { endpoint: 'address-1', keys: { p256dh: 'key', auth: 'auth' } },
    ]);
    loseAddress();
    await checkDevicePush();
    expect(onRows()).toEqual(['address-2 user-1 customer']);
  });

  it('로그아웃한 뒤 다른 사람이 로그인하고 주소가 바뀌어도 앞 사람의 알림은 되살아나지 않는다', async () => {
    await turnOn();
    await clearDevicePushSubscriptions();
    loseAddress();
    server.user = 'user-2';
    await checkDevicePush();
    server.user = 'user-1';
    await checkDevicePush();
    expect(onRows()).toEqual([]);
  });

  it('로그아웃한 뒤 주소가 바뀌었으면 같은 사람이 다시 로그인해도 켜지지 않는다', async () => {
    for (const changed of [null, 'address-new']) {
      await turnOn();
      await clearDevicePushSubscriptions();
      browser.endpoint = changed;
      await checkDevicePush();
      expect(onRows()).toEqual([]);
      expect(browser.storage.has(PUSH_RESTORE_KEY)).toBe(false);
    }
  });

  it('되살린 기억은 버리고, 꺼 둔 채 로그아웃하면 되살릴 것을 남기지 않는다', async () => {
    await turnOn();
    await clearDevicePushSubscriptions();
    expect(browser.storage.has(PUSH_RESTORE_KEY)).toBe(true);
    await checkDevicePush();
    expect(browser.storage.has(PUSH_RESTORE_KEY)).toBe(false);
    await unsubscribePush();
    await clearDevicePushSubscriptions();
    expect(browser.storage.has(PUSH_RESTORE_KEY)).toBe(false);
  });

  it('로그아웃한 화면을 여러 번 열어도 주소를 묻지 않는다', async () => {
    await turnOn();
    await clearDevicePushSubscriptions();
    browser.storage.delete(PUSH_RESTORE_KEY);
    server.user = null;
    server.calls = [];
    await checkDevicePush();
    await checkDevicePush();
    expect(server.calls).toEqual([]);
  });

  it('주소가 바뀐 것을 되살리기 전에 로그아웃하면 예전 주소의 구독을 지우고 기억도 버린다', async () => {
    await turnOn();
    browser.endpoint = null;
    await clearDevicePushSubscriptions();
    expect(onRows()).toEqual([]);
    await checkDevicePush();
    expect(onRows()).toEqual([]);
  });

  it('되살리는 중에 로그아웃하면 끝난 뒤에 지워서 구독이 남지 않는다', async () => {
    await turnOn();
    loseAddress();
    const check = checkDevicePush();
    await clearDevicePushSubscriptions();
    await check;
    expect(onRows()).toEqual([]);
  });

  it('로그아웃하지 않고 로그인이 풀린 다른 사람의 기억은 지우지 않는다', async () => {
    await turnOn();
    server.user = 'user-2';
    await clearDevicePushSubscriptions();
    expect(onRows()).toEqual(['address-1 user-1 customer']);
    loseAddress();
    await clearDevicePushSubscriptions();
    server.user = 'user-1';
    await checkDevicePush();
    expect(onRows()).toEqual(['address-2 user-1 customer']);
  });

  it('탈퇴하면 탈퇴한 계정만 빼고, 같은 사람이 다시 로그인하면 남은 계정을 되살린다', async () => {
    await turnOn('customer');
    await turnOn('owner');
    server.calls = [];
    expect(await withdrawWithDevicePush('customer', async () => ({ ok: true }))).toEqual({
      ok: true,
    });
    expect(server.calls).toContain('clearRecent');
    expect(onRows()).toEqual([]);
    await checkDevicePush();
    expect(onRows()).toEqual(['address-1 user-1 owner']);
    await withdrawWithDevicePush('owner', async () => ({ ok: true }));
    await checkDevicePush();
    expect(onRows()).toEqual([]);
  });

  it('탈퇴하지 못했으면 바로 되살리고, 그 뒤에 주소가 바뀌어도 되살아난다', async () => {
    await turnOn();
    server.calls = [];
    await withdrawWithDevicePush('customer', async () => ({ ok: false }));
    expect(server.calls).not.toContain('clearRecent');
    expect(onRows()).toEqual(['address-1 user-1 customer']);
    loseAddress();
    await checkDevicePush();
    expect(onRows()).toEqual(['address-2 user-1 customer']);
  });
});
