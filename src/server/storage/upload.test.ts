// 샵 사진·사업자등록증 업로드 서버 함수 (#47 6장). 권한·형식·크기 확인과 어느 경로·버킷에 주소를 만드는지 본다.
// 로그인·DB·Storage는 가짜로 바꿔서 DB 없이 돈다. 실제 Storage 업로드는 PR 설명의 "실제 확인"으로 했다.

import { beforeEach, describe, expect, it, vi } from 'vitest';

import { fail, ok } from '@/lib/result';
import type { CurrentAccount } from '@/server/auth';

import {
  createAdminBusinessDocUploadUrl,
  createBusinessDocUploadUrl,
  createMyDesignerPhotoUploadUrl,
  createShopImageUploadUrl,
  getBusinessDocUrl,
} from './upload';

const SHOP = '2b3c4d5e-6f70-4812-9a3b-4c5d6e7f8091';
const DESIGNER = '5c6d7e8f-9012-4a3b-8c4d-5e6f708192a3';
const NOW = new Date('2026-10-28T06:00:00Z');

const state = vi.hoisted(() => ({
  account: null as Partial<CurrentAccount> | null,
  ownerAuth: null as unknown,
  managerAuth: null as unknown,
  memberAuth: null as unknown,
  adminAuth: null as unknown,
  reviewStatus: 'pending' as string,
  docRows: [] as { businessDocPath: string; waiting?: boolean }[],
  createSignedUploadUrl: vi.fn(),
  createSignedUrl: vi.fn(),
  bucket: vi.fn(),
}));

vi.mock('@/server/auth', () => ({
  AUTH_ERRORS: {
    UNAUTHENTICATED: '로그인이 필요해요',
    WRONG_MODE_OWNER: '원장님 계정으로 로그인해 주세요',
    FORBIDDEN: '접근 권한이 없어요',
  },
  requireAccount: async () =>
    state.account ? ok(state.account) : fail('UNAUTHENTICATED', '로그인이 필요해요'),
  // 샵 사진은 매니저도 올리고, 등록증은 원장님만 올린다(S-415)
  requireShopManager: async () => state.managerAuth,
  requireShopOwner: async () => state.ownerAuth,
  // 디자이너 계정이 자기 사진을 올린다(S-415, #929)
  requireMember: async () => state.memberAuth,
  requireAdmin: async () => state.adminAuth,
}));
vi.mock('@/server/shops/review-store', async (importOriginal) => ({
  SHOP_REVIEW_ERRORS: (await importOriginal<typeof import('@/server/shops/review-store')>())
    .SHOP_REVIEW_ERRORS,
  readShopReviewStatus: async () => ({ status: state.reviewStatus }),
}));
vi.mock('@/db', () => ({
  getDb: () => ({
    select: () => ({ from: () => ({ where: async () => state.docRows }) }),
  }),
}));
vi.mock('@/lib/request-time', () => ({ getRequestNow: async () => NOW }));
vi.mock('@/server/supabase/admin', () => ({
  createSupabaseAdminClient: () => ({
    storage: {
      from: (bucket: string) => {
        state.bucket(bucket);
        return {
          createSignedUploadUrl: state.createSignedUploadUrl,
          createSignedUrl: state.createSignedUrl,
        };
      },
    },
  }),
}));

const FILE = { contentType: 'image/jpeg', size: 1_000_000 };

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  state.ownerAuth = ok({ userId: 'user-1', ownerId: 'owner-1', shopId: SHOP });
  state.managerAuth = state.ownerAuth;
  state.memberAuth = ok({
    userId: 'user-2',
    ownerId: 'owner-2',
    shopId: SHOP,
    role: 'designer',
    designerId: DESIGNER,
  });
  state.adminAuth = ok({ userId: 'admin-1' });
  state.account = { userId: 'user-1', mode: 'owner', ownerId: null, shopId: null, isAdmin: false };
  state.reviewStatus = 'pending';
  state.docRows = [{ businessDocPath: `shops/${SHOP}/doc.jpg` }];
  state.createSignedUploadUrl.mockImplementation(async (path: string) => ({
    data: { path, token: 'token-1', signedUrl: `https://storage.example/${path}?token=token-1` },
    error: null,
  }));
  state.createSignedUrl.mockResolvedValue({
    data: { signedUrl: 'https://storage.example/doc?token=x' },
    error: null,
  });
});

describe('createShopImageUploadUrl', () => {
  it('본인 샵 폴더에 서명된 업로드 주소를 만든다', async () => {
    const result = await createShopImageUploadUrl({ shopId: SHOP, ...FILE });
    expect(state.bucket).toHaveBeenCalledWith('shop-images');
    expect(result.ok && result.data.path).toMatch(new RegExp(`^${SHOP}/[0-9a-f-]{36}\\.jpg$`));
    expect(result.ok && result.data.token).toBe('token-1');
  });

  it('본인 샵이 아니면 권한 실패를 그대로 돌려주고 주소를 만들지 않는다', async () => {
    state.managerAuth = fail('FORBIDDEN', '접근 권한이 없어요');
    expect(await createShopImageUploadUrl({ shopId: SHOP, ...FILE })).toEqual(state.managerAuth);
    expect(state.createSignedUploadUrl).not.toHaveBeenCalled();
  });

  it.each([
    ['허용하지 않는 형식', { contentType: 'image/gif', size: 1000 }, 'INVALID_FILE_TYPE'],
    ['HTML', { contentType: 'text/html', size: 1000 }, 'INVALID_FILE_TYPE'],
    ['PDF(샵 사진은 사진만)', { contentType: 'application/pdf', size: 1000 }, 'INVALID_FILE_TYPE'],
    ['5MB 초과', { contentType: 'image/png', size: 5_000_001 }, 'FILE_TOO_LARGE'],
    ['크기 0', { contentType: 'image/png', size: 0 }, 'FILE_TOO_LARGE'],
  ])('%s → %s', async (_, file, code) => {
    const result = await createShopImageUploadUrl({ shopId: SHOP, ...file });
    expect(result.ok === false && result.error.code).toBe(code);
    expect(state.createSignedUploadUrl).not.toHaveBeenCalled();
  });

  it('5MB 딱 맞으면 된다', async () => {
    const result = await createShopImageUploadUrl({
      shopId: SHOP,
      contentType: 'image/webp',
      size: 5_000_000,
    });
    expect(result.ok).toBe(true);
  });

  it('Storage가 주소를 못 만들면 UPLOAD_UNAVAILABLE', async () => {
    state.createSignedUploadUrl.mockResolvedValue({ data: null, error: new Error('down') });
    const result = await createShopImageUploadUrl({ shopId: SHOP, ...FILE });
    expect(result.ok === false && result.error.code).toBe('UPLOAD_UNAVAILABLE');
  });
});

describe('createMyDesignerPhotoUploadUrl (S-415, DESIGNER-08)', () => {
  it('로그인한 계정에 연결된 디자이너 폴더에만 만든다. 디자이너이면서 매니저여도 자기 디자이너다', async () => {
    const folder = new RegExp(`^${SHOP}/designers/${DESIGNER}/[0-9a-f-]{36}\\.jpg$`);
    for (const role of ['designer', 'manager']) {
      state.memberAuth = ok({ shopId: SHOP, role, designerId: DESIGNER });
      // 화면이 다른 샵·디자이너 id를 섞어 보내도 쓰지 않는다
      const input = { ...FILE, shopId: 'other-shop', designerId: 'other-designer' };
      const result = await createMyDesignerPhotoUploadUrl(input);
      expect(result.ok && result.data.path).toMatch(folder);
    }
    expect(state.bucket.mock.calls).toEqual([['shop-images'], ['shop-images']]);
  });

  it('디자이너에 연결되지 않은 계정(원장님, 매니저만)과 샵 없는 계정은 막고 주소를 만들지 않는다', async () => {
    for (const role of ['owner', 'manager']) {
      state.memberAuth = ok({ shopId: SHOP, role, designerId: null });
      expect(await createMyDesignerPhotoUploadUrl(FILE)).toEqual(
        fail('NOT_DESIGNER', '디자이너로 연결된 계정만 올릴 수 있어요'),
      );
    }
    state.memberAuth = fail('NO_SHOP', '연결된 샵이 없어요');
    expect(await createMyDesignerPhotoUploadUrl(FILE)).toEqual(state.memberAuth);
    expect(state.createSignedUploadUrl).not.toHaveBeenCalled();
  });

  it('JPG·PNG·WEBP 5MB까지만 받는다(샵 사진과 같다)', async () => {
    const cases: [typeof FILE, string][] = [
      [{ contentType: 'application/pdf', size: 1000 }, 'INVALID_FILE_TYPE'],
      [{ contentType: 'image/png', size: 5_000_001 }, 'FILE_TOO_LARGE'],
    ];
    for (const [file, code] of cases) {
      const result = await createMyDesignerPhotoUploadUrl(file);
      expect(result.ok === false && result.error.code).toBe(code);
    }
    expect(state.createSignedUploadUrl).not.toHaveBeenCalled();
    expect((await createMyDesignerPhotoUploadUrl({ ...FILE, size: 5_000_000 })).ok).toBe(true);
  });
});

describe('createBusinessDocUploadUrl', () => {
  it('가입 중(원장님 모드, 원장님 계정 없음)이면 본인 폴더에 만든다', async () => {
    const result = await createBusinessDocUploadUrl(FILE);
    expect(state.bucket).toHaveBeenCalledWith('business-docs');
    expect(result.ok && result.data.path).toMatch(/^users\/user-1\/[0-9a-f-]{36}\.jpg$/);
  });

  it('PDF도 받는다(10/28 결정)', async () => {
    const result = await createBusinessDocUploadUrl({ contentType: 'application/pdf', size: 1000 });
    expect(result.ok && result.data.path).toMatch(/^users\/user-1\/[0-9a-f-]{36}\.pdf$/);
  });

  it('사진·PDF가 아니거나 5MB를 넘으면 주소를 만들지 않는다', async () => {
    const gif = await createBusinessDocUploadUrl({ contentType: 'image/gif', size: 1000 });
    expect(gif).toEqual(fail('INVALID_FILE_TYPE', 'JPG·PNG·WEBP 사진이나 PDF만 올릴 수 있어요'));
    const big = await createBusinessDocUploadUrl({
      contentType: 'application/pdf',
      size: 5_000_001,
    });
    expect(big.ok === false && big.error.code).toBe('FILE_TOO_LARGE');
    expect(state.createSignedUploadUrl).not.toHaveBeenCalled();
  });

  it('샵 없는 원장님 쪽 계정(나왔거나 내보내진 디자이너·매니저)도 입점 신청하게 본인 폴더에 만든다(S-415)', async () => {
    state.account = { userId: 'user-1', mode: 'owner', ownerId: 'owner-1', shopId: null };
    const result = await createBusinessDocUploadUrl(FILE);
    expect(result.ok && result.data.path).toMatch(/^users\/user-1\/[0-9a-f-]{36}\.jpg$/);
  });

  it('가입 중인데 로그인 안 함·고객 모드·이미 샵에 연결된 계정이면 거절한다', async () => {
    const cases: [Partial<CurrentAccount> | null, string][] = [
      [null, 'UNAUTHENTICATED'],
      [{ userId: 'user-1', mode: 'customer', ownerId: null }, 'WRONG_MODE'],
      [{ userId: 'user-1', mode: 'owner', ownerId: 'owner-1', shopId: SHOP }, 'ALREADY_EXISTS'],
    ];
    for (const [account, code] of cases) {
      state.account = account;
      const result = await createBusinessDocUploadUrl(FILE);
      expect(result.ok === false && result.error.code).toBe(code);
    }
    expect(state.createSignedUploadUrl).not.toHaveBeenCalled();
  });

  it('샵이 있으면 승인 전(승인 대기·반려)일 때만 그 샵 폴더에 만든다', async () => {
    for (const status of ['pending', 'rejected']) {
      state.reviewStatus = status;
      const result = await createBusinessDocUploadUrl({ shopId: SHOP, ...FILE });
      expect(result.ok && result.data.path).toMatch(new RegExp(`^shops/${SHOP}/`));
    }
    state.reviewStatus = 'approved';
    const approved = await createBusinessDocUploadUrl({ shopId: SHOP, ...FILE });
    expect(approved.ok === false && approved.error.code).toBe('INVALID_STATUS');
  });

  it('샵이 있는데 본인 샵이 아니면 권한 실패', async () => {
    state.ownerAuth = fail('FORBIDDEN', '접근 권한이 없어요');
    expect(await createBusinessDocUploadUrl({ shopId: SHOP, ...FILE })).toEqual(state.ownerAuth);
  });
});

describe('getBusinessDocUrl', () => {
  it('운영자 모드로 들어온 관리자는 어느 샵이든 5분짜리 주소를 받고, 고객 모드면 관리자여도 막는다(#372)', async () => {
    state.account = { userId: 'admin-1', mode: 'customer', shopId: null, isAdmin: true };
    const wrongMode = await getBusinessDocUrl(SHOP);
    expect(wrongMode.ok === false && wrongMode.error.code).toBe('FORBIDDEN');

    state.account = { userId: 'admin-1', mode: 'admin', shopId: null, isAdmin: true };
    expect(await getBusinessDocUrl(SHOP)).toEqual(
      ok({
        url: 'https://storage.example/doc?token=x',
        expiresAt: new Date(NOW.getTime() + 300_000),
      }),
    );
    expect(state.bucket).toHaveBeenCalledWith('business-docs');
    expect(state.createSignedUrl).toHaveBeenCalledWith(`shops/${SHOP}/doc.jpg`, 300);
  });

  it('원장님은 원장님 모드로 들어온 본인 샵만 받는다', async () => {
    const owner = { userId: 'user-1', shopId: SHOP, shopRole: 'owner', isAdmin: false } as const;
    state.account = { ...owner, mode: 'owner' };
    expect((await getBusinessDocUrl(SHOP)).ok).toBe(true);

    state.account = { ...owner, mode: 'customer' };
    expect(await getBusinessDocUrl(SHOP)).toEqual(fail('FORBIDDEN', '접근 권한이 없어요'));

    state.account = { ...owner, mode: 'owner', shopId: 'other-shop' };
    expect(await getBusinessDocUrl(SHOP)).toEqual(fail('FORBIDDEN', '접근 권한이 없어요'));
  });

  it('같은 샵이어도 매니저·디자이너는 받지 못한다(사업자 정보는 원장님만, S-415 MEMBER-08)', async () => {
    for (const shopRole of ['manager', 'designer'] as const) {
      state.account = { userId: 'user-3', mode: 'owner', shopId: SHOP, shopRole, isAdmin: false };
      expect(await getBusinessDocUrl(SHOP)).toEqual(fail('FORBIDDEN', '접근 권한이 없어요'));
    }
    expect(state.createSignedUrl).not.toHaveBeenCalled();
  });

  it('로그인 안 함 → UNAUTHENTICATED, 없는 샵 → SHOP_NOT_FOUND, 파일이 없으면 DOC_NOT_FOUND', async () => {
    state.account = null;
    expect((await getBusinessDocUrl(SHOP)).ok === false).toBe(true);

    state.account = { userId: 'admin-1', mode: 'admin', shopId: null, isAdmin: true };
    state.docRows = [];
    const missing = await getBusinessDocUrl(SHOP);
    expect(missing.ok === false && missing.error.code).toBe('SHOP_NOT_FOUND');
    const badId = await getBusinessDocUrl('not-a-uuid');
    expect(badId.ok === false && badId.error.code).toBe('SHOP_NOT_FOUND');

    state.docRows = [{ businessDocPath: 'seed/doc.pdf' }];
    state.createSignedUrl.mockResolvedValue({ data: null, error: new Error('Object not found') });
    const noFile = await getBusinessDocUrl(SHOP);
    expect(noFile.ok === false && noFile.error.code).toBe('DOC_NOT_FOUND');
  });

  it('지운 등록증(주민등록번호 뒷자리가 보여서)이면 저장소를 부르지 않고 지웠다고 알려 준다', async () => {
    state.account = { userId: 'admin-1', mode: 'admin', shopId: null, isAdmin: true };
    state.docRows = [{ businessDocPath: `deleted/shops/${SHOP}/doc.jpg` }];
    state.createSignedUrl.mockClear();
    expect(await getBusinessDocUrl(SHOP)).toEqual(
      fail('DOC_DELETED', '사업자등록증 파일을 지웠어요. 새 파일이 필요해요'),
    );
    expect(state.createSignedUrl).not.toHaveBeenCalled();
  });

  it.each([
    ['운영자', { userId: 'admin-1', mode: 'admin', shopId: null, isAdmin: true }],
    [
      '그 샵 원장님',
      { userId: 'owner-1', mode: 'owner', shopId: SHOP, shopRole: 'owner', isAdmin: false },
    ],
  ])("아직 가리지 않은 원본('가리기 대기')은 %s도 열지 못한다(AIREVIEW-12)", async (_, account) => {
    state.account = account as typeof state.account;
    state.docRows = [{ businessDocPath: `shops/${SHOP}/doc.jpg`, waiting: true }];
    state.createSignedUrl.mockClear();
    expect(await getBusinessDocUrl(SHOP)).toEqual(
      fail('DOC_MASKING', '새 등록증을 확인하고 있어요. 확인이 끝나면 열 수 있어요'),
    );
    expect(state.createSignedUrl).not.toHaveBeenCalled();
  });
});

describe('createAdminBusinessDocUploadUrl', () => {
  it('운영자는 그 샵 폴더(원장님과 같은 곳)에 등록증 주소를 만든다', async () => {
    const result = await createAdminBusinessDocUploadUrl({
      shopId: SHOP,
      contentType: 'application/pdf',
      size: 1000,
    });
    expect(state.bucket).toHaveBeenCalledWith('business-docs');
    expect(result.ok && result.data.path).toMatch(
      new RegExp(`^shops/${SHOP}/[0-9a-f-]{36}\\.pdf$`),
    );
  });

  it('운영자가 아니면 권한 실패를 그대로 돌려주고 주소를 만들지 않는다', async () => {
    state.adminAuth = fail('FORBIDDEN', '접근 권한이 없어요');
    expect(await createAdminBusinessDocUploadUrl({ shopId: SHOP, ...FILE })).toEqual(
      state.adminAuth,
    );
    expect(state.createSignedUploadUrl).not.toHaveBeenCalled();
  });

  it('샵 id 모양이 아니거나 허용하지 않는 파일이면 주소를 만들지 않는다', async () => {
    const badId = await createAdminBusinessDocUploadUrl({ shopId: '../x', ...FILE });
    expect(badId.ok === false && badId.error.code).toBe('SHOP_NOT_FOUND');
    const gif = await createAdminBusinessDocUploadUrl({
      shopId: SHOP,
      contentType: 'image/gif',
      size: 1000,
    });
    expect(gif.ok === false && gif.error.code).toBe('INVALID_FILE_TYPE');
    expect(state.createSignedUploadUrl).not.toHaveBeenCalled();
  });
});
