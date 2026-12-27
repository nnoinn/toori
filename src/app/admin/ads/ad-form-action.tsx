'use client';

import { useId, useRef, useState, useTransition } from 'react';
import Image from 'next/image';
import { ExternalLink } from 'lucide-react';

import { Button, buttonVariants } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { NativeSelect } from '@/components/ui/native-select';
import { Switch } from '@/components/ui/switch';
import { useRefresh } from '@/components/ui/use-refresh';
import type { AdPlacement } from '@/db/schema/ads';
import { addHours } from '@/lib/time';
import { cn } from '@/lib/utils';
import { createAd, createAdImageUploadUrl, updateAd } from '@/server/ads/admin';
import {
  AD_DESCRIPTION_PLACEMENTS,
  AD_IMAGE_SHAPES_TEXT,
  AD_PLACEMENT_AUDIENCE,
  AD_PLACEMENT_LABELS,
  adImageGuide,
  adImageRatioWarning,
  adPlacementOptionText,
  isAdImageRatioOff,
} from '@/server/ads/admin-labels';
import { isSafeAdLink } from '@/server/ads/link';
import {
  AD_DEFAULT_DAYS,
  AD_DESCRIPTION_MAX,
  AD_LINK_MAX,
  AD_SORT_ORDER_MAX,
  AD_TITLE_MAX,
} from '@/server/policy/ads';
import { uploadToSignedUrl } from '@/server/storage/browser';

import { fromKstInputValue, toKstInputValue } from '../disputes/format';
import { AD_IMAGE_FRAME_CLASSES } from './image-frame';

const PLACEMENTS = Object.keys(AD_PLACEMENT_LABELS) as AdPlacement[];
const IMAGE_TYPES = 'image/jpeg,image/png,image/webp';

/** 고칠 때 창에 채우는 광고 값 */
export type AdFormValues = {
  adId: string;
  placement: AdPlacement;
  imagePath: string;
  imageUrl: string;
  title: string;
  description: string | null;
  linkUrl: string;
  startsAt: Date;
  endsAt: Date;
  sortOrder: number;
  enabled: boolean;
};

// [새 광고]·[고치기] (A-110 ②). 자리·그림·제목·설명(목록 사이 카드만)·링크·기간·순서를 받는다.
// 그림은 고르면 바로 서버가 준 주소로 올리고(ad-images/ads/…), 고른 자리의 비율(배너 3:1, 목록 사이 카드 정사각형)이 아니면
// 경고만 보인다(🟡 12/10, 저장은 막지 않는다). 자리를 바꾸면 경고를 다시 본다.
// 저장하면 창을 닫고 목록을 새로 읽는다. 켜기·끄기는 목록의 버튼으로 한다(고치기 창은 켜짐 상태를 그대로 둔다)
export function NewAdAction() {
  return <AdFormAction />;
}

export function EditAdAction({ ad }: { ad: AdFormValues }) {
  return <AdFormAction ad={ad} />;
}

function AdFormAction({ ad }: { ad?: AdFormValues }) {
  const refresh = useRefresh();
  const ids = {
    placement: useId(),
    title: useId(),
    description: useId(),
    link: useId(),
    startsAt: useId(),
    endsAt: useId(),
    sortOrder: useId(),
    enabled: useId(),
  };
  const [open, setOpen] = useState(false);
  // 화면을 미리 그릴 때는 지금 시각을 쓰지 않고, 창을 열 때 채운다
  const [values, setValues] = useState(() => initialValues(ad, null));
  // 고른(또는 고칠 때 원래) 그림의 크기. 경고는 이 크기와 지금 고른 자리로 계산한다(자리를 바꾸면 다시 본다)
  const [imageSize, setImageSize] = useState<{ width: number; height: number } | null>(null);
  // 그림 크기 읽기가 늦게 끝나도 마지막에 고른 그림만 쓴다
  const probeId = useRef(0);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const fileInput = useRef<HTMLInputElement>(null);
  // 저장할 때와 같은 확인을 지난 주소만 열어 본다
  const linkUrl = values.linkUrl.trim();
  const canOpenLink = isSafeAdLink(linkUrl);
  const usesDescription = AD_DESCRIPTION_PLACEMENTS.includes(values.placement);
  const ratioOff =
    imageSize !== null && isAdImageRatioOff(values.placement, imageSize.width, imageSize.height);

  function update(patch: Partial<typeof values>) {
    setValues((current) => ({ ...current, ...patch }));
  }

  /** 그림 크기를 읽어 둔다(경고 계산용) */
  function probeImage(url: string) {
    const id = ++probeId.current;
    setImageSize(null);
    const probe = new window.Image();
    probe.onload = () => {
      if (id === probeId.current) {
        setImageSize({ width: probe.naturalWidth, height: probe.naturalHeight });
      }
    };
    probe.src = url;
  }

  function openDialog() {
    setValues(initialValues(ad, new Date()));
    if (ad?.imageUrl) probeImage(ad.imageUrl);
    else {
      probeId.current += 1;
      setImageSize(null);
    }
    setError(null);
    setOpen(true);
  }

  async function pickImage(file: File | undefined) {
    if (!file) return;
    setError(null);
    setUploading(true);
    try {
      const signed = await createAdImageUploadUrl({ contentType: file.type, size: file.size });
      if (!signed.ok) {
        setError(signed.error.message);
        return;
      }
      const uploaded = await uploadToSignedUrl({
        bucket: 'ad-images',
        path: signed.data.path,
        token: signed.data.token,
        file,
      });
      if (!uploaded.ok) {
        setError(uploaded.error.message);
        return;
      }
      const preview = URL.createObjectURL(file);
      probeImage(preview);
      update({ imagePath: uploaded.data.path, imageUrl: preview });
    } catch {
      setError('그림을 올리지 못했어요. 잠시 후 다시 시도해 주세요.');
    } finally {
      setUploading(false);
    }
  }

  function submit() {
    setError(null);
    const payload = {
      audience: AD_PLACEMENT_AUDIENCE[values.placement],
      placement: values.placement,
      imagePath: values.imagePath,
      title: values.title,
      description: usesDescription ? values.description : null,
      linkUrl: values.linkUrl,
      startsAt: fromKstInputValue(values.startsAt),
      endsAt: fromKstInputValue(values.endsAt),
      sortOrder: values.sortOrder.trim() === '' ? Number.NaN : Number(values.sortOrder),
      enabled: values.enabled,
    };
    startTransition(async () => {
      try {
        const result = ad ? await updateAd({ ...payload, adId: ad.adId }) : await createAd(payload);
        if (!result.ok) {
          setError(result.error.message);
          return;
        }
        setOpen(false);
        await refresh();
      } catch {
        setError('저장하지 못했어요. 잠시 후 다시 시도해 주세요.');
      }
    });
  }

  const busy = pending || uploading;

  return (
    <>
      {ad ? (
        <Button variant="outline" size="sm" onClick={openDialog}>
          고치기
        </Button>
      ) : (
        <Button onClick={openDialog}>새 광고</Button>
      )}
      <Dialog open={open} onOpenChange={(next) => (next ? setOpen(true) : !busy && setOpen(false))}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{ad ? '광고 고치기' : '새 광고'}</DialogTitle>
            <DialogDescription>
              켜 두었고 기간 안인 광고만 그 자리에 순서가 작은 것부터 보여요(배너 자리는 5초마다
              돌아가며 보여요). 모든 광고에 &apos;광고&apos; 표시가 붙어요.
            </DialogDescription>
          </DialogHeader>
          <div className="flex max-h-[60vh] flex-col gap-4 overflow-y-auto pr-1">
            <div className="flex flex-col gap-2">
              <Label htmlFor={ids.placement}>자리</Label>
              <NativeSelect
                id={ids.placement}
                value={values.placement}
                onChange={(event) => update({ placement: event.target.value as AdPlacement })}
              >
                {PLACEMENTS.map((placement) => (
                  <option key={placement} value={placement}>
                    {adPlacementOptionText(placement)}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <div className="flex flex-col gap-2">
              <p className="text-sm leading-none font-medium">
                그림 ({adImageGuide(values.placement)})
              </p>
              {values.imageUrl ? (
                <div
                  className={cn(
                    'relative overflow-hidden rounded-lg bg-muted',
                    AD_IMAGE_FRAME_CLASSES[values.placement],
                    values.placement === 'list_card' ? 'w-40' : 'w-full',
                  )}
                >
                  <Image
                    src={values.imageUrl}
                    alt="고른 광고 그림"
                    fill
                    unoptimized
                    className="object-cover"
                  />
                </div>
              ) : null}
              <input
                ref={fileInput}
                type="file"
                accept={IMAGE_TYPES}
                className="hidden"
                onChange={(event) => {
                  void pickImage(event.target.files?.[0]);
                  // 같은 파일을 다시 골라도 바뀐 것으로 알게 비운다
                  event.target.value = '';
                }}
              />
              <Button
                type="button"
                variant="outline"
                className="w-fit"
                disabled={busy}
                onClick={() => fileInput.current?.click()}
              >
                {uploading ? '올리는 중…' : values.imageUrl ? '그림 바꾸기' : '그림 고르기'}
              </Button>
              <p className="text-xs text-muted-foreground">
                JPG·PNG·WEBP, 5MB까지. {AD_IMAGE_SHAPES_TEXT}
              </p>
              {ratioOff ? (
                <p role="status" className="text-xs text-warning-foreground">
                  {adImageRatioWarning(values.placement)}
                </p>
              ) : null}
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor={ids.title}>제목 (그림 대체 글)</Label>
              <Input
                id={ids.title}
                value={values.title}
                onChange={(event) => update({ title: event.target.value })}
                maxLength={AD_TITLE_MAX}
                placeholder="예: 투리에서 빈 시간 할인 받기"
              />
              <p className="text-xs text-muted-foreground">
                {Array.from(values.title.trim()).length}/{AD_TITLE_MAX}자
              </p>
            </div>
            {usesDescription ? (
              <div className="flex flex-col gap-2">
                <Label htmlFor={ids.description}>설명 한 줄 (선택)</Label>
                <Input
                  id={ids.description}
                  value={values.description}
                  onChange={(event) => update({ description: event.target.value })}
                  maxLength={AD_DESCRIPTION_MAX}
                  placeholder="예: 새 할인 소식과 이벤트를 먼저 받아 보세요"
                />
                <p className="text-xs text-muted-foreground">
                  목록 사이 카드의 제목 아래에 보여요.{' '}
                  {Array.from(values.description.trim()).length}/{AD_DESCRIPTION_MAX}자
                </p>
              </div>
            ) : null}
            <div className="flex flex-col gap-2">
              <Label htmlFor={ids.link}>연결 링크 (https)</Label>
              <div className="flex gap-2">
                <Input
                  id={ids.link}
                  type="url"
                  value={values.linkUrl}
                  onChange={(event) => update({ linkUrl: event.target.value })}
                  maxLength={AD_LINK_MAX}
                  placeholder="https://"
                />
                {canOpenLink ? (
                  <a
                    href={linkUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={buttonVariants({ variant: 'outline', size: 'lg' })}
                  >
                    링크 확인
                    <ExternalLink aria-hidden />
                  </a>
                ) : (
                  <Button type="button" variant="outline" size="lg" disabled>
                    링크 확인
                    <ExternalLink aria-hidden />
                  </Button>
                )}
              </div>
              <p className="text-xs text-muted-foreground">
                광고를 누르면 새 창으로 열려요. [링크 확인]으로 열어 본 것은 누른 수에 세지 않아요.
              </p>
            </div>
            <div className="flex flex-wrap gap-4">
              <div className="flex flex-col gap-2">
                <Label htmlFor={ids.startsAt}>시작(한국 시간)</Label>
                <Input
                  id={ids.startsAt}
                  type="datetime-local"
                  value={values.startsAt}
                  onChange={(event) => update({ startsAt: event.target.value })}
                />
              </div>
              <div className="flex flex-col gap-2">
                <Label htmlFor={ids.endsAt}>끝(한국 시간)</Label>
                <Input
                  id={ids.endsAt}
                  type="datetime-local"
                  value={values.endsAt}
                  onChange={(event) => update({ endsAt: event.target.value })}
                />
              </div>
              <div className="flex flex-col gap-2">
                <Label htmlFor={ids.sortOrder}>순서</Label>
                <Input
                  id={ids.sortOrder}
                  type="number"
                  min={0}
                  max={AD_SORT_ORDER_MAX}
                  step={1}
                  className="w-24"
                  value={values.sortOrder}
                  onChange={(event) => update({ sortOrder: event.target.value })}
                />
              </div>
            </div>
            <p className="text-xs text-muted-foreground">
              끝 시각이 되면 보이지 않아요. 순서는 작을수록 먼저 보여요.
            </p>
            {ad ? null : (
              <div className="flex items-center gap-2">
                <Switch
                  id={ids.enabled}
                  checked={values.enabled}
                  onCheckedChange={(checked) => update({ enabled: checked })}
                />
                <Label htmlFor={ids.enabled}>저장하면 바로 켜기</Label>
              </div>
            )}
          </div>
          {error ? (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          ) : null}
          <div className="flex justify-end gap-2">
            <Button variant="outline" disabled={busy} onClick={() => setOpen(false)}>
              닫기
            </Button>
            <Button disabled={busy || values.imagePath === ''} onClick={submit}>
              {pending ? '저장하는 중…' : '저장'}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** 창에 채울 값. now가 없으면(화면을 미리 그릴 때) 새 광고의 기간을 비워 둔다 */
function initialValues(ad: AdFormValues | undefined, now: Date | null) {
  const startsAt = ad?.startsAt ?? now;
  const endsAt = ad?.endsAt ?? (now ? addHours(now, AD_DEFAULT_DAYS * 24) : null);
  return {
    placement: ad?.placement ?? ('home_banner' as AdPlacement),
    imagePath: ad?.imagePath ?? '',
    imageUrl: ad?.imageUrl ?? '',
    title: ad?.title ?? '',
    description: ad?.description ?? '',
    linkUrl: ad?.linkUrl ?? '',
    startsAt: startsAt ? toKstInputValue(startsAt) : '',
    endsAt: endsAt ? toKstInputValue(endsAt) : '',
    sortOrder: String(ad?.sortOrder ?? 0),
    enabled: ad?.enabled ?? true,
  };
}
