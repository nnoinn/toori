// Storage 저장 경로 (#47 6장). 서버가 만든 경로만 그 샵(또는 본인) 폴더의 것으로 받는지 확인한다.

import { describe, expect, it } from 'vitest';

import {
  assertBusinessDocPath,
  assertDesignerPhotoPath,
  assertShopImagePath,
  businessDocContentType,
  deletedDocOriginalPath,
  isAdImagePath,
  isInquiryPhotoPath,
  newAdImagePath,
  newBusinessDocPath,
  newDesignerPhotoPath,
  newInquiryPhotoPath,
  newShopImagePath,
  SHOP_IMAGE_PATH_PATTERN,
  siblingBusinessDocPath,
} from './paths';

const SHOP = '2b3c4d5e-6f70-4812-9a3b-4c5d6e7f8091';
const OTHER_SHOP = '9f8e7d6c-5b4a-4321-8fed-cba987654321';
const USER = '3b1557e8-0000-4000-8000-000000000001';
const FILE = '0a1b2c3d-4e5f-4a6b-8c7d-8e9f0a1b2c3d';

describe('경로 만들기', () => {
  it('샵 사진은 {shopId}/{uuid}.{확장자}', () => {
    expect(newShopImagePath(SHOP, 'image/jpeg')).toMatch(
      new RegExp(`^${SHOP}/[0-9a-f-]{36}\\.jpg$`),
    );
    expect(newShopImagePath(SHOP, 'image/webp')).toMatch(/\.webp$/);
  });

  it('등록증은 가입 중이면 users/{userId}/, 샵이 있으면 shops/{shopId}/', () => {
    expect(newBusinessDocPath({ userId: USER }, 'image/png')).toMatch(
      new RegExp(`^users/${USER}/[0-9a-f-]{36}\\.png$`),
    );
    expect(newBusinessDocPath({ shopId: SHOP }, 'image/jpeg')).toMatch(
      new RegExp(`^shops/${SHOP}/[0-9a-f-]{36}\\.jpg$`),
    );
  });

  it('등록증 경로의 확장자로 파일 형식을 안다(AI 입점 심사가 내려받을 때)', () => {
    expect(businessDocContentType(`users/${USER}/${FILE}.jpg`)).toBe('image/jpeg');
    expect(businessDocContentType(`shops/${SHOP}/${FILE}.png`)).toBe('image/png');
    expect(businessDocContentType(`shops/${SHOP}/${FILE}.webp`)).toBe('image/webp');
    expect(businessDocContentType(`shops/${SHOP}/${FILE}.PDF`)).toBe('application/pdf');
    expect(businessDocContentType(`shops/${SHOP}/${FILE}.gif`)).toBeNull();
    expect(businessDocContentType('jpg')).toBeNull();
  });

  it('등록증은 PDF면 .pdf', () => {
    expect(newBusinessDocPath({ userId: USER }, 'application/pdf')).toMatch(
      new RegExp(`^users/${USER}/[0-9a-f-]{36}\\.pdf$`),
    );
  });

  it('등록증을 바꿀 때의 새 경로는 같은 폴더의 다른 이름이고, 확장자는 새 형식이다', async () => {
    const userDoc = `users/${USER}/${FILE}.pdf`;
    const next = siblingBusinessDocPath(userDoc, 'image/jpeg');
    expect(next).toMatch(new RegExp(`^users/${USER}/[0-9a-f-]{36}\\.jpg$`));
    expect(next).not.toContain(FILE);
    expect(await assertBusinessDocPath({ userId: USER }, next)).toMatchObject({ ok: true });
    const shopDoc = siblingBusinessDocPath(`shops/${SHOP}/${FILE}.jpg`, 'image/jpeg');
    expect(await assertBusinessDocPath({ shopId: SHOP }, shopDoc)).toMatchObject({ ok: true });
  });

  it('지운 등록증 표시는 본인 폴더의 경로로 받지 않는다. 지우기 전 경로를 알 수 있다', async () => {
    const path = `shops/${SHOP}/${FILE}.jpg`;
    expect(deletedDocOriginalPath(`deleted/${path}`)).toBe(path);
    expect(deletedDocOriginalPath(path)).toBeNull();
    expect((await assertBusinessDocPath({ shopId: SHOP }, `deleted/${path}`)).ok).toBe(false);
  });

  it('매번 다른 이름이라 덮어쓰지 않는다', () => {
    expect(newShopImagePath(SHOP, 'image/jpeg')).not.toBe(newShopImagePath(SHOP, 'image/jpeg'));
  });
});

describe('assertShopImagePath', () => {
  it('서버가 만든 그 샵 경로만 받는다', async () => {
    expect((await assertShopImagePath(SHOP, newShopImagePath(SHOP, 'image/png'))).ok).toBe(true);
  });

  it.each([
    ['다른 샵 폴더', `${OTHER_SHOP}/${FILE}.jpg`],
    ['폴더 없이 파일만', `${FILE}.jpg`],
    ['한 단계 더 들어감', `${SHOP}/x/${FILE}.jpg`],
    ['상위 폴더로 나감', `${SHOP}/../${OTHER_SHOP}/${FILE}.jpg`],
    ['허용하지 않는 확장자', `${SHOP}/${FILE}.html`],
    ['PDF(샵 사진은 사진만)', `${SHOP}/${FILE}.pdf`],
    ['서버가 만든 이름이 아님', `${SHOP}/photo.jpg`],
    ['등록증 경로', `shops/${SHOP}/${FILE}.jpg`],
  ])('%s → INVALID_PATH', async (_, path) => {
    const result = await assertShopImagePath(SHOP, path);
    expect(result.ok === false && result.error.code).toBe('INVALID_PATH');
  });
});

describe('assertDesignerPhotoPath (S-415, DESIGNER-08)', () => {
  const DESIGNER = '5c6d7e8f-9012-4a3b-8c4d-5e6f708192a3';
  const OTHER_DESIGNER = '6d7e8f90-1234-4b5c-9d6e-7f8091a2b3c4';
  const mine = { shopId: SHOP, designerId: DESIGNER };

  it('서버가 만든 자기 디자이너 폴더 경로만 받고, 원장님·매니저의 샵 사진 확인에는 걸린다', async () => {
    const path = newDesignerPhotoPath(mine, 'image/png');
    expect(path).toMatch(new RegExp(`^${SHOP}/designers/${DESIGNER}/[0-9a-f-]{36}\\.png$`));
    expect(await assertDesignerPhotoPath(mine, path)).toEqual({ ok: true, data: null });
    expect((await assertShopImagePath(SHOP, path)).ok).toBe(false);
  });

  it.each([
    ['샵 대표·스타일 사진(원장님이 올린 디자이너 사진 포함)', `${SHOP}/${FILE}.jpg`],
    ['같은 샵 다른 디자이너', `${SHOP}/designers/${OTHER_DESIGNER}/${FILE}.jpg`],
    ['다른 샵', `${OTHER_SHOP}/designers/${DESIGNER}/${FILE}.jpg`],
    ['상위 폴더로 나감', `${SHOP}/designers/${DESIGNER}/../../${FILE}.jpg`],
    ['한 단계 더 들어감', `${SHOP}/designers/${DESIGNER}/x/${FILE}.jpg`],
    ['허용하지 않는 확장자', `${SHOP}/designers/${DESIGNER}/${FILE}.html`],
    ['서버가 만든 이름이 아님', `${SHOP}/designers/${DESIGNER}/photo.jpg`],
  ])('%s → INVALID_PATH', async (_, path) => {
    const result = await assertDesignerPhotoPath(mine, path);
    expect(result.ok === false && result.error.code).toBe('INVALID_PATH');
  });
});

describe('SHOP_IMAGE_PATH_PATTERN (AUTH-37)', () => {
  const shopId = crypto.randomUUID();
  const designerId = crypto.randomUUID();
  const isServerMade = (path: string) => new RegExp(SHOP_IMAGE_PATH_PATTERN).test(path);

  it('서버가 만드는 샵 사진과 디자이너 사진 경로는 모두 맞는다', () => {
    for (const type of ['image/jpeg', 'image/png', 'image/webp'] as const) {
      expect(isServerMade(newShopImagePath(shopId, type))).toBe(true);
      expect(isServerMade(newDesignerPhotoPath({ shopId, designerId }, type))).toBe(true);
    }
  });

  it('다른 모양의 파일은 맞지 않는다(지울 후보에 들지 않게)', () => {
    const path = newShopImagePath(shopId, 'image/jpeg');
    for (const other of [
      `${shopId}/guide.jpg`,
      `seed/${path}`,
      `${path}.bak`,
      path.replace('.jpg', '.pdf'),
      path.replace('.jpg', '_jpg'),
      path.replace('/', '/old/'),
      path.slice(shopId.length + 1),
      `${shopId}/designers/${path.slice(shopId.length + 1)}`,
    ]) {
      expect(isServerMade(other), other).toBe(false);
    }
  });
});

describe('assertBusinessDocPath', () => {
  it('가입 중이면 본인 폴더, 샵이 있으면 그 샵 폴더만 받는다', async () => {
    const mine = newBusinessDocPath({ userId: USER }, 'image/jpeg');
    const shopDoc = newBusinessDocPath({ shopId: SHOP }, 'image/jpeg');
    expect((await assertBusinessDocPath({ userId: USER }, mine)).ok).toBe(true);
    const pdf = newBusinessDocPath({ userId: USER }, 'application/pdf');
    expect((await assertBusinessDocPath({ userId: USER }, pdf)).ok).toBe(true);
    expect((await assertBusinessDocPath({ userId: USER }, `users/${USER}/${FILE}.html`)).ok).toBe(
      false,
    );
    expect((await assertBusinessDocPath({ shopId: SHOP }, shopDoc)).ok).toBe(true);

    expect((await assertBusinessDocPath({ userId: USER }, shopDoc)).ok).toBe(false);
    expect((await assertBusinessDocPath({ shopId: OTHER_SHOP }, shopDoc)).ok).toBe(false);
    expect((await assertBusinessDocPath({ userId: USER }, `users/${USER}/../x.jpg`)).ok).toBe(
      false,
    );
  });
});

describe('문의 사진 경로(#702)', () => {
  const CUSTOMER = '5e6f7a8b-9c0d-4e1f-9a2b-3c4d5e6f7a8b';
  const OWNER = '6f7a8b9c-0d1e-4f2a-8b3c-4d5e6f7a8b9c';

  it('고객은 customers/{고객 id}/, 원장님은 owners/{원장님 id}/에 무작위 이름으로 만든다', () => {
    expect(newInquiryPhotoPath({ customerId: CUSTOMER }, 'image/png')).toMatch(
      new RegExp(`^customers/${CUSTOMER}/[0-9a-f-]{36}\\.png$`),
    );
    expect(newInquiryPhotoPath({ ownerId: OWNER }, 'image/webp')).toMatch(
      new RegExp(`^owners/${OWNER}/[0-9a-f-]{36}\\.webp$`),
    );
  });

  it('그 계정 폴더의, 서버가 만든 모양인 사진 경로만 받는다', () => {
    const mine = `customers/${CUSTOMER}/${FILE}.jpg`;
    expect(isInquiryPhotoPath({ customerId: CUSTOMER }, mine)).toBe(true);
    expect(isInquiryPhotoPath({ ownerId: OWNER }, `owners/${OWNER}/${FILE}.webp`)).toBe(true);
    for (const path of [
      `customers/${USER}/${FILE}.jpg`,
      `owners/${CUSTOMER}/${FILE}.jpg`,
      `customers/${CUSTOMER}/${FILE}.pdf`,
      `customers/${CUSTOMER}/../${FILE}.jpg`,
      `customers/${CUSTOMER}/a/${FILE}.jpg`,
      `${CUSTOMER}/${FILE}.jpg`,
      42,
      null,
    ]) {
      expect(isInquiryPhotoPath({ customerId: CUSTOMER }, path), String(path)).toBe(false);
    }
  });
});

describe('광고 그림 경로 (A-110 ②)', () => {
  it('ads/무작위 이름 + jpg·png·webp만 서버가 만든 모양으로 본다', () => {
    const path = newAdImagePath('image/png');
    expect(path).toMatch(/^ads\/[0-9a-f-]{36}\.png$/);
    expect(isAdImagePath(path)).toBe(true);
    expect(isAdImagePath(`ads/${FILE}.webp`)).toBe(true);
    expect(isAdImagePath(`ads/${FILE}.pdf`)).toBe(false);
    expect(isAdImagePath(`ads/../${FILE}.png`)).toBe(false);
    expect(isAdImagePath(`seed/${FILE}.png`)).toBe(false);
    expect(isAdImagePath(`${SHOP}/${FILE}.png`)).toBe(false);
    expect(isAdImagePath(null)).toBe(false);
  });
});
