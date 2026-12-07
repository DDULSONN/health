"use client";

import { useCallback, useState } from "react";

type OpenCardImageProps = {
  src: string;
  // Only a second URL already returned by the card API may be used here.
  alternateSrc?: string;
  className: string;
  loading?: "eager" | "lazy";
  showUnavailable?: boolean;
};

export default function OpenCardImage(props: OpenCardImageProps) {
  // A refreshed API URL must not inherit a failed or loaded state.
  return <OpenCardImageAttempt key={JSON.stringify([props.src, props.alternateSrc])} {...props} />;
}

function OpenCardImageAttempt({ src, alternateSrc, className, loading, showUnavailable }: OpenCardImageProps) {
  const [primaryFailed, setPrimaryFailed] = useState(false);
  const [alternateFailed, setAlternateFailed] = useState(false);
  const [loadedSource, setLoadedSource] = useState<string | undefined>();
  const activeSrc = primaryFailed ? alternateSrc !== src ? alternateSrc : undefined : src;
  const markLoaded = useCallback(() => setLoadedSource(activeSrc), [activeSrc]);
  const markFailed = useCallback(() => {
    if (activeSrc === src) setPrimaryFailed(true);
    else setAlternateFailed(true);
  }, [activeSrc, src]);
  const handleComplete = useCallback((image: HTMLImageElement | null) => {
    // Cached success/errors can arrive before hydration attaches event handlers.
    if (image?.complete) {
      if (image.naturalWidth > 0) markLoaded();
      else markFailed();
    }
  }, [markFailed, markLoaded]);

  if (!activeSrc || alternateFailed) {
    return showUnavailable
      ? <span data-open-card-photo-unavailable className="px-2 text-center text-xs text-neutral-500">사진을 불러오지 못했어요</span>
      : <span data-open-card-photo-unavailable aria-hidden="true" />;
  }

  // Keep native broken-image icons invisible while loading, including in Safari.
  // Auth and blur are decided by the card API and proxy, never by the client.
  // eslint-disable-next-line @next/next/no-img-element
  return <img key={activeSrc} ref={handleComplete} data-open-card-photo src={activeSrc} alt=""
    loading={loading} decoding="async" onLoad={markLoaded} onError={markFailed}
    className={className} style={{ visibility: loadedSource === activeSrc ? "visible" : "hidden" }} />;
}
