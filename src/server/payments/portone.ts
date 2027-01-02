// 포트원 V2 결제 조회·취소 (X-201, X-203, C-406, W11 ②·W12·W14). 서버에서만 부른다. API 시크릿(PORTONE_API_SECRET)은 서버 환경변수에만 있고 로그에 남기지 않는다.
// 브라우저가 보낸 결과(복귀 주소의 code 등)는 믿지 않고, 결제 확인(confirmPayment)과 웹훅(W13)이 늘 이 조회로 상태와 금액을 본다.
// 하루 한 번 우리 주문과 맞춰 보는 작업(reconcile.ts)은 결제 목록을 읽는다.
// 문서: https://developers.portone.io (GET /payments/{paymentId}, GET /payments, POST /payments/{paymentId}/cancel, Authorization: PortOne {API 시크릿})

import 'server-only';

import { z } from 'zod';

const PORTONE_API = 'https://api.portone.io';
const TIMEOUT_MS = 10_000;
/** 바꾼 주소로 받는 내 컴퓨터 이름(브라우저 자동 테스트의 가짜 포트원 서버, #594) */
const LOCAL_HOSTNAMES = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * 포트원 API 주소(#594, #592 2차). 환경변수 PORTONE_API_URL로 바꿀 수 있지만 내 컴퓨터 주소(localhost·127.0.0.1·[::1], http·https)만
 * 받고, 경로·쿼리는 버리고 주소 앞부분만 쓴다. 그 밖의 주소이거나 운영 배포(VERCEL_ENV=production)면 무시하고 진짜 주소를 쓴다.
 * 배포 환경에 값이 잘못 들어가도 결제 확인·취소가 다른 서버로 가거나 모두 실패하지 않게 하려는 것이다. 값은 E2E 검사에서만 넣는다
 */
export function portOneApiBase(): string {
  const value = process.env.PORTONE_API_URL;
  if (!value) return PORTONE_API;
  if (process.env.VERCEL_ENV === 'production') {
    console.warn('[portone] 운영 배포에서는 PORTONE_API_URL을 쓰지 않고 진짜 주소로 보내요');
    return PORTONE_API;
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    console.warn('[portone] PORTONE_API_URL이 주소 모양이 아니라 진짜 주소로 보내요');
    return PORTONE_API;
  }
  const local =
    (url.protocol === 'http:' || url.protocol === 'https:') && LOCAL_HOSTNAMES.has(url.hostname);
  if (!local) {
    console.warn('[portone] PORTONE_API_URL은 내 컴퓨터 주소만 받아서 진짜 주소로 보내요');
    return PORTONE_API;
  }
  return url.origin;
}

const cancellationSchema = z.object({
  status: z.string(),
  id: z.string().optional(),
  totalAmount: z.number().optional(),
  /** 취소를 요청할 때 보낸 사유. 앱은 고객 취소에 '고객 예약 취소'를 보낸다(refund-payment.ts) */
  reason: z.string().optional(),
});

/** 응답 중 결제 확인에 필요한 칸만 읽는다(나머지는 무시). 결제 상태별로 있는 칸이 달라서 대부분 비어 있을 수 있다 */
const paymentSchema = z.object({
  status: z.string(),
  amount: z.object({ total: z.number() }).partial().optional(),
  currency: z.string().optional(),
  paidAt: z.string().optional(),
  method: z.object({ type: z.string() }).partial().optional(),
  failure: z
    .object({ reason: z.string(), pgCode: z.string(), pgMessage: z.string() })
    .partial()
    .optional(),
  cancellations: z.array(cancellationSchema).optional(),
});

const paymentListSchema = z.object({ items: z.array(paymentSchema.extend({ id: z.string() })) });

export type PortOnePayment = {
  /** READY, PENDING, VIRTUAL_ACCOUNT_ISSUED, PAID, FAILED, PARTIAL_CANCELLED, CANCELLED 등 */
  status: string;
  amountTotal: number | null;
  currency: string | null;
  paidAt: Date | null;
  /** 결제 수단 종류(예: PaymentMethodCard). orders.pay_method에 남긴다 */
  method: string | null;
  /** 실패했을 때 결제사가 알려준 이유(로그·주문 기록용, 화면에 그대로 보여주지 않는다) */
  failureReason: string | null;
  /** 실패했을 때 결제사 코드(failure.pgCode). 예: 고객이 결제창을 닫으면 PAY_PROCESS_CANCELED(토스페이먼츠) */
  failureCode: string | null;
  /** 끝난 취소 내역(status SUCCEEDED만). 취소된 결제에만 있다 */
  cancellations: { id: string | null; amount: number | null; reason: string | null }[];
  /** 결제사가 아직 처리 중인 취소(status REQUESTED)가 있는지 */
  cancelInProgress: boolean;
};

export type PortOneLookup =
  | { ok: true; payment: PortOnePayment }
  /** not_found: 포트원에 그 결제가 없다(결제창까지 가지 않았다). unavailable: 키가 없거나 포트원에 묻지 못했다 */
  | { ok: false; reason: 'not_found' | 'unavailable' };

function portOneKeys(): { secret: string; storeId: string } | null {
  const secret = process.env.PORTONE_API_SECRET;
  const storeId = process.env.NEXT_PUBLIC_PORTONE_STORE_ID;
  if (!secret || !storeId) {
    console.error('[portone] PORTONE_API_SECRET·NEXT_PUBLIC_PORTONE_STORE_ID가 없어요(.env.local)');
    return null;
  }
  return { secret, storeId };
}

export async function getPortOnePayment(paymentId: string): Promise<PortOneLookup> {
  const keys = portOneKeys();
  if (!keys) return { ok: false, reason: 'unavailable' };
  const { secret, storeId } = keys;

  const url = `${portOneApiBase()}/payments/${encodeURIComponent(paymentId)}?storeId=${encodeURIComponent(storeId)}`;
  let response: Response;
  try {
    response = await fetch(url, {
      headers: { Authorization: `PortOne ${secret}` },
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: 'no-store',
    });
  } catch (error) {
    console.error('[portone] 결제 조회 요청 실패:', error instanceof Error ? error.name : error);
    return { ok: false, reason: 'unavailable' };
  }

  const body: unknown = await response.json().catch(() => null);
  if (response.status === 404) return { ok: false, reason: 'not_found' };
  const parsed = paymentSchema.safeParse(body);
  if (!response.ok || !parsed.success) {
    const type = (body as { type?: unknown } | null)?.type;
    console.error(
      '[portone] 결제 조회 실패:',
      response.status,
      typeof type === 'string' ? type : '',
    );
    return { ok: false, reason: 'unavailable' };
  }

  return { ok: true, payment: toPayment(parsed.data) };
}

/** 포트원 응답에서 앱이 쓰는 칸만 고른다 */
function toPayment(payment: z.infer<typeof paymentSchema>): PortOnePayment {
  const paidAt = payment.paidAt ? new Date(payment.paidAt) : null;
  return {
    status: payment.status,
    amountTotal: payment.amount?.total ?? null,
    currency: payment.currency ?? null,
    paidAt: paidAt && !Number.isNaN(paidAt.getTime()) ? paidAt : null,
    method: payment.method?.type ?? null,
    failureReason: payment.failure?.reason ?? payment.failure?.pgMessage ?? null,
    failureCode: payment.failure?.pgCode ?? null,
    cancellations: (payment.cancellations ?? [])
      .filter((cancellation) => cancellation.status === 'SUCCEEDED')
      .map((cancellation) => ({
        id: cancellation.id ?? null,
        amount: cancellation.totalAmount ?? null,
        reason: cancellation.reason ?? null,
      })),
    cancelInProgress: (payment.cancellations ?? []).some(
      (cancellation) => cancellation.status === 'REQUESTED',
    ),
  };
}

/** 결제 목록 한 쪽에 받는 결제 수 */
export const PORTONE_LIST_SIZE = 100;

/** 돈이 오간 결제의 상태. 결제하지 않았거나 실패한 결제는 맞춰 볼 돈이 없다 */
const MONEY_MOVED_STATUSES = ['PAID', 'PARTIAL_CANCELLED', 'CANCELLED'];

/** last: 더 볼 쪽이 없다. payments의 paymentId는 우리가 만든 결제 번호다 */
export type PortOneList =
  { ok: true; payments: (PortOnePayment & { paymentId: string })[]; last: boolean } | { ok: false };

/**
 * 돈이 오간 결제 중 상태가 from~until에 바뀐(결제되거나 취소된) 것을 한 쪽 읽는다. page는 0부터이고, 먼저 바뀐 것부터 온다.
 * 읽지 못하면 빈 목록이 아니라 ok: false다. 빈 목록으로 답하면 맞춰 볼 결제가 없는 것과 가를 수 없다
 */
export async function listPortOnePayments(input: {
  from: Date;
  until: Date;
  page: number;
}): Promise<PortOneList> {
  const keys = portOneKeys();
  if (!keys) return { ok: false };
  const { secret, storeId } = keys;

  const requestBody = JSON.stringify({
    page: { number: input.page, size: PORTONE_LIST_SIZE },
    filter: {
      storeId,
      timestampType: 'STATUS_CHANGED_AT',
      from: input.from.toISOString(),
      until: input.until.toISOString(),
      status: MONEY_MOVED_STATUSES,
      sortBy: 'STATUS_CHANGED_AT',
      sortOrder: 'ASC',
    },
  });
  let response: Response;
  try {
    response = await fetch(
      `${portOneApiBase()}/payments?requestBody=${encodeURIComponent(requestBody)}`,
      {
        headers: { Authorization: `PortOne ${secret}` },
        signal: AbortSignal.timeout(TIMEOUT_MS),
        cache: 'no-store',
      },
    );
  } catch (error) {
    console.error('[portone] 결제 목록 요청 실패:', error instanceof Error ? error.name : error);
    return { ok: false };
  }

  const body: unknown = await response.json().catch(() => null);
  const parsed = paymentListSchema.safeParse(body);
  if (!response.ok || !parsed.success) {
    const type = (body as { type?: unknown } | null)?.type;
    console.error(
      '[portone] 결제 목록 조회 실패:',
      response.status,
      typeof type === 'string' ? type : '',
    );
    return { ok: false };
  }
  const { items } = parsed.data;
  return {
    ok: true,
    payments: items.map((item) => ({ ...toPayment(item), paymentId: item.id })),
    last: items.length < PORTONE_LIST_SIZE,
  };
}

/** 끝난 취소를 하나로 합친 것. 금액을 모르는 취소가 있으면 금액은 null, reasons는 취소마다의 사유 */
export type FinishedCancellation = {
  cancellationId: string | null;
  amount: number | null;
  reasons: (string | null)[];
};

/** 끝난 취소를 하나로 합친다. 없으면 null */
export function finishedCancellation(payment: PortOnePayment): FinishedCancellation | null {
  const { cancellations } = payment;
  if (cancellations.length === 0) return null;
  const amounts = cancellations.map((cancellation) => cancellation.amount);
  return {
    cancellationId: cancellations.at(-1)?.id ?? null,
    amount: amounts.some((amount) => amount === null)
      ? null
      : amounts.reduce<number>((sum, amount) => sum + (amount ?? 0), 0),
    reasons: cancellations.map((cancellation) => cancellation.reason),
  };
}

export type PortOneCancel =
  /** 취소가 끝났다. amount는 실제로 돌려준 금액(모르면 null) */
  | { ok: true; cancellationId: string | null; amount: number | null }
  /**
   * pending: 결제사가 취소를 처리 중. rejected: 포트원이나 결제사가 거절했다고 답했다. 결제사 통신 오류면 돈이 돌아갔을 수 있어서, 돌려준 돈이 없다고 단정하려면 취소 내역을 본다.
   * unavailable: 키가 없거나 응답을 받지 못해 취소됐는지 모른다(시간 초과 뒤에 처리될 수 있다)
   */
  | { ok: false; reason: 'pending' | 'rejected' | 'unavailable' };

/**
 * 결제를 취소한다. partial이 없으면 전액, 있으면 그 금액만 돌려준다. 이미 취소된 결제면 포트원의 취소 내역을 읽어 끝난 것으로 돌려줘서, 같은 결제로 여러 번 불러도 된다.
 * 부분 취소의 currentCancellableAmount는 지금 남아 있어야 할 취소 가능 잔액이다. 앞선 요청이 이미 돌려줘서 잔액이 다르면 포트원이 거절하므로 두 번 환불되지 않는다
 */
export async function cancelPortOnePayment(
  paymentId: string,
  reason: string,
  partial?: { amount: number; currentCancellableAmount: number },
): Promise<PortOneCancel> {
  const keys = portOneKeys();
  if (!keys) return { ok: false, reason: 'unavailable' };
  const { secret, storeId } = keys;

  let response: Response;
  try {
    response = await fetch(`${portOneApiBase()}/payments/${encodeURIComponent(paymentId)}/cancel`, {
      method: 'POST',
      headers: { Authorization: `PortOne ${secret}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ storeId, reason, ...partial }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: 'no-store',
    });
  } catch (error) {
    console.error('[portone] 결제 취소 요청 실패:', error instanceof Error ? error.name : error);
    return { ok: false, reason: 'unavailable' };
  }

  const body: unknown = await response.json().catch(() => null);
  const type = (body as { type?: unknown } | null)?.type;
  if (type === 'PAYMENT_ALREADY_CANCELLED') return readFinishedCancel(paymentId);
  if (type === 'CANCELLABLE_AMOUNT_CONSISTENCY_BROKEN') {
    // 잔액이 달라졌다. 앞선 요청이 돌려준 내역을 읽고, 끝난 취소가 없으면 결제사가 아직 처리 중인 것으로 본다
    const finished = await readFinishedCancel(paymentId);
    return finished.ok && finished.cancellationId === null && finished.amount === null
      ? { ok: false, reason: 'pending' }
      : finished;
  }

  const parsed = z.object({ cancellation: cancellationSchema }).safeParse(body);
  if (!response.ok || !parsed.success) {
    console.error(
      '[portone] 결제 취소 실패:',
      response.status,
      typeof type === 'string' ? type : '',
    );
    return { ok: false, reason: typeof type === 'string' ? 'rejected' : 'unavailable' };
  }

  const { cancellation } = parsed.data;
  if (cancellation.status === 'SUCCEEDED') {
    return {
      ok: true,
      cancellationId: cancellation.id ?? null,
      amount: cancellation.totalAmount ?? null,
    };
  }
  if (cancellation.status === 'REQUESTED') return { ok: false, reason: 'pending' };
  console.error('[portone] 결제사가 취소를 거절했어요:', cancellation.status);
  return { ok: false, reason: 'rejected' };
}

/** 이미 취소된 결제의 취소 내역을 읽는다(앞선 요청이 취소한 뒤 기록하지 못했을 때) */
async function readFinishedCancel(paymentId: string): Promise<PortOneCancel> {
  const lookup = await getPortOnePayment(paymentId);
  if (!lookup.ok) return { ok: false, reason: 'unavailable' };
  const finished = finishedCancellation(lookup.payment);
  return {
    ok: true,
    cancellationId: finished?.cancellationId ?? null,
    amount: finished?.amount ?? null,
  };
}
