'use client';

import { useRef, useState, useTransition } from 'react';
import Link from 'next/link';

import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useRefresh } from '@/components/ui/use-refresh';
import { SHOP_CATEGORIES, type ShopCategory } from '@/server/policy/catalog';
import { TARGET_NOTIFY_RECIPIENTS_MAX } from '@/server/policy/target-notify';
import { previewTargetNotification, sendTargetNotification } from '@/server/target-notify/admin';
import { TARGET_NOTIFY_ERRORS } from '@/server/target-notify/errors';
import {
  TARGET_AUDIENCE_LABELS,
  TARGET_KIND_LABELS,
  type TargetAudience,
  type TargetKind,
  targetCategoryText,
  targetNotifyMessage,
  targetRegionText,
} from '@/server/target-notify/rules';

import { sentSummaryText, targetNotifyHref } from './format';
import { RESULT_UNKNOWN_MESSAGE } from '../result-unknown';
import { Chip, KindPicker, MessageFields, MessagePreview, SEND_FAILED } from './notify-fields';
import type { RegionOption } from './queries';
import { type SendTicket, sendTicketFor } from './send-ticket';

type Account = { audience: TargetAudience; id: string; label: string };

const AUDIENCES = Object.keys(TARGET_AUDIENCE_LABELS) as TargetAudience[];

function toggle<T>(list: readonly T[], value: T): T[] {
  return list.includes(value) ? list.filter((item) => item !== value) : [...list, value];
}

// 알림 보내기 (A-109). 받을 계정 종류·종류·지역·업종(원장님만)을 고르고 [받을 사람 확인]으로 수를 본 뒤,
// 확인 창에서 [보내기]를 누르면 보낸다. 조건을 바꾸면 수를 다시 확인해야 한다.
// account가 있으면 그 한 사람에게 보낸다(회원 상세·샵 상세의 [알림 보내기]에서 연다). 그때는 지역·업종을 고르지 않는다.
export function TargetNotifyForm({
  regions,
  account,
}: {
  regions: Record<TargetAudience, RegionOption[]>;
  account: Account | null;
}) {
  const refresh = useRefresh();
  const [audience, setAudience] = useState<TargetAudience>(account?.audience ?? 'customer');
  const [kind, setKind] = useState<TargetKind>('info');
  const [regionCodes, setRegionCodes] = useState<string[]>([]);
  const [categories, setCategories] = useState<ShopCategory[]>([]);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [url, setUrl] = useState('');
  const [preview, setPreview] = useState<{ count: number; quietHours: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [pending, startTransition] = useTransition();
  const ticket = useRef<SendTicket | null>(null);

  const filter = {
    audience,
    kind,
    regionCodes: [...regionCodes].sort(),
    categories,
    accountIds: account ? [account.id] : null,
  };
  const message = targetNotifyMessage({
    ...filter,
    title: title.trim() || '제목',
    body: body.trim() || '본문',
    url: url.trim() || null,
  });

  /** 받을 사람 조건이 바뀌면 확인한 수를 지운다 */
  function changeFilter(change: () => void) {
    change();
    setPreview(null);
    setError(null);
    setDone(null);
  }

  function chooseAudience(next: TargetAudience) {
    changeFilter(() => {
      setAudience(next);
      setRegionCodes([]);
      setCategories([]);
      if (next === 'owner') setKind('info');
    });
  }

  function check() {
    setError(null);
    setDone(null);
    startTransition(async () => {
      try {
        const result = await previewTargetNotification(filter);
        if (result.ok) setPreview(result.data);
        else setError(result.error.message);
      } catch {
        setError(SEND_FAILED);
      }
    });
  }

  function send() {
    if (!preview) return;
    setError(null);
    const notice = { ...filter, title, body, url };
    ticket.current = sendTicketFor(ticket.current, notice);
    const { sendId } = ticket.current;
    startTransition(async () => {
      try {
        const result = await sendTargetNotification({
          ...notice,
          expectedCount: preview.count,
          sendId,
        });
        setConfirming(false);
        if (result.ok) {
          ticket.current = null;
          setDone(sentSummaryText(result.data));
          setTitle('');
          setBody('');
          setUrl('');
          setPreview(null);
          await refresh();
        } else {
          setError(result.error.message);
          if (result.error.code === 'COUNT_CHANGED') setPreview(null);
        }
      } catch {
        setConfirming(false);
        setError(RESULT_UNKNOWN_MESSAGE);
      }
    });
  }

  const tooMany = preview !== null && preview.count > TARGET_NOTIFY_RECIPIENTS_MAX;
  const canSend =
    preview !== null && preview.count > 0 && !tooMany && !preview.quietHours && !pending;
  const regionOptions = regions[audience];

  return (
    <Card>
      <CardContent className="flex flex-col gap-5">
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 text-sm font-medium">받는 사람</legend>
          {account ? (
            <p className="text-sm">
              {TARGET_AUDIENCE_LABELS[account.audience]} 한 사람:{' '}
              <span className="font-medium">{account.label}</span>
              <Link href={targetNotifyHref()} className="ml-2 text-muted-foreground underline">
                지정 풀기
              </Link>
            </p>
          ) : (
            <div className="flex gap-2">
              {AUDIENCES.map((value) => (
                <Chip
                  key={value}
                  pressed={audience === value}
                  onClick={() => chooseAudience(value)}
                >
                  {TARGET_AUDIENCE_LABELS[value]}
                </Chip>
              ))}
            </div>
          )}
        </fieldset>

        <KindPicker
          audience={audience}
          kind={kind}
          onChange={(next) => changeFilter(() => setKind(next))}
        />

        {account ? null : (
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-2 text-sm font-medium">
              지역 {audience === 'customer' ? '(관심 동네)' : '(샵 지역)'}
            </legend>
            {regionOptions.length > 0 ? (
              <div className="flex flex-wrap gap-2">
                {regionOptions.map((region) => (
                  <Chip
                    key={region.code}
                    pressed={regionCodes.includes(region.code)}
                    onClick={() =>
                      changeFilter(() => setRegionCodes(toggle(regionCodes, region.code)))
                    }
                  >
                    {region.name} {region.count.toLocaleString('ko-KR')}명
                  </Chip>
                ))}
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">고를 수 있는 지역이 없어요.</p>
            )}
            <p className="text-xs text-muted-foreground">
              고르지 않으면 모든 지역이에요.
              {audience === 'customer'
                ? ' 고르면 관심 동네가 없는 고객은 받지 않아요.'
                : ' 입점 승인된 샵의 원장님만 받아요.'}
            </p>
          </fieldset>
        )}

        {account || audience === 'customer' ? null : (
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-2 text-sm font-medium">업종</legend>
            <div className="flex gap-2">
              {SHOP_CATEGORIES.map((category) => (
                <Chip
                  key={category.key}
                  pressed={categories.includes(category.key)}
                  onClick={() =>
                    changeFilter(() => setCategories(toggle(categories, category.key)))
                  }
                >
                  {category.label}
                </Chip>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">고르지 않으면 모든 업종이에요.</p>
          </fieldset>
        )}

        <MessageFields
          audience={audience}
          value={{ title, body, url }}
          onChange={(next) => {
            setTitle(next.title);
            setBody(next.body);
            setUrl(next.url);
          }}
        />
        <MessagePreview message={message} />

        <div className="flex flex-wrap items-center gap-3">
          <Button variant="outline" onClick={check} disabled={pending}>
            받을 사람 확인
          </Button>
          <Button onClick={() => setConfirming(true)} disabled={!canSend}>
            보내기
          </Button>
          {preview ? (
            <p role="status" className="text-sm">
              받을 사람{' '}
              <span className="font-medium">{preview.count.toLocaleString('ko-KR')}명</span>
              {preview.count === 0
                ? ` · ${TARGET_NOTIFY_ERRORS.NO_RECIPIENTS}`
                : tooMany
                  ? ` · ${TARGET_NOTIFY_ERRORS.TOO_MANY_RECIPIENTS}`
                  : preview.quietHours
                    ? ` · ${TARGET_NOTIFY_ERRORS.QUIET_HOURS}`
                    : null}
            </p>
          ) : (
            <p className="text-sm text-muted-foreground">받을 사람 수를 확인해야 보낼 수 있어요.</p>
          )}
        </div>
        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : null}
        {done ? (
          <p role="status" className="text-sm text-primary">
            {done}
          </p>
        ) : null}
      </CardContent>

      <Dialog open={confirming} onOpenChange={(next) => (pending ? null : setConfirming(next))}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>
              {preview?.count.toLocaleString('ko-KR')}명에게 알림을 보낼까요?
            </DialogTitle>
            <DialogDescription>
              보낸 알림은 거둘 수 없어요. 알림함에 들어가고, 푸시 알림을 켜 둔 기기에는 푸시로도
              가요.
            </DialogDescription>
          </DialogHeader>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
            <dt className="text-muted-foreground">받는 사람</dt>
            <dd>
              {account
                ? `${TARGET_AUDIENCE_LABELS[account.audience]} ${account.label}`
                : [
                    TARGET_AUDIENCE_LABELS[audience],
                    targetRegionText(filter.regionCodes),
                    ...(audience === 'owner' ? [targetCategoryText(categories)] : []),
                  ].join(', ')}
            </dd>
            <dt className="text-muted-foreground">종류</dt>
            <dd>{TARGET_KIND_LABELS[kind]}</dd>
            <dt className="text-muted-foreground">제목</dt>
            <dd>{message.title}</dd>
            <dt className="text-muted-foreground">누르면</dt>
            <dd>{message.url}</dd>
          </dl>
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setConfirming(false)} disabled={pending}>
              닫기
            </Button>
            <Button onClick={send} disabled={pending}>
              보내기
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
