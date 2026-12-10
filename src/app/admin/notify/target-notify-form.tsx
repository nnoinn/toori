'use client';

import { useId, useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';

import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';
import { SHOP_CATEGORIES, type ShopCategory } from '@/server/policy/catalog';
import {
  TARGET_NOTIFY_BODY_MAX,
  TARGET_NOTIFY_RECIPIENTS_MAX,
  TARGET_NOTIFY_TITLE_MAX,
  TARGET_NOTIFY_URL_MAX,
} from '@/server/policy/target-notify';
import { previewTargetNotification, sendTargetNotification } from '@/server/target-notify/admin';
import { TARGET_NOTIFY_ERRORS } from '@/server/target-notify/errors';
import {
  TARGET_AUDIENCE_LABELS,
  TARGET_KIND_LABELS,
  type TargetAudience,
  type TargetKind,
  targetCategoryText,
  targetInboxHref,
  targetNotifyMessage,
  targetRegionText,
} from '@/server/target-notify/rules';

import { targetNotifyHref } from './format';
import type { RegionOption } from './queries';

type Account = { audience: TargetAudience; id: string; label: string };

const AUDIENCES = Object.keys(TARGET_AUDIENCE_LABELS) as TargetAudience[];
const KINDS = Object.keys(TARGET_KIND_LABELS) as TargetKind[];
const FAILED = '처리하지 못했어요. 잠시 후 다시 시도해 주세요.';

function Chip({
  pressed,
  disabled,
  onClick,
  children,
}: {
  pressed: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        'rounded-full px-3 py-1 text-sm ring-1 ring-foreground/10 disabled:cursor-not-allowed disabled:opacity-50',
        pressed ? 'bg-primary text-primary-foreground' : 'bg-card hover:bg-muted',
      )}
    >
      {children}
    </button>
  );
}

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
  const router = useRouter();
  const titleId = useId();
  const bodyId = useId();
  const urlId = useId();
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

  const filter = {
    audience,
    kind,
    regionCodes: [...regionCodes].sort(),
    categories,
    accountId: account?.id ?? null,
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
        setError(FAILED);
      }
    });
  }

  function send() {
    if (!preview) return;
    setError(null);
    startTransition(async () => {
      try {
        const result = await sendTargetNotification({
          ...filter,
          title,
          body,
          url,
          expectedCount: preview.count,
        });
        setConfirming(false);
        if (result.ok) {
          const { count, pushCount } = result.data;
          setDone(
            `${count.toLocaleString('ko-KR')}명에게 보냈어요. 알림함에 들어갔고, ${
              pushCount > 0
                ? `푸시 알림을 켜 둔 ${pushCount.toLocaleString('ko-KR')}명은 푸시로도 받아요.`
                : '푸시 알림을 켜 둔 사람은 없어요.'
            }`,
          );
          setTitle('');
          setBody('');
          setUrl('');
          setPreview(null);
          router.refresh();
        } else {
          setError(result.error.message);
          if (result.error.code === 'COUNT_CHANGED') setPreview(null);
        }
      } catch {
        setConfirming(false);
        setError(FAILED);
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

        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 text-sm font-medium">종류</legend>
          <div className="flex gap-2">
            {KINDS.map((value) => (
              <Chip
                key={value}
                pressed={kind === value}
                disabled={audience === 'owner' && value === 'ad'}
                onClick={() => changeFilter(() => setKind(value))}
              >
                {TARGET_KIND_LABELS[value]}
              </Chip>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">
            {audience === 'owner'
              ? '원장님에게는 정보성 알림만 보내요(광고성 정보 수신 동의를 받지 않아요).'
              : kind === 'ad'
                ? '광고성은 광고성 정보 수신에 동의한 고객에게만 가요. 제목 앞에 "(광고)", 본문 끝에 알림 끄는 방법이 붙고, 밤 9시~아침 8시에는 보낼 수 없어요.'
                : '정보성은 서비스 안내처럼 광고가 아닌 알림이에요. 할인·이벤트 안내는 광고성으로 보내 주세요.'}
          </p>
        </fieldset>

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

        <div className="flex flex-col gap-2">
          <Label htmlFor={titleId}>제목</Label>
          <Input
            id={titleId}
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            maxLength={TARGET_NOTIFY_TITLE_MAX}
            placeholder="예: 이번 주말 빈 시간 할인 모아 보기"
          />
          <p className="text-xs text-muted-foreground">
            {Array.from(title.trim()).length}/{TARGET_NOTIFY_TITLE_MAX}자
          </p>
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor={bodyId}>본문</Label>
          <Textarea
            id={bodyId}
            value={body}
            onChange={(event) => setBody(event.target.value)}
            maxLength={TARGET_NOTIFY_BODY_MAX}
            rows={3}
          />
          <p className="text-xs text-muted-foreground">
            {Array.from(body.trim()).length}/{TARGET_NOTIFY_BODY_MAX}자
          </p>
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor={urlId}>누르면 열 주소 (선택)</Label>
          <Input
            id={urlId}
            value={url}
            onChange={(event) => setUrl(event.target.value)}
            maxLength={TARGET_NOTIFY_URL_MAX}
            placeholder={targetInboxHref(audience)}
          />
          <p className="text-xs text-muted-foreground">
            투리 안 주소를 /부터 적어 주세요(예: /home). 비우면 받는 사람의 알림함이 열려요.
          </p>
        </div>

        <div className="flex flex-col gap-1 rounded-lg bg-muted p-3 text-sm">
          <p className="text-xs text-muted-foreground">받는 사람에게 이렇게 보여요</p>
          <p className="font-medium">{message.title}</p>
          <p className="whitespace-pre-line text-muted-foreground">{message.body}</p>
        </div>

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
