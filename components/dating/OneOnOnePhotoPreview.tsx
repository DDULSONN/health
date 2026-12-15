"use client";

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";

type Props = { src: string; alt: string; className: string; children: ReactNode };

export default function OneOnOnePhotoPreview({ src, alt, className, children }: Props) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const entry = useRef<{ marker: string; href: string; closing: boolean } | null>(null);

  function enlarge() {
    if (open || !src) return;
    // Keep Next's route state and URL intact. Never put the signed photo URL in history.
    const marker = `photo-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    try {
      window.history.pushState({ ...window.history.state, gymtoolsPhoto: marker }, "");
      entry.current = { marker, href: window.location.href, closing: false };
    } catch {
      // Some embedded browsers restrict pushState. The native dialog can still close.
      entry.current = null;
    }
    setOpen(true);
  }

  function dismiss() {
    const current = entry.current;
    if (current?.closing) return;
    if (current && window.history.state?.gymtoolsPhoto === current.marker && window.location.href === current.href) {
      // Android can deliver a dialog cancel instead of a popstate. Consume only our entry.
      current.closing = true;
      window.history.back();
      return;
    }
    entry.current = null;
    setOpen(false);
  }

  useLayoutEffect(() => {
    const element = dialog.current;
    if (!open || !element) return;
    const opener = trigger.current;
    const overflow = document.body.style.overflow;
    const onBack = () => {
      entry.current = null;
      setOpen(false);
    };
    window.addEventListener("popstate", onBack);
    document.body.style.overflow = "hidden";
    element.showModal();
    return () => {
      window.removeEventListener("popstate", onBack);
      document.body.style.overflow = overflow;
      element.close();
      opener?.focus({ preventScroll: true });
    };
  }, [open]);

  return <>
    <button ref={trigger} type="button" className={className} disabled={!src}
      aria-label={src ? `${alt} 크게 보기` : "사진 없음"} aria-haspopup="dialog" onClick={enlarge}>
      {children}
    </button>
    {open ? (
      <dialog ref={dialog} aria-label={alt}
        className="fixed inset-0 m-auto h-dvh max-h-none w-full max-w-none overflow-hidden overscroll-contain bg-black/90 p-0 text-white backdrop:bg-transparent open:flex open:items-center open:justify-center"
        onCancel={event => { event.preventDefault(); dismiss(); }}
        onClick={event => { if (event.target === event.currentTarget) dismiss(); }}>
        <button type="button" aria-label="사진 닫기" onClick={dismiss}
          className="absolute right-3 top-[calc(env(safe-area-inset-top)+0.75rem)] flex h-11 w-11 items-center justify-center rounded-full border border-white/40 bg-black/60 text-2xl text-white">
          <span aria-hidden="true">×</span>
        </button>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={src} alt={alt} referrerPolicy="no-referrer" className="max-h-full max-w-full object-contain" />
      </dialog>
    ) : null}
  </>;
}
