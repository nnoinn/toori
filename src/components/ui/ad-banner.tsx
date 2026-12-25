'use client';

import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import { cn } from 'cn';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { usePathname } from 'next/navigation';

import { recordAdImpressions } from '@/server/ads/actions';
import { AD_IMPRESSION_BATCH_MAX } from '@/server/ads/limits';
import type { LiveAd } from '@/server/ads/rules';

import {
  AD_IMPRESSION_FLUSH_MS,
  AD_ROTATE_MS,
  AD_VISIBLE_RATIO,
  adPositionLabel,
  createImpressionTracker,
  nextAdIndex,
  shouldAutoRotate,
} from './ad-banner-rules';
import { Button } from './button';
import { PhotoImage } from './photo-image';

// 광고 배너와 보인 수 세기 (A-110, 공통 UI, 연결 27 #751).
// - AdBanner({ ads }): 홈 배너·대시보드 배너·사장님 혜택 자리. getLiveAds(자리)로 받은 목록을 그대로 넘긴다.
//   광고가 없으면 아무것도 그리지 않는다. 여러 개면 5초마다 돌아가며 보이고(롤링, 12/6 nnoinn) 손으로도 넘기며 몇 번째인지 보인다.
//   마우스를 올리거나 키보드 초점이 있으면 멈추고, 기기의 '동작 줄이기'가 켜져 있으면 저절로 넘기지 않는다.
// - useAdImpression(adId): 목록 사이 카드처럼 모양을 직접 만드는 칸이 보인 수만 셀 때 쓴다. 돌려준 ref를 칸에 붙인다.
// 보인 수: 칸이 화면에 절반 이상 보이면 지금 보이는 광고를 한 번 센다. 한 화면(주소를 한 번 연 동안)에서 같은 광고는 한 번만 세고,
// 다른 화면으로 가거나 화면을 다시 열면 다시 센다(#751 12/5). 1초 동안 모아 한 번에 보낸다. 누가 봤는지는 남기지 않는다.
// 누르면 /api/ads/[id]/click이 누른 수를 세고 광고 주소로 보낸다. 투리 밖 주소일 수 있어서 새 창으로 연다.

const tracker = createImpressionTracker({
  send: (adIds) => {
    // 보인 수는 못 보내도 화면에 알리지 않는다(광고는 그대로 보인다)
    recordAdImpressions(adIds).catch(() => undefined);
  },
  flushMs: AD_IMPRESSION_FLUSH_MS,
  batchMax: AD_IMPRESSION_BATCH_MAX,
  setTimer: (run, ms) => {
    setTimeout(run, ms);
  },
});

function subscribeVisibility(onChange: () => void) {
  document.addEventListener('visibilitychange', onChange);
  return () => document.removeEventListener('visibilitychange', onChange);
}

const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

function subscribeReducedMotion(onChange: () => void) {
  const query = window.matchMedia(REDUCED_MOTION_QUERY);
  query.addEventListener('change', onChange);
  return () => query.removeEventListener('change', onChange);
}

/** 기기의 '동작 줄이기'가 켜져 있으면 true */
function useReducedMotion(): boolean {
  return useSyncExternalStore(
    subscribeReducedMotion,
    () => window.matchMedia(REDUCED_MOTION_QUERY).matches,
    () => false,
  );
}

/** 칸이 화면에 절반 이상 보이고 이 탭을 보고 있는 동안 true. 돌려준 ref를 칸에 붙인다 */
function useAdOnScreen(): [(node: HTMLElement | null) => (() => void) | undefined, boolean] {
  const [inView, setInView] = useState(false);
  const pageVisible = useSyncExternalStore(
    subscribeVisibility,
    () => document.visibilityState === 'visible',
    () => false,
  );
  const ref = useCallback((node: HTMLElement | null) => {
    if (!node) return undefined;
    const observer = new IntersectionObserver(
      ([entry]) => setInView(entry.isIntersecting && entry.intersectionRatio >= AD_VISIBLE_RATIO),
      { threshold: AD_VISIBLE_RATIO },
    );
    observer.observe(node);
    return () => {
      observer.disconnect();
      setInView(false);
    };
  }, []);
  return [ref, inView && pageVisible];
}

/** adId가 있으면(칸이 보이면) 이 화면에서 한 번 센다. 다른 화면으로 가면 다시 센다 */
function useCountAd(adId: string | null) {
  const pathname = usePathname();
  useEffect(() => tracker.mount(pathname), [pathname]);
  useEffect(() => {
    if (adId) tracker.seen(adId);
  }, [adId, pathname]);
}

/**
 * 모양을 직접 만드는 광고 칸(목록 사이 카드)의 보인 수 세기. 돌려준 ref를 칸 바깥 요소에 붙인다.
 * 예: const ref = useAdImpression(ad.id); return <a ref={ref} href={ad.clickHref} …>…</a>;
 * 같은 광고가 목록에 여러 번 나와도 카드마다 그대로 부르면 된다(한 화면에서 한 번만 센다)
 */
export function useAdImpression(adId: string) {
  const [ref, onScreen] = useAdOnScreen();
  useCountAd(onScreen ? adId : null);
  return ref;
}

/**
 * 광고 배너(3:1 그림, 왼쪽 위 '광고' 표시). getLiveAds(자리)로 받은 목록을 넘긴다. 비어 있으면 그리지 않는다.
 * 폭은 감싸는 쪽이 정하고 높이는 폭의 1/3이다
 */
export function AdBanner({
  ads,
  sizes = '(min-width: 768px) 50vw, 100vw',
  loading = 'lazy',
  className,
}: {
  ads: LiveAd[];
  /** next/image sizes. 자리 폭에 맞춰 준다. 예: PC 오른쪽 칸이면 "(min-width: 1024px) 360px, 100vw" */
  sizes?: string;
  /** 첫 광고 그림을 언제 불러올지. 화면 맨 위에 바로 보이는 자리(홈 배너 등)면 'eager'(Next 16에서 priority 대신) */
  loading?: 'eager' | 'lazy';
  className?: string;
}) {
  const [index, setIndex] = useState(0);
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [ref, onScreen] = useAdOnScreen();
  const reducedMotion = useReducedMotion();
  const count = ads.length;
  // 화면을 다시 그리며 광고 수가 줄어도 있는 광고를 가리키게
  const current = count > 0 ? Math.min(index, count - 1) : 0;
  useCountAd(onScreen && count > 0 ? ads[current].id : null);
  const autoRotate = shouldAutoRotate({
    count,
    paused: hovered || focused,
    reducedMotion,
    onScreen,
  });

  useEffect(() => {
    if (!autoRotate) return undefined;
    // 손으로 넘긴 뒤에도 그 광고를 5초 동안 보여 주도록 광고가 바뀔 때마다 다시 잰다
    const timer = setTimeout(() => setIndex(nextAdIndex(current, count, 1)), AD_ROTATE_MS);
    return () => clearTimeout(timer);
  }, [autoRotate, current, count]);

  if (count === 0) return null;
  const rolling = count > 1;

  return (
    <section
      ref={ref}
      aria-label="광고"
      aria-roledescription={rolling ? '돌아가며 보이는 광고' : undefined}
      data-ad-banner
      className={cn('relative aspect-[3/1] w-full overflow-hidden rounded-xl bg-muted', className)}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => setFocused(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false);
      }}
    >
      <div aria-live={rolling && !autoRotate ? 'polite' : 'off'} className="absolute inset-0">
        {ads.map((ad, position) => {
          const shown = position === current;
          return (
            <a
              key={ad.id}
              href={ad.clickHref}
              target="_blank"
              rel="noopener noreferrer sponsored"
              inert={!shown}
              // 그림이 안 열려 빈 칸이 되어도(#1056) 무슨 광고인지 읽을 수 있게 늘 적는다
              aria-label={rolling ? `${ad.title} (${adPositionLabel(position, count)})` : ad.title}
              className={cn(
                'absolute inset-0 transition-opacity duration-500 motion-reduce:transition-none',
                shown ? 'opacity-100' : 'pointer-events-none opacity-0',
              )}
            >
              <PhotoImage
                src={ad.imageUrl}
                alt={ad.title}
                sizes={sizes}
                loading={position === 0 ? loading : 'lazy'}
                className="object-cover"
              />
            </a>
          );
        })}
      </div>
      <span className="pointer-events-none absolute top-2 left-2 rounded-md bg-background/85 px-1.5 py-0.5 text-xs font-medium text-foreground">
        광고
      </span>
      {rolling ? (
        <div className="absolute right-2 bottom-2 flex items-center gap-0.5 rounded-full bg-background/85 px-0.5 text-xs text-foreground">
          <Button
            variant="ghost"
            size="icon-xs"
            className="rounded-full"
            aria-label="이전 광고"
            onClick={() => setIndex(nextAdIndex(current, count, -1))}
          >
            <ChevronLeft />
          </Button>
          <span className="min-w-8 text-center tabular-nums">
            {adPositionLabel(current, count)}
          </span>
          <Button
            variant="ghost"
            size="icon-xs"
            className="rounded-full"
            aria-label="다음 광고"
            onClick={() => setIndex(nextAdIndex(current, count, 1))}
          >
            <ChevronRight />
          </Button>
        </div>
      ) : null}
    </section>
  );
}
