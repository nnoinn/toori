import { eq } from 'drizzle-orm';

import type { getDb } from '@/db';
import { shops } from '@/db/schema';

type Db = Pick<ReturnType<typeof getDb>, 'select'>;

/** 내 계정의 역할 표시에 쓰는 샵 이름. 부르는 쪽이 세션의 샵 id를 넘긴다 */
export async function selectShopName(db: Db, shopId: string): Promise<string> {
  const [shop] = await db.select({ name: shops.name }).from(shops).where(eq(shops.id, shopId));
  if (!shop) throw new Error('연결된 샵을 찾지 못했어요');
  return shop.name;
}
