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
import type { ImageCrop } from '@/components/ui/image-crop';
import { ImageCropDialog } from '@/components/ui/image-crop-dialog';
import { NativeSelect } from '@/components/ui/native-select';
import { Switch } from '@/components/ui/switch';
import { useRefresh } from '@/components/ui/use-refresh';
import type { AdPlacement } from '@/db/schema/ads';
import type { Result } from '@/lib/result';
import { addHours } from '@/lib/time';
import { cn } from '@/lib/utils';
import { createAd, updateAd } from '@/server/ads/admin';
import {
  AD_DESCRIPTION_PLACEMENTS,
  AD_IMAGE_SHAPES_TEXT,
  AD_PLACEMENT_AUDIENCE,
  AD_PLACEMENT_LABELS,
  adImageGuide,
  adPlacementOptionText,
} from '@/server/ads/admin-labels';
import { isSafeAdLink } from '@/server/ads/link';
import {
  AD_DEFAULT_DAYS,
  AD_DESCRIPTION_MAX,
  AD_IMAGE_RATIOS,
  AD_IMAGE_SIZES,
  AD_LINK_MAX,
  AD_SORT_ORDER_MAX,
  AD_TITLE_MAX,
} from '@/server/policy/ads';

import { fromKstInputValue, toKstInputValue } from '../disputes/format';
import { type SendTicket, sendTicketFor } from '../notify/send-ticket';
import { RESULT_UNKNOWN_MESSAGE } from '../result-unknown';
import {
  type AdImage,
  type AdImageSource,
  cropAdImage,
  needsNewCrop,
  openAdImageSource,
  readAdImageFile,
  savedAdImage,
  uploadAdImage,
} from './ad-image';
import { AD_IMAGE_FRAME_CLASSES } from './image-frame';

const PLACEMENTS = Object.keys(AD_PLACEMENT_LABELS) as AdPlacement[];
const IMAGE_TYPES = 'image/jpeg,image/png,image/webp';
/** 고른 영역을 다시 그리지 못했을 때의 문구 */
const DRAW_FAILED = '그림을 다시 그리지 못했어요. 다른 그림을 골라 주세요.';

/** 고칠 때 창에 채우는 광고 값 */
export type AdFormValues = {
  adId: string;
  placement: AdPlacement;
  imagePath: string;
  imageUrl: string;
  /** 원래 그림과 고른 영역. 예전 광고는 셋 다 null */
  imageSourcePath: string | null;
  imageSourceUrl: string | null;
  imageCrop: ImageCrop | null;
  title: string;
  description: string | null;
  linkUrl: string;
  startsAt: Date;
  endsAt: Date;
  sortOrder: number;
  enabled: boolean;
};

// [새 광고]·[고치기] (A-110 ②). 자리·그림·제목·설명(목록 사이 카드만)·링크·기간·순서를 받는다.
// 그림을 고르면 보이는 영역을 정하는 창이 열리고(#1078), 정한 영역을 자리의 크기로 다시 그려 보인다. 비율은 자리마다 정해져 있다
// (배너 3:1, 목록 사이 카드 정사각형). 비율이 다른 자리로 바꾸면 창이 다시 열리고, 다시 고르기 전에는 저장하지 않는다.
// 그림은 [저장]을 누를 때 서버가 준 주소로 올린다(ad-images/ads/…). 보일 그림과 원래 그림을 따로 올려서 나중에도 다시 고를 수 있다.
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
  const [image, setImage] = useState<AdImage | null>(() => (ad ? savedAdImage(ad) : null));
  // 영역을 고르는 중인 그림. 있으면 영역 고르기 창이 열린다
  const [cropping, setCropping] = useState<{
    source: AdImageSource;
    initialCrop: ImageCrop | null;
  } | null>(null);
  const [preparing, setPreparing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const fileInput = useRef<HTMLInputElement>(null);
  // 결과를 받지 못하고 같은 광고를 다시 저장하면 같은 번호로 불러서 광고가 두 개가 되지 않는다
  const ticket = useRef<SendTicket | null>(null);
  // 결과를 받지 못했으면 창을 닫을 때 목록을 새로 읽어서, 저장됐는지 바로 볼 수 있게 한다
  const unknown = useRef(false);
  // 저장할 때와 같은 확인을 지난 주소만 열어 본다
  const linkUrl = values.linkUrl.trim();
  const canOpenLink = isSafeAdLink(linkUrl);
  const usesDescription = AD_DESCRIPTION_PLACEMENTS.includes(values.placement);
  const recrop = image !== null && needsNewCrop(image, values.placement);

  function update(patch: Partial<typeof values>) {
    setValues((current) => ({ ...current, ...patch }));
  }

  function openDialog() {
    setValues(initialValues(ad, new Date()));
    setImage(ad ? savedAdImage(ad) : null);
    setError(null);
    ticket.current = null;
    setOpen(true);
  }

  /** 그림을 읽는 동안 버튼을 막고, 실패하면 이유를 보인다 */
  async function prepare(
    read: () => Promise<Result<AdImageSource>>,
    initialCrop: ImageCrop | null,
  ) {
    setError(null);
    setPreparing(true);
    try {
      const source = await read();
      if (source.ok) setCropping({ source: source.data, initialCrop });
      else setError(source.error.message);
    } catch {
      setError('그림을 열지 못했어요. 잠시 후 다시 시도해 주세요.');
    } finally {
      setPreparing(false);
    }
  }

  /** 넣은 그림의 원래 그림에서 영역을 다시 고른다. 비율이 다른 자리로 바꿨으면 가운데에서 시작한다 */
  function editImage(current: AdImage, placement: AdPlacement) {
    void prepare(
      () => openAdImageSource(current.source),
      needsNewCrop(current, placement) ? null : current.crop,
    );
  }

  function changePlacement(placement: AdPlacement) {
    update({ placement });
    if (image && needsNewCrop(image, placement)) editImage(image, placement);
  }

  async function applyCrop(source: AdImageSource, crop: ImageCrop) {
    setCropping(null);
    setPreparing(true);
    try {
      const next = await cropAdImage(source, crop, values.placement);
      if (next) setImage(next);
      else setError(DRAW_FAILED);
    } catch {
      setError(DRAW_FAILED);
    } finally {
      setPreparing(false);
    }
  }

  function submit() {
    if (!image) return;
    setError(null);
    const payload = {
      audience: AD_PLACEMENT_AUDIENCE[values.placement],
      placement: values.placement,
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
        const uploaded = await uploadAdImage(image);
        if (!uploaded.ok) {
          setError(uploaded.error.message);
          return;
        }
        // 저장이 실패해 다시 눌러도 같은 그림을 또 올리지 않는다
        setImage(uploaded.data);
        const { shown, source, crop } = uploaded.data;
        const input = {
          ...payload,
          imagePath: shown.path,
          imageSourcePath: crop ? source.path : null,
          imageCrop: crop,
        };
        ticket.current = sendTicketFor(ticket.current, input);
        const result = ad
          ? await updateAd({ ...input, adId: ad.adId })
          : await createAd({ ...input, adId: ticket.current.sendId });
        unknown.current = false;
        if (!result.ok) {
          setError(result.error.message);
          return;
        }
        setOpen(false);
        await refresh();
      } catch {
        unknown.current = true;
        setError(RESULT_UNKNOWN_MESSAGE);
      }
    });
  }

  const busy = pending || preparing;

  function close() {
    if (busy) return;
    setOpen(false);
    if (unknown.current) {
      unknown.current = false;
      void refresh();
    }
  }

  return (
    <>
      {ad ? (
        <Button variant="outline" size="sm" onClick={openDialog}>
          고치기
        </Button>
      ) : (
        <Button onClick={openDialog}>새 광고</Button>
      )}
      <Dialog open={open} onOpenChange={(next) => (next ? setOpen(true) : close())}>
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
                disabled={busy}
                onChange={(event) => changePlacement(event.target.value as AdPlacement)}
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
              {image ? (
                <div
                  className={cn(
                    'relative overflow-hidden rounded-lg bg-muted',
                    AD_IMAGE_FRAME_CLASSES[values.placement],
                    values.placement === 'list_card' ? 'w-40' : 'w-full',
                  )}
                >
                  <Image
                    src={image.shown.url}
                    alt="고른 광고 그림"
                    fill
                    unoptimized
                    className="object-cover"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="absolute top-2 right-2"
                    disabled={busy}
                    onClick={() => editImage(image, values.placement)}
                  >
                    편집
                  </Button>
                </div>
              ) : null}
              <input
                ref={fileInput}
                type="file"
                accept={IMAGE_TYPES}
                className="hidden"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) void prepare(() => readAdImageFile(file), null);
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
                {preparing ? '그림 여는 중…' : image ? '그림 바꾸기' : '그림 고르기'}
              </Button>
              <p className="text-xs text-muted-foreground">
                JPG·PNG·WEBP. 고르면 보이는 영역을 정하는 창이 열려요. {AD_IMAGE_SHAPES_TEXT}
              </p>
              {recrop ? (
                <p role="status" className="text-xs text-warning-foreground">
                  자리를 바꿔서 그림 모양이 달라졌어요. [편집]에서 보이는 영역을 다시 골라 주세요.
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
            <Button variant="outline" disabled={busy} onClick={close}>
              닫기
            </Button>
            <Button disabled={busy || !image || recrop} onClick={submit}>
              {pending ? '저장하는 중…' : '저장'}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
      {cropping ? (
        <ImageCropDialog
          image={cropping.source}
          ratio={AD_IMAGE_RATIOS[values.placement]}
          output={AD_IMAGE_SIZES[values.placement]}
          initialCrop={cropping.initialCrop}
          onDone={(crop) => void applyCrop(cropping.source, crop)}
          onClose={() => setCropping(null)}
        />
      ) : null}
    </>
  );
}

/** 창에 채울 값. now가 없으면(화면을 미리 그릴 때) 새 광고의 기간을 비워 둔다 */
function initialValues(ad: AdFormValues | undefined, now: Date | null) {
  const startsAt = ad?.startsAt ?? now;
  const endsAt = ad?.endsAt ?? (now ? addHours(now, AD_DEFAULT_DAYS * 24) : null);
  return {
    placement: ad?.placement ?? ('home_banner' as AdPlacement),
    title: ad?.title ?? '',
    description: ad?.description ?? '',
    linkUrl: ad?.linkUrl ?? '',
    startsAt: startsAt ? toKstInputValue(startsAt) : '',
    endsAt: endsAt ? toKstInputValue(endsAt) : '',
    sortOrder: String(ad?.sortOrder ?? 0),
    enabled: ad?.enabled ?? true,
  };
}
