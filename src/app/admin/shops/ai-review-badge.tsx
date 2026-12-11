// AI 입점 심사 결과 배지(A-115). 입점 심사 목록과 샵 상세에서 쓴다.

import { Badge } from '@/components/ui/badge';
import type { ShopReviewResult } from '@/db/schema/shops';

import { aiResultBadgeVariant, aiResultLabel } from './ai-review-format';

export function AiReviewBadge({ result }: { result: ShopReviewResult | null }) {
  return <Badge variant={aiResultBadgeVariant(result)}>{aiResultLabel(result)}</Badge>;
}
