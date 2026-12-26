"use client";

import Link from "next/link";
import { friendReturnPath } from "@/lib/friend-recommendation";
import SignupProgress from "@/components/dating/SignupProgress";
import { readOnboardingUser } from "@/lib/onboarding-user";
import { recordGrowthProfileCreated } from "@/lib/growth-analytics";
import { DATING_PHOTO_ACCEPT, HEIC_HELP, PHOTO_PROCESSING_MESSAGE } from "@/lib/dating-photo-preparation";
import { useDatingPhotoPreparation } from "@/lib/use-dating-photo-preparation";
import { DatingPhotoUploadError, uploadDatingPhoto } from "@/lib/dating-photo-upload";
import PhotoPreparationStatus from "@/components/dating/PhotoPreparationStatus";
import { getMaxDatingBirthYear } from "@/lib/dating-age";
import NextImage from "next/image";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import DatingAdultNotice from "@/components/DatingAdultNotice";
import { normalizeNickname } from "@/lib/nickname";
import { createClient } from "@/lib/supabase/client";
import { type DatingDraft, type DraftFields } from "@/lib/dating-onboarding-draft";
import { onboardingEntry, onboardingEntryHref, onboardingTargets, openCardPrefill, pickOwnOpenCard, type OnboardingEntry } from "@/lib/dating-onboarding-entry";
import { importOwnOpenCardPhoto } from "@/lib/dating-open-card-photo-import";
import { useDatingOnboardingDraft } from "@/lib/use-dating-onboarding-draft";
import { onboardingFieldId, validateOnboardingStep, type OnboardingField, type OnboardingErrors } from "@/lib/dating-onboarding-validation";
import { trackOnboardingEvent } from "@/lib/onboarding-analytics";
import GuidedIntroductionField from "@/components/dating/GuidedIntroductionField";
import ProfileSentencePicker from "@/components/dating/ProfileSentencePicker";
import DatingProfilePreview from "@/components/dating/DatingProfilePreview";
import { PROFILE_STAGE_EVENTS, VALIDATION_STAGE_EVENTS, type OnboardingEvent } from "@/lib/onboarding-funnel";

type TargetKey = "open" | "oneOnOne";
type Sex = "male" | "female";
type Smoking = "non_smoker" | "occasional" | "smoker";

type OneOnOneWriteStatus = {
  loggedIn?: boolean;
  isAdmin?: boolean;
  phoneVerified?: boolean;
  canWrite?: boolean;
  writeStatus?: "approved" | "paused";
  activeRequestStatus?: "submitted" | "reviewing" | "approved" | null;
  reason?: string | null;
};

type OpenCardItem = {
  id?: string;
  status?: "pending" | "public" | "hidden" | "expired";
};

type OpenPhotoAssets = {
  rawPaths: string[];
  blurPaths: string[];
  blurThumbPath: string;
};

const STEP_LABELS = ["기본 정보", "소개", "생활 정보", "사진", "확인"] as const;
const REVIEW_STEP = STEP_LABELS.length - 1;
const QUICK_FIELDS = ["sex", "name", "birthYear", "heightCm", "job", "region", "introText", "strengthsText", "preferredPartnerText"] as const;
const SMOKING_OPTIONS = [["non_smoker", "비흡연"], ["occasional", "가끔"], ["smoker", "흡연"]] as const;
const WORKOUT_OPTIONS = [["none", "안함"], ["1_2", "주 1-2회"], ["3_4", "주 3-4회"], ["5_plus", "주 5회+"]] as const;
const PHOTO_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const PHOTO_EXTENSIONS = new Set(["jpg", "jpeg", "png", "webp"]);
const PHOTO_MAX_BYTES = 10 * 1024 * 1024;
const MAX_ADULT_BIRTH_YEAR = getMaxDatingBirthYear();
const ONE_ON_ONE_CANDIDATES_HREF = "/community/dating/cards?tab=one_on_one&from=onboarding";
const INSTANT_OPEN_CARD_HREF = "/dating/paid?apply=1&source=open_card";

function normalizeInstagramId(value: string) {
  return value.trim().replace(/^@+/, "").replace(/\s+/g, "").slice(0, 30);
}

function getExtension(name: string) {
  const index = name.toLowerCase().lastIndexOf(".");
  return index >= 0 ? name.toLowerCase().slice(index + 1) : "";
}

function photoError(file: File) {
  const type = file.type.toLowerCase();
  const extension = getExtension(file.name);
  if (type === "image/heic" || type === "image/heif" || extension === "heic" || extension === "heif") {
    return "HEIC 사진은 지원하지 않아요. 사진을 캡처한 뒤 다시 선택해 주세요.";
  }
  if (file.size > PHOTO_MAX_BYTES) return "사진은 장당 10MB 이하만 선택할 수 있어요.";
  if (!PHOTO_TYPES.has(type) && !PHOTO_EXTENSIONS.has(extension)) return "JPG, PNG, WebP 사진만 선택할 수 있어요.";
  return "";
}

async function imageFileFromCanvas(source: File, options: { blur?: boolean; webp?: boolean }) {
  const imageUrl = URL.createObjectURL(source);
  try {
    const image = await new Promise<HTMLImageElement>((resolve, reject) => {
      const element = new Image();
      element.onload = () => resolve(element);
      element.onerror = () => reject(new Error("사진을 읽지 못했습니다."));
      element.src = imageUrl;
    });
    const maxEdge = options.blur ? 960 : 1200;
    const scale = Math.min(1, maxEdge / Math.max(image.width, image.height));
    const width = Math.max(1, Math.round(image.width * scale));
    const height = Math.max(1, Math.round(image.height * scale));
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error("사진 처리 기능을 사용할 수 없습니다.");
    if (options.blur) context.filter = "blur(9px)";
    context.drawImage(image, 0, 0, width, height);
    context.filter = "none";
    const mimeType = options.webp ? "image/webp" : "image/jpeg";
    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((result) => (result ? resolve(result) : reject(new Error("사진 변환에 실패했습니다."))), mimeType, options.webp ? 0.78 : 0.82);
    });
    return new File([blob], options.webp ? "lite.webp" : "blur.jpg", { type: mimeType });
  } finally {
    URL.revokeObjectURL(imageUrl);
  }
}

async function fetchWithTimeout(input: RequestInfo | URL, init: RequestInit, timeoutMs = 45000) {
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } finally {
    window.clearTimeout(timer);
  }
}

async function responseError(response: Response, fallback: string) {
  const body = (await response.json().catch(() => ({}))) as { error?: string; message?: string };
  const message = body.error ?? body.message ?? fallback;
  if (message === "Phone verification is required.") return "휴대폰 인증 후 1:1 신청서를 등록할 수 있어요.";
  if (message.includes("active request")) return "이미 진행 중인 1:1 신청서가 있어요.";
  if (message === "Writing is paused.") return "현재 1:1 신청서 작성이 잠시 중단되어 있어요.";
  if (message.includes("Exactly two photos")) return "사진 두 장을 모두 다시 확인해 주세요.";
  return message;
}

function koreanAgeFromBirthYear(birthYear: number) {
  return new Date().getFullYear() - birthYear + 1;
}

export default function DatingOnboardingPage() {
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);
  const [checking, setChecking] = useState(true);
  const [checkFailed, setCheckFailed] = useState(false);
  const [checkAttempt, setCheckAttempt] = useState(0);
  const [step, setStep] = useState(0);
  const [targets, setTargets] = useState<Record<TargetKey, boolean>>({ open: false, oneOnOne: true });
  const [available, setAvailable] = useState<Record<TargetKey, boolean>>({ open: false, oneOnOne: false });
  const [availabilityNote, setAvailabilityNote] = useState<Record<TargetKey, string>>({ open: "", oneOnOne: "" });

  const [sex, setSex] = useState<Sex | null>(null);
  const [nickname, setNickname] = useState("");
  const [nicknameSaved, setNicknameSaved] = useState(false);
  const [name, setName] = useState("");
  const [birthYear, setBirthYear] = useState("");
  const [heightCm, setHeightCm] = useState("");
  const [job, setJob] = useState("");
  const [region, setRegion] = useState("");
  const [introText, setIntroText] = useState("");
  const [strengthsText, setStrengthsText] = useState("");
  const [preferredPartnerText, setPreferredPartnerText] = useState("");
  const [smoking, setSmoking] = useState<Smoking>("non_smoker");
  const [workoutFrequency, setWorkoutFrequency] = useState("");
  const [trainingYears, setTrainingYears] = useState("");
  const [instagramId, setInstagramId] = useState("");
  const [total3Lift, setTotal3Lift] = useState("");
  const [photoVisibility, setPhotoVisibility] = useState<"blur" | "public">("blur");
  const [photos, setPhotos] = useState<(File | null)[]>([null, null]);
  const [previewUrls, setPreviewUrls] = useState<(string | null)[]>([null, null]);

  const [consentFakeInfo, setConsentFakeInfo] = useState(false);
  const [consentNoShow, setConsentNoShow] = useState(false);
  const [consentFee, setConsentFee] = useState(false);
  const [consentPrivacy, setConsentPrivacy] = useState(false);
  const [consentNoDirectContact, setConsentNoDirectContact] = useState(false);
  const [consentOpenCard, setConsentOpenCard] = useState(false);

  const [openAssets, setOpenAssets] = useState<OpenPhotoAssets | null>(null);
  const [oneOnOnePhotoPaths, setOneOnOnePhotoPaths] = useState<string[] | null>(null);
  const [completed, setCompleted] = useState<Record<TargetKey, boolean>>({ open: false, oneOnOne: false });
  const [submitting, setSubmitting] = useState(false);
  const [progress, setProgress] = useState("");
  const [error, setError] = useState("");
  const [info, setInfo] = useState("");
  const [continueToInstantOpenCard, setContinueToInstantOpenCard] = useState(false);
  const [entry, setEntry] = useState<OnboardingEntry>("combined");
  const [hasReusableOpenCard, setHasReusableOpenCard] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importNotice, setImportNotice] = useState("");
  const [quickFields, setQuickFields] = useState<ReadonlySet<OnboardingField> | null>(null);
  const importController = useRef<AbortController | null>(null);

  const [draftUserId, setDraftUserId] = useState<string | null>(null);
  const [resumedStep, setResumedStep] = useState<number | null>(null);
  const [attemptedSteps, setAttemptedSteps] = useState<number[]>([]);
  const [focusField, setFocusField] = useState<OnboardingField | null>(null);
  const photoPreparation = useDatingPhotoPreparation(PHOTO_MAX_BYTES);
  const photoSelectionErrors = photoPreparation.errors;
  const submitLock = useRef(false);
  const authIdentity = useRef<string | null | undefined>(undefined);
  const authVersion = useRef(0);
  const fields: DraftFields = {
    sex, nickname, name, birthYear, heightCm, job, region, introText, strengthsText,
    preferredPartnerText, smoking, workoutFrequency, trainingYears, instagramId, total3Lift, photoVisibility,
  };
  const selectedTargets = (Object.keys(targets) as TargetKey[]).filter((key) => targets[key] && (available[key] || completed[key]));
  const allSelectedDone = selectedTargets.length > 0 && selectedTargets.every((key) => completed[key]);
  const draft = useDatingOnboardingDraft(draftUserId, { step, targets, fields },
    !checking && !allSelectedDone && (available.open || available.oneOnOne), (saved) => {
      const selected = onboardingTargets(entry, available, saved.targets);
      // A different entry point can change the intended audience. Ask before copying.
      if (selected.open !== saved.targets.open || selected.oneOnOne !== saved.targets.oneOnOne ||
          saved.userId !== draftUserId ||
          (authIdentity.current !== undefined && authIdentity.current !== draftUserId)) return false;
      restoreFields(saved);
      return true;
    });
  const finishDraft = draft.finish;

  useEffect(() => () => {
    importController.current?.abort();
    importController.current = null;
  }, []);

  useEffect(() => {
    if (!checking && !checkFailed && draft.ready && !draft.pendingDraft && !allSelectedDone &&
        (available.open || available.oneOnOne)) {
      trackOnboardingEvent(draftUserId, PROFILE_STAGE_EVENTS[step]);
    }
  }, [checking, checkFailed, draft.ready, draft.pendingDraft, allSelectedDone, available.open, available.oneOnOne, draftUserId, step]);

  useEffect(() => {
    const { data } = supabase.auth.onAuthStateChange((_event, session) => {
      const next = session?.user.id ?? null;
      if (authIdentity.current !== undefined && authIdentity.current !== next) {
        authVersion.current += 1;
        importController.current?.abort();
        importController.current = null;
        finishDraft();
        setChecking(true);
        window.location.reload();
      }
      authIdentity.current = next;
    });
    return () => data.subscription.unsubscribe();
  }, [supabase, finishDraft]);

  useEffect(() => {
    if (!focusField) return;
    const frame = window.requestAnimationFrame(() => {
      const field = document.getElementById(onboardingFieldId(focusField));
      field?.focus({ preventScroll: true });
      field?.scrollIntoView({ block: "center", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
      setFocusField(null);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [focusField, step]);

  function restoreFields(saved: DatingDraft) {
    const f = saved.fields;
    setSex(f.sex);
    if (!nicknameSaved) setNickname(f.nickname);
    setName(f.name); setBirthYear(f.birthYear); setHeightCm(f.heightCm);
    setJob(f.job); setRegion(f.region); setIntroText(f.introText);
    setStrengthsText(f.strengthsText); setPreferredPartnerText(f.preferredPartnerText);
    setSmoking(f.smoking); setWorkoutFrequency(f.workoutFrequency);
    setTrainingYears(f.trainingYears); setInstagramId(f.instagramId);
    setTotal3Lift(f.total3Lift); setPhotoVisibility(f.photoVisibility);
    const selected = onboardingTargets(entry, available, saved.targets);
    setTargets(selected);
    const resumeAt = selected.oneOnOne && !saved.targets.oneOnOne ? 0
      : selected.open && !saved.targets.open ? Math.min(2, saved.step) : saved.step;
    setStep(resumeAt);
    setResumedStep(resumeAt);
  }

  const resumeDraft = () => {
    if (!draft.pendingDraft) return;
    restoreFields(draft.pendingDraft);
    draft.resumed();
  };

  useEffect(() => {
    const urls = photos.map((file) => (file ? URL.createObjectURL(file) : null));
    setPreviewUrls(urls);
    return () => urls.forEach((url) => url && URL.revokeObjectURL(url));
  }, [photos]);

  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    const version = authVersion.current;
    setChecking(true);
    setCheckFailed(false);
    setError("");
    (async () => {
      const nextEntry = onboardingEntry(window.location.search);
      const wantsInstantOpenCard = nextEntry === "instant_open_card";
      const shareReturn = friendReturnPath(new URLSearchParams(window.location.search).get("share_return"));
      const entryPath = onboardingEntryHref(nextEntry);
      const onboardingPath = shareReturn && !wantsInstantOpenCard ? `${entryPath}${entryPath.includes("?") ? "&" : "?"}share_return=${encodeURIComponent(shareReturn)}` : entryPath;
      setEntry(nextEntry);
      setContinueToInstantOpenCard(wantsInstantOpenCard);
      try {
        const user = await readOnboardingUser(supabase.auth, { signal: controller.signal });
        if (!active || version !== authVersion.current) return;
        if (!user) {
          router.replace(`/login?redirect=${encodeURIComponent(onboardingPath)}`);
          return;
        }
        const [oneResponse, openResponse, writeResponse, profileResponse] = await Promise.all([
          fetch("/api/dating/1on1/write-status", { cache: "no-store" }),
          fetch("/api/dating/cards/my", { cache: "no-store" }),
          fetch("/api/dating/cards/write-enabled", { cache: "no-store" }),
          fetch("/api/mypage/summary?profileOnly=1", { cache: "no-store" }),
        ]);
        if (!oneResponse.ok || !openResponse.ok || !writeResponse.ok || !profileResponse.ok) {
          throw new Error("등록 가능 상태를 불러오지 못했습니다.");
        }
        const one = (await oneResponse.json().catch(() => ({}))) as OneOnOneWriteStatus;
        const open = (await openResponse.json().catch(() => ({}))) as { items?: OpenCardItem[] };
        const write = (await writeResponse.json().catch(() => ({}))) as { enabled?: boolean };
        const profile = (await profileResponse.json().catch(() => ({}))) as { profile?: { nickname?: string | null } };
        if (!active || version !== authVersion.current) return;
        if (!one.phoneVerified) {
          router.replace(`/phone-verification?next=${encodeURIComponent(onboardingPath)}`);
          return;
        }

        const hasActiveOpen = (open.items ?? []).some((item) => item.status === "pending" || item.status === "public");
        if (wantsInstantOpenCard && hasActiveOpen) {
          router.replace(INSTANT_OPEN_CARD_HREF);
          return;
        }
        const openAvailable = write.enabled !== false && !hasActiveOpen;
        const oneAvailable = one.canWrite === true;
        const profileNickname = normalizeNickname(String(profile.profile?.nickname ?? ""));
        const metadataNickname = normalizeNickname(String((user.user_metadata as { nickname?: unknown } | null)?.nickname ?? ""));
        setDraftUserId(user.id);
        setNickname(profileNickname || metadataNickname);
        setNicknameSaved(Boolean(profileNickname || metadataNickname));
        setAvailable({ open: openAvailable, oneOnOne: oneAvailable });
        setTargets(onboardingTargets(nextEntry, { open: openAvailable, oneOnOne: oneAvailable }));
        setHasReusableOpenCard(Boolean(pickOwnOpenCard(open.items, user.id)));
        setCompleted({ open: hasActiveOpen, oneOnOne: Boolean(one.activeRequestStatus) });
        setAvailabilityNote({
          open: hasActiveOpen ? "이미 등록된 오픈카드가 있어요." : write.enabled === false ? "현재 오픈카드 작성이 중단되어 있어요." : "",
          oneOnOne: one.activeRequestStatus
            ? "이미 진행 중인 1:1 신청서가 있어요."
            : one.writeStatus !== "approved"
              ? "현재 1:1 신청서 작성이 중단되어 있어요."
              : "",
        });
        setChecking(false);
      } catch {
        if (active && version === authVersion.current) {
          setCheckFailed(true);
          setError("등록 가능 상태를 불러오지 못했습니다. 입력했던 내용은 변경하지 않았어요. 다시 시도해 주세요.");
          setChecking(false);
        }
      }
    })();
    return () => {
      active = false;
      controller.abort();
    };
  }, [router, supabase, checkAttempt]);

  const importOpenCard = async () => {
    if (!draftUserId || importController.current || submitting || checking || !draft.ready || draft.pendingDraft ||
        !targets.oneOnOne || !available.oneOnOne || completed.oneOnOne || photoPreparation.isProcessing()) return;
    const controller = new AbortController();
    importController.current = controller;
    const version = authVersion.current;
    const isCurrent = () => importController.current === controller && authVersion.current === version;
    const timer = window.setTimeout(() => controller.abort(), 20000);
    setImporting(true);
    setImportNotice("");
    try {
      // Refresh the owner-only response when explicitly requested, never on every render.
      const response = await fetch("/api/dating/cards/my", { cache: "no-store", credentials: "same-origin", redirect: "error", signal: controller.signal });
      if (!response.ok) throw new Error("오픈카드를 불러오지 못했어요. 다시 시도하거나 직접 작성해 주세요.");
      const body = await response.json().catch(() => null) as { items?: unknown } | null;
      const card = pickOwnOpenCard(body?.items, draftUserId);
      if (!card) throw new Error("가져올 본인 오픈카드가 없어요. 직접 작성해 주세요.");
      if (!isCurrent() || controller.signal.aborted) return;
      const values = openCardPrefill(card);
      // Preserve typed/restored fields. Names, ages, contacts and consents are not guessed.
      setSex(current => current ?? values.sex ?? null);
      setHeightCm(current => current.trim() ? current : values.heightCm ?? "");
      setJob(current => current.trim() ? current : values.job ?? "");
      setRegion(current => current.trim() ? current : values.region ?? "");
      setStrengthsText(current => current.trim() ? current : values.strengthsText ?? "");
      setPreferredPartnerText(current => current.trim() ? current : values.preferredPartnerText ?? "");
      const urls = Array.isArray(card.photo_preview_urls) ? card.photo_preview_urls : [];
      const imported = await Promise.all([0, 1].map(async slot => {
        if (photos[slot]) return null;
        try { return await importOwnOpenCardPhoto(urls[slot], draftUserId, slot, PHOTO_MAX_BYTES, controller.signal); }
        catch { return null; }
      }));
      if (!isCurrent()) return;
      if (controller.signal.aborted) throw new Error("사진 가져오기가 중단됐어요. 가져온 글은 유지되며 사진은 직접 선택할 수 있어요.");
      if (imported.some(Boolean)) {
        imported.forEach((file, slot) => { if (file) photoPreparation.cancel(slot); });
        setPhotos(current => current.map((file, slot) => file ?? imported[slot]));
        setOpenAssets(null);
        setOneOnOnePhotoPaths(null);
      }
      const missing = [0, 1].filter(slot => !photos[slot] && !imported[slot]).length;
      if (!targets.open && !continueToInstantOpenCard) {
        // Snapshot the completed fields once. Never collapse an input while its owner is typing.
        const invalid = { ...validateStep(0), ...validateStep(1) };
        setQuickFields(new Set(QUICK_FIELDS.filter(key => fields[key]?.trim() ? !invalid[key] : Boolean(values[key]))));
        setStep(0);
        setInfo("");
        setImportNotice(missing
          ? `오픈카드 내용을 가져왔어요. 사진 ${missing}장은 아래에서 직접 선택해 주세요.`
          : "오픈카드 내용을 가져왔어요. 이미 작성한 내용은 그대로 뒀어요.");
        return;
      }
      setImportNotice(missing
        ? `오픈카드 내용을 가져왔어요. 사진 ${missing}장은 가져오지 못했으니 사진 단계에서 직접 선택해 주세요. 기존 오픈카드는 그대로 유지돼요.`
        : "오픈카드 내용을 가져왔어요. 이름·출생연도·자기소개와 나머지 항목을 확인해 주세요. 기존 오픈카드는 그대로 유지돼요.");
    } catch (reason) {
      if (isCurrent()) setImportNotice(controller.signal.aborted
        ? "가져오기가 중단됐어요. 입력한 내용은 유지되며 직접 작성을 계속할 수 있어요."
        : reason instanceof Error ? reason.message : "가져오지 못했어요. 직접 작성해 주세요.");
    } finally {
      window.clearTimeout(timer);
      if (isCurrent()) { importController.current = null; setImporting(false); }
    }
  };

  const validateStep = (targetStep: number): OnboardingErrors => validateOnboardingStep(targetStep, {
    fields, targets, selectedCount: selectedTargets.length, nicknameSaved, maxBirthYear: MAX_ADULT_BIRTH_YEAR,
    photos: photos.map((file, index) => photoSelectionErrors[index] || (file ? photoError(file) : `사진 ${index + 1}을 선택해 주세요.`)),
    consents: { consentOpenCard, consentFakeInfo, consentNoShow, consentFee, consentPrivacy, consentNoDirectContact },
  });
  const fieldErrors = attemptedSteps.includes(step) ? validateStep(step) : {};
  // Keep persisted step numbers stable. Older lifestyle drafts can still open on step 2.
  const shortPath = targets.oneOnOne && !targets.open && step !== 2;
  const visibleSteps = shortPath ? [0, 1, 3, 4] : [0, 1, 2, 3, 4];
  const position = visibleSteps.indexOf(step);
  const fieldProps = (field: OnboardingField) => ({ id: onboardingFieldId(field), error: fieldErrors[field] });
  const showStepErrors = (targetStep: number, errors: OnboardingErrors) => {
    trackOnboardingEvent(draftUserId, VALIDATION_STAGE_EVENTS[targetStep]);
    setAttemptedSteps((current) => current.includes(targetStep) ? current : [...current, targetStep]);
    setStep(targetStep);
    setError("");
    setFocusField(Object.keys(errors)[0] as OnboardingField);
  };
  const moveNext = () => {
    if (importController.current) return;
    const errors = validateStep(step);
    if (Object.keys(errors).length) { showStepErrors(step, errors); return; }
    setError("");
    setStep(visibleSteps[position + 1] ?? REVIEW_STEP);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const uploadOpenCardPhotos = async (files: File[]): Promise<OpenPhotoAssets> => {
    const rawPaths: string[] = [];
    const blurPaths: string[] = [];
    for (let index = 0; index < files.length; index += 1) {
      const file = files[index];
      const assetId = crypto.randomUUID();
      setProgress(`오픈카드 사진 ${index + 1}/2 처리 중`);

      const rawForm = new FormData();
      rawForm.append("file", file);
      rawForm.append("kind", "raw");
      rawForm.append("asset_id", assetId);
      rawForm.append("index", String(index));
      rawPaths[index] = await uploadDatingPhoto("/api/dating/cards/upload-card", rawForm, "open_raw");

      const [liteFile, blurFile] = await Promise.all([
        imageFileFromCanvas(file, { webp: true }),
        imageFileFromCanvas(file, { blur: true }),
      ]);
      const liteForm = new FormData();
      liteForm.append("file", liteFile);
      liteForm.append("kind", "lite");
      liteForm.append("asset_id", assetId);
      liteForm.append("index", String(index));
      await uploadDatingPhoto("/api/dating/cards/upload-card", liteForm, "open_lite");

      const blurForm = new FormData();
      blurForm.append("file", blurFile);
      blurForm.append("kind", "blur");
      blurForm.append("index", String(index));
      blurPaths[index] = await uploadDatingPhoto("/api/dating/cards/upload-card", blurForm, "open_blur");
    }
    return { rawPaths, blurPaths, blurThumbPath: blurPaths[0] };
  };

  const uploadOneOnOnePhotos = async (files: File[]) => {
    const paths: string[] = [];
    for (let index = 0; index < files.length; index += 1) {
      setProgress(`1:1 사진 ${index + 1}/2 처리 중`);
      const form = new FormData();
      form.append("file", files[index]);
      paths[index] = await uploadDatingPhoto("/api/dating/1on1/upload", form, "one_on_one");
    }
    return paths;
  };

  const submit = async () => {
    if (importController.current) return;
    if (photoPreparation.isProcessing()) { setError(PHOTO_PROCESSING_MESSAGE); return; }
    if (submitLock.current || checking || !draft.ready || draft.pendingDraft || allSelectedDone) return;
    for (let index = 0; index < STEP_LABELS.length; index += 1) {
      const errors = validateStep(index);
      if (Object.keys(errors).length) { showStepErrors(index, errors); return; }
    }
    submitLock.current = true;
    trackOnboardingEvent(draftUserId, "submit_started");
    let failureStage: OnboardingEvent = "submit_failed";
    const selectedFiles = photos.filter((file): file is File => Boolean(file));
    setSubmitting(true);
    setError("");
    setInfo("");
    const failures: string[] = [];
    const successes: string[] = [];

    try {
      if (!nicknameSaved) {
        setProgress("닉네임 저장 중");
        const nicknameResponse = await fetchWithTimeout("/api/mypage/profile", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ nickname: normalizeNickname(nickname) }),
        });
        if (!nicknameResponse.ok) {
          throw new Error(await responseError(nicknameResponse, "닉네임 저장에 실패했습니다."));
        }
        setNicknameSaved(true);
      }

      let nextOpenAssets = openAssets;
      let nextOneOnOnePaths = oneOnOnePhotoPaths;
      failureStage = "upload_failed";
      if (targets.open && !completed.open && !nextOpenAssets) {
        nextOpenAssets = await uploadOpenCardPhotos(selectedFiles);
        setOpenAssets(nextOpenAssets);
      }
      if (targets.oneOnOne && !completed.oneOnOne && !nextOneOnOnePaths) {
        nextOneOnOnePaths = await uploadOneOnOnePhotos(selectedFiles);
        setOneOnOnePhotoPaths(nextOneOnOnePaths);
      }

      failureStage = "submit_failed";
      if (targets.open && !completed.open && nextOpenAssets) {
        setProgress("오픈카드 등록 중");
        try {
          const response = await fetchWithTimeout("/api/dating/cards/my", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              sex,
              age: koreanAgeFromBirthYear(Number(birthYear)),
              region: region.trim(),
              height_cm: Number(heightCm),
              job: job.trim(),
              training_years: trainingYears ? Number(trainingYears) : null,
              ideal_type: preferredPartnerText.trim(),
              strengths_text: strengthsText.trim(),
              photo_visibility: photoVisibility,
              instagram_id: normalizeInstagramId(instagramId),
              photo_paths: nextOpenAssets.rawPaths,
              blur_thumb_path: nextOpenAssets.blurThumbPath,
              blur_paths: nextOpenAssets.blurPaths,
              total_3lift: total3Lift ? Number(total3Lift) : null,
            }),
          });
          if (!response.ok) throw new Error(await responseError(response, "오픈카드 등록에 실패했습니다."));
          setCompleted((current) => ({ ...current, open: true }));
          recordGrowthProfileCreated("open_card", draftUserId ?? undefined);
          successes.push("오픈카드");
        } catch (openError) {
          trackOnboardingEvent(draftUserId, "submit_failed");
          failures.push(`오픈카드: ${openError instanceof Error ? openError.message : "등록 실패"}`);
        }
      }

      if (targets.oneOnOne && !completed.oneOnOne && nextOneOnOnePaths) {
        setProgress("1:1 신청서 등록 중");
        try {
          const response = await fetchWithTimeout("/api/dating/1on1/cards", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              sex,
              name: name.trim(),
              birth_year: Number(birthYear),
              height_cm: Number(heightCm),
              job: job.trim(),
              region: region.trim(),
              intro_text: introText.trim(),
              strengths_text: strengthsText.trim(),
              preferred_partner_text: preferredPartnerText.trim(),
              smoking,
              workout_frequency: workoutFrequency || null,
              photo_paths: nextOneOnOnePaths,
              consent_fake_info: consentFakeInfo,
              consent_no_show: consentNoShow,
              consent_fee: consentFee,
              consent_privacy: consentPrivacy,
              consent_no_direct_contact: consentNoDirectContact,
            }),
          });
          if (!response.ok) throw new Error(await responseError(response, "1:1 신청서 등록에 실패했습니다."));
          setCompleted((current) => ({ ...current, oneOnOne: true }));
          recordGrowthProfileCreated("one_on_one", draftUserId ?? undefined);
          successes.push("1:1 신청서");
        } catch (oneError) {
          trackOnboardingEvent(draftUserId, "submit_failed");
          failures.push(`1:1 신청서: ${oneError instanceof Error ? oneError.message : "등록 실패"}`);
        }
      }

      if (successes.length > 0 && failures.length === 0) finishDraft();
      if (successes.length > 0) setInfo(`${successes.join(" · ")} 등록을 완료했습니다.`);
      if (failures.length > 0) setError(`${failures.join("\n")} 성공한 등록은 유지되며 실패한 항목만 다시 시도할 수 있어요.`);
      if (continueToInstantOpenCard && successes.includes("오픈카드") && failures.length === 0) {
        setInfo("오픈카드 등록 완료! 결제 내용을 확인해 주세요.");
        setProgress("결제 화면으로 이동 중");
        await new Promise<void>((resolve) => window.setTimeout(resolve, 450));
        router.replace(INSTANT_OPEN_CARD_HREF);
      } else if (successes.includes("1:1 신청서") && failures.length === 0) {
        setInfo(`${successes.join(" · ")} 등록 완료! 지금 추천 후보를 확인할 수 있어요.`);
        setProgress("추천 후보 불러오는 중");
        await new Promise<void>((resolve) => window.setTimeout(resolve, 650));
        router.replace(friendReturnPath(new URLSearchParams(window.location.search).get("share_return")) ?? ONE_ON_ONE_CANDIDATES_HREF);
      }
    } catch (uploadError) {
      trackOnboardingEvent(draftUserId, failureStage, failureStage === "upload_failed"
        ? uploadError instanceof DatingPhotoUploadError ? uploadError.diagnostic : { stage: "processing", reason: "processing" }
        : undefined);
      if (uploadError instanceof DOMException && uploadError.name === "AbortError") {
        setError("사진 처리 시간이 초과되었습니다. 네트워크를 확인하고 다시 시도해 주세요.");
      } else {
        setError(uploadError instanceof Error ? uploadError.message : "사진 처리 중 오류가 발생했습니다.");
      }
    } finally {
      setProgress("");
      setSubmitting(false);
      submitLock.current = false;
    }
  };

  if (checking) {
    return <main className="mx-auto flex min-h-[70vh] max-w-lg items-center justify-center px-4"><p className="text-sm text-neutral-500">가입 정보를 확인하고 있어요...</p></main>;
  }

  if (checkFailed) {
    return (
      <main className="mx-auto min-h-[70vh] max-w-xl px-4 py-7">
        <h1 className="text-xl font-bold">등록 상태를 확인하지 못했어요</h1>
        <p role="alert" className="mt-3 text-sm leading-6 text-neutral-600">{error}</p>
        <div className="mt-5 flex gap-3">
          <button type="button" onClick={() => setCheckAttempt((value) => value + 1)} className="rounded-lg bg-neutral-950 px-4 py-3 text-sm font-bold text-white">다시 시도</button>
          <Link href="/community/dating/cards" className="rounded-lg border border-neutral-200 px-4 py-3 text-sm text-neutral-600">홈으로</Link>
        </div>
      </main>
    );
  }

  const nothingAvailable = continueToInstantOpenCard || entry === "open_card"
    ? !available.open
    : entry === "one_on_one" ? !available.oneOnOne
    : !available.open && !available.oneOnOne;
  const canChooseOneOnly = !continueToInstantOpenCard && targets.open && targets.oneOnOne &&
    available.open && available.oneOnOne && !completed.open && !completed.oneOnOne;
  const quick = quickFields !== null && targets.oneOnOne && !targets.open && !continueToInstantOpenCard;
  const quickForm = quick && step < REVIEW_STEP;
  const isFilled = (key: OnboardingField) => quickForm && quickFields?.has(key) && !fieldErrors[key];
  const compactTargets = quick || (step > 0 && step < REVIEW_STEP);
  const reviewQuickProfile = () => {
    if (importController.current || photoPreparation.isProcessing()) return;
    for (let index = 0; index < REVIEW_STEP; index++) {
      const errors = validateStep(index);
      if (Object.keys(errors).length) { showStepErrors(index, errors); return; }
    }
    setError("");
    setStep(REVIEW_STEP);
    window.scrollTo({ top: 0 });
  };
  const editQuickProfile = () => {
    setQuickFields(new Set());
    setStep(0);
    setError("");
    window.scrollTo({ top: 0 });
  };

  return (
    <main className="min-h-screen bg-neutral-50 px-4 py-6 text-neutral-950 sm:py-9">
      <div className="mx-auto max-w-xl">
        {!nothingAvailable && step === 0 && !compactTargets && resumedStep === null && <SignupProgress current={2} />}
        <div className="flex items-start justify-between gap-4">
          <div>
            <h1 className="mt-1 text-2xl font-bold tracking-tight">{entry === "one_on_one" ? "1:1 프로필 작성" : entry === "open_card" ? "오픈카드 작성" : "소개 프로필 작성"}</h1>
            {!compactTargets && !nothingAvailable && <p className="mt-2 break-keep text-sm leading-6 text-neutral-600">
              {targets.oneOnOne && targets.open ? "한 번 작성해서 1:1과 오픈카드에 함께 올려요."
                : targets.open ? "오픈카드에 올릴 소개와 사진을 준비해 주세요."
                : completed.open ? "기존 오픈카드는 그대로 두고, 1:1 프로필을 추가해요."
                : available.open ? "인스타 없이 1:1부터 시작해요. 오픈카드는 나중에 추가해도 돼요."
                : "1:1 매칭에 사용할 정보를 입력해 주세요."}
            </p>}
          </div>
          <button type="button" disabled={submitting} onClick={() => router.replace("/community/dating/cards")} className="-mr-2 flex min-h-11 shrink-0 items-center rounded-lg px-2 text-xs font-medium text-neutral-500 hover:bg-neutral-100 focus-visible:outline-2 focus-visible:outline-rose-600">나중에</button>
        </div>

        {resumedStep !== null && !allSelectedDone && !nothingAvailable && (
          <div className="mt-3 flex items-center justify-between gap-2 rounded-xl bg-rose-50 px-3 py-2 text-xs leading-5 text-neutral-700">
            <p role="status" data-draft-resumed={resumedStep}>
              <strong>{STEP_LABELS[resumedStep]} 단계부터 이어서 작성해요.</strong><br />
              사진과 필수 동의는 다시 선택해 주세요.
            </p>
            <button type="button" disabled={submitting || importing} className="min-h-11 shrink-0 underline underline-offset-4"
              onClick={() => {
                if (!window.confirm("임시저장한 내용과 지금 작성한 내용을 지우고 처음부터 다시 쓸까요?")) return;
                finishDraft();
                window.location.reload();
              }}>새로 작성</button>
          </div>
        )}
        {draft.pendingDraft && !nothingAvailable && (
          <section className="mt-4 rounded-xl border border-neutral-200 bg-white p-4" aria-label="임시저장한 프로필">
            <p className="text-sm font-bold">작성 중인 프로필이 있어요</p>
            <p className="mt-1 text-xs leading-5 text-neutral-500">등록 대상이 달라졌어요. 이전 글을 지금 선택한 프로필에 가져올까요? 사진과 필수 동의는 다시 선택해 주세요.</p>
            <div className="mt-3 flex gap-2">
              <button type="button" onClick={resumeDraft} className="rounded-lg bg-neutral-950 px-4 py-2 text-sm font-bold text-white">이어서 작성</button>
              <button type="button" onClick={draft.discard} className="rounded-lg border border-neutral-200 px-4 py-2 text-sm text-neutral-600">새로 작성</button>
            </div>
          </section>
        )}
        {!nothingAvailable && !draft.pendingDraft && (
          draft.saveStatus === "unavailable"
            ? <p className="mt-3 text-xs leading-5 text-neutral-500" role="status">이 브라우저에서는 임시저장이 안 돼요. 화면을 닫기 전에 등록을 완료해 주세요.</p>
            : <details className="mt-3 text-xs leading-5 text-neutral-500">
                <summary className="cursor-pointer">작성 중인 글은 자동 저장돼요</summary>
                <p className="mt-1">이 브라우저에 7일간 보관해요. 사진·동의는 제외되며 로그아웃하면 삭제돼요.</p>
              </details>
        )}
        {nothingAvailable && error && <p role="alert" className="mt-4 text-sm text-rose-700">{error}</p>}
        {hasReusableOpenCard && available.oneOnOne && targets.oneOnOne && !completed.oneOnOne && !nothingAvailable && !draft.pendingDraft && (step === 0 || step === 3 || (!targets.open && step < REVIEW_STEP)) && (
          <section aria-label="오픈카드 내용 가져오기" className={quickForm ? "mt-3" : "mt-4 rounded-xl border border-neutral-200 bg-white p-4"}>
            <div className="flex items-center justify-between gap-3">
              {quickForm && importNotice
                ? <p role="status" className="break-keep text-xs leading-5 text-neutral-600">{importNotice}</p>
                : <p className="break-keep text-sm font-bold leading-5 text-neutral-900">{targets.open ? "오픈카드 내용 가져오기" : "내 오픈카드로 시작"}</p>}
              {importing ? <button type="button" onClick={() => importController.current?.abort()} className="min-h-11 shrink-0 px-2 text-xs text-neutral-500 underline">취소</button>
                : <button type="button" aria-label="오픈카드 내용 가져오기" disabled={submitting || photoPreparation.busy || !draft.ready} onClick={() => void importOpenCard()} className="min-h-11 shrink-0 rounded-lg border border-neutral-300 bg-white px-3 text-xs font-semibold text-neutral-900 disabled:opacity-50">{importNotice ? "다시 가져오기" : "가져오기"}</button>}
            </div>
            {importing ? <p role="status" className="mt-1 text-xs leading-5 text-neutral-500">내용과 사진을 가져오고 있어요…</p>
              : !importNotice && <p className="mt-1 text-xs leading-5 text-neutral-500">사진·성별·지역·키·직업·강점·이상형을 빈칸에만 채워요. {targets.open ? "기존 카드는 바뀌지 않아요." : "나머지만 작성하고 확인한 뒤 등록하세요."}</p>}
            {!quickForm && importNotice && <p role="status" className="mt-2 text-xs leading-5 text-neutral-600">{importNotice}</p>}
          </section>
        )}
        <fieldset disabled={submitting || importing || Boolean(draft.pendingDraft) || !draft.ready} aria-busy={submitting || importing} className="min-w-0">
        <section id={onboardingFieldId("targets")} tabIndex={-1} aria-describedby={fieldErrors.targets ? `${onboardingFieldId("targets")}-error` : undefined} className="mt-3">
          {!(quick && completed.open) && <>
          <p className="sr-only">등록 대상 · 둘 다 선택 가능</p>
          <div className="grid grid-cols-2 gap-2">
            {(["oneOnOne", "open"] as TargetKey[]).map((key) => {
              const label = key === "open" ? "오픈카드" : "1:1 매칭";
              const done = completed[key];
              const enabled = available[key] && !done && (!continueToInstantOpenCard || key === "open");
              const selected = targets[key] && enabled;
              return (
                <button
                  key={key}
                  type="button"
                  aria-pressed={selected}
                  disabled={!enabled}
                  onClick={() => {
                    if (selected && selectedTargets.length === 1) return;
                    if (quick || (!selected && key === "oneOnOne")) setStep(0);
                    else if (!selected && key === "open" && step > 2) setStep(2);
                    if (key === "open") setConsentOpenCard(false);
                    setQuickFields(null);
                    setTargets((current) => ({ ...current, [key]: !current[key] }));
                  }}
                  className={`min-h-11 py-2 rounded-xl border px-3 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-600 ${selected ? "border-rose-300 bg-rose-50 text-rose-800" : "border-neutral-200 bg-white text-neutral-500"} disabled:border-neutral-200 disabled:bg-neutral-50 disabled:text-neutral-400`}
                >
                  <span className="flex items-center justify-between gap-1 text-sm font-semibold">{done ? `${label} 등록됨` : label}<span aria-hidden="true" className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${selected ? "border-rose-600 bg-rose-600 text-white" : "border-neutral-300 text-neutral-400"}`}><svg viewBox="0 0 16 16" fill="none" className={`h-3 w-3 ${selected || done ? "" : "invisible"}`}><path d="m4 8 2.5 2.5L12 5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg></span></span>
                  <span className={compactTargets || (!targets.open && !availabilityNote[key]) ? "sr-only" : "mt-1 block break-keep text-xs leading-5"}>{availabilityNote[key] || (key === "open" ? "공개 순서가 되면 카드 목록에 보여요" : "다른 회원에게 추천 후보로 나올 수 있어요")}</span>
                </button>
              );
            })}
          </div>
          {!compactTargets && step === REVIEW_STEP && <p className="mt-2 px-1 text-xs leading-5 text-neutral-600">프로필을 등록해도 연락처는 바로 공개되지 않아요.</p>}
          </>}
          {quick && <p className="mt-2 text-xs leading-5 text-neutral-600">1:1 추천 후보로 사진과 소개가 보여요. 기존 오픈카드는 바뀌지 않고, 연락처는 교환 전까지 공개되지 않아요.</p>}
        </section>

        <FieldError id={onboardingFieldId("targets")} error={fieldErrors.targets} />
        {nothingAvailable ? (
          <section className="mt-5 border border-neutral-200 bg-white p-5">
            <p className="text-base font-bold">
              {(continueToInstantOpenCard || entry === "open_card") && !completed.open ? "지금은 오픈카드를 등록할 수 없어요" : entry === "one_on_one" && !completed.oneOnOne ? "지금은 1:1 프로필을 등록할 수 없어요" : "이미 준비가 끝났어요"}
            </p>
            <p className="mt-2 text-sm leading-6 text-neutral-600">
              {entry === "open_card" ? availabilityNote.open : continueToInstantOpenCard && !completed.open
                ? availabilityNote.open || "오픈카드 작성이 다시 열리면 대기 없이 등록도 이어서 이용할 수 있습니다."
                : entry === "one_on_one" && !completed.oneOnOne ? availabilityNote.oneOnOne || "등록 가능 상태를 확인해 주세요."
                : completed.oneOnOne
                ? "작성한 1:1 프로필로 추천 후보를 바로 확인할 수 있습니다."
                : "등록된 카드와 진행 상태는 마이페이지에서 확인할 수 있습니다."}
            </p>
            <Link
              href={continueToInstantOpenCard ? "/community/dating/cards" : completed.oneOnOne ? ONE_ON_ONE_CANDIDATES_HREF : "/mypage?section=matching"}
              className="mt-4 inline-flex h-11 items-center bg-neutral-950 px-4 text-sm font-bold text-white"
            >
              {continueToInstantOpenCard ? "오픈카드 홈으로" : completed.oneOnOne ? "1:1 추천 후보 확인하기" : "마이페이지에서 확인"}
            </Link>
          </section>
        ) : (
          <>
            {quick ? (
              <div className="mt-5 rounded-t-2xl border-x border-t border-neutral-200 bg-white px-4 pt-4 sm:px-5">
                <div className="flex items-center justify-between text-xs font-semibold text-neutral-600">
                  <span>{quickForm ? "프로필 작성" : "확인 및 동의"}</span><span>{quickForm ? "1" : "2"} / 2</span>
                </div>
                <div className="mt-2 h-1 overflow-hidden rounded-full bg-neutral-100" role="progressbar" aria-label="프로필 작성 진행" aria-valuemin={1} aria-valuemax={2} aria-valuenow={quickForm ? 1 : 2}>
                  <div className={`h-full rounded-full bg-rose-600 ${quickForm ? "w-1/2" : "w-full"}`} />
                </div>
              </div>
            ) : (
            <nav className="mt-5 rounded-t-2xl border-x border-t border-neutral-200 bg-white px-4 pt-4 sm:px-5" aria-label="작성 단계">
              <div className="h-1 overflow-hidden rounded-full bg-neutral-100" role="progressbar" aria-label="프로필 작성 진행" aria-valuemin={1} aria-valuemax={visibleSteps.length} aria-valuenow={position + 1} aria-valuetext={`${visibleSteps.length}단계 중 ${position + 1}단계, ${STEP_LABELS[step]}`}>
                <div
                  className="h-full rounded-full bg-rose-600 transition-[width] duration-300 motion-reduce:transition-none"
                  style={{ width: `${((position + 1) / visibleSteps.length) * 100}%` }}
                />
              </div>
              <div className={`mt-1 grid gap-1 pb-1 ${shortPath ? "grid-cols-4" : "grid-cols-5"}`}>
                {STEP_LABELS.map((label, index) => visibleSteps.includes(index) && (
                  <button
                    key={label}
                    type="button"
                    aria-label={label}
                    style={{ fontSize: 12, fontWeight: 600 }}
                    disabled={index > step}
                    aria-current={index === step ? "step" : undefined}
                    onClick={() => index <= step && setStep(index)}
                    className={`min-h-11 truncate rounded-lg px-1 text-xs font-semibold focus-visible:outline-2 focus-visible:outline-rose-600 ${
                      index === step
                        ? "bg-rose-50 text-rose-700"
                        : index < step
                          ? "text-neutral-600 hover:bg-neutral-50"
                          : "text-neutral-300"
                    } disabled:cursor-default`}
                  >
                    {["기본", "소개", "생활", "사진", "확인"][index]}
                  </button>
                ))}
              </div>
            </nav>
            )}

            <section className="rounded-b-2xl border-x border-b border-neutral-200 bg-white px-4 pb-5 pt-3 sm:px-5">
              {quickForm && Boolean(quickFields?.size) && (
                <div className="mb-4 flex items-center justify-between gap-3 rounded-xl bg-neutral-50 px-3 py-2">
                  <p className="min-w-0 text-sm font-medium text-neutral-800">작성된 항목 {quickFields?.size}개</p>
                  <button type="button" onClick={editQuickProfile} className="min-h-11 shrink-0 text-sm font-semibold underline underline-offset-4">모두 수정</button>
                </div>
              )}
              {(step === 0 || quickForm) && (
                <div>
                  {!quickForm && <StepHeading title="기본 정보" description="상대에게 보여줄 나의 기본 정보예요." />}
                  <div className="mt-5 grid grid-cols-2 gap-x-3 gap-y-5">
                    {!nicknameSaved && <TextField {...fieldProps("nickname")} value={nickname} onChange={(value) => setNickname(normalizeNickname(value).slice(0, 12))} label="닉네임" placeholder="사이트에서 사용할 닉네임" className="col-span-2" maxLength={12} />}
                    <div className="col-span-2" hidden={isFilled("sex")}>
                      <FieldLabel>성별 (필수)</FieldLabel>
                      <div id={onboardingFieldId("sex")} tabIndex={-1} aria-describedby={fieldErrors.sex ? `${onboardingFieldId("sex")}-error` : undefined} className="grid grid-cols-2 gap-2" role="group" aria-label="성별 선택">
                        <Choice active={sex === "male"} onClick={() => setSex("male")}>남자</Choice>
                        <Choice active={sex === "female"} onClick={() => setSex("female")}>여자</Choice>
                      </div>
                      <FieldError {...fieldProps("sex")} />
                    </div>
                    {targets.oneOnOne && !isFilled("name") && <TextField {...fieldProps("name")} value={name} onChange={setName} label="이름" placeholder="1:1 프로필에 표시되는 이름" className="col-span-2" maxLength={30} />}
                    {!isFilled("birthYear") && <TextField {...fieldProps("birthYear")} value={birthYear} onChange={(value) => setBirthYear(value.replace(/\D/g, "").slice(0, 4))} label="출생연도" placeholder="예: 1996" inputMode="numeric" className={isFilled("heightCm") ? "col-span-2" : ""} />}
                    <TextField {...fieldProps("heightCm")} value={heightCm} onChange={(value) => setHeightCm(value.replace(/\D/g, "").slice(0, 3))} label="키(cm)" placeholder="예: 175" inputMode="numeric" className={isFilled("heightCm") ? "hidden" : ""} />
                    <div className="col-span-2" hidden={isFilled("job")}>
                      <TextField {...fieldProps("job")} value={job} onChange={setJob} label="직업" placeholder="예: IT 서비스 개발자, 병원 간호사" maxLength={targets.open ? 50 : 80} />
                      <p className="mt-1 text-xs leading-5 text-neutral-500">회사명은 적지 않아도 괜찮아요. 어떤 일을 하는지 알려주세요.</p>
                    </div>
                    <TextField {...fieldProps("region")} value={region} onChange={setRegion} label="지역" placeholder="예: 서울 마포구" className={isFilled("region") ? "hidden" : "col-span-2"} maxLength={targets.open ? 30 : 80} />
                  </div>
                </div>
              )}

              {(step === 1 || quickForm) && (
                <div>
                  {!quickForm && <StepHeading title="내 소개" description="질문마다 한 문장씩만 적어도 충분해요." />}
                  <ProfileSentencePicker openCard={targets.open}
                    values={{
                      introText: targets.oneOnOne && !isFilled("introText") ? introText : undefined,
                      strengthsText: !isFilled("strengthsText") ? strengthsText : undefined,
                      preferredPartnerText: !isFilled("preferredPartnerText") ? preferredPartnerText : undefined,
                    }}
                    setters={{ introText: setIntroText, strengthsText: setStrengthsText, preferredPartnerText: setPreferredPartnerText }} />
                  <div className="mt-3 space-y-2">
                    {targets.oneOnOne && !isFilled("introText") && <GuidedIntroductionField {...fieldProps("introText")} value={introText} onChange={setIntroText} label="평소 어떻게 지내세요?" hint="일상이나 취미 중 나다운 모습 하나를 떠올려 보세요." placeholder="평일의 일상, 주말에 하는 일, 요즘 좋아하는 것" example="평일에는 일하고, 주말에는 산책하며 새로운 카페를 찾아다녀요. 집에서 영화 보는 날도 좋아해요." maxLength={2000} />}
                    {!isFilled("strengthsText") && <GuidedIntroductionField {...fieldProps("strengthsText")} value={strengthsText} onChange={setStrengthsText} label="내가 생각하는 내 장점은?" hint="성격이나 상대를 대하는 태도를 적어 주세요." placeholder="친구들이 말해 주는 내 성격, 내가 잘 챙기는 것" example="작은 약속도 잘 지키는 편이에요. 상대의 이야기를 듣고, 좋아하는 걸 기억해 두는 걸 좋아해요." maxLength={targets.open ? 150 : 1000} />}
                    {!isFilled("preferredPartnerText") && <GuidedIntroductionField {...fieldProps("preferredPartnerText")} value={preferredPartnerText} onChange={setPreferredPartnerText} label="어떤 사람과 잘 맞나요?" hint="함께하고 싶은 일이나 편한 대화 방식을 적어 주세요." placeholder="잘 맞는 성격, 서로에게 바라는 점, 함께하고 싶은 일" example="서로의 시간을 존중하면서 소소한 일상을 나눌 수 있는 분이면 좋겠어요. 주말에 같이 맛있는 것도 먹으러 가고 싶어요." maxLength={1000} />}
                    {targets.open && <p className="text-xs leading-5 text-neutral-500">내 강점과 원하는 상대 내용은 오픈카드에도 공개됩니다.</p>}
                  </div>
                </div>
              )}

              {(step === 2 || (shortPath && step === 1) || quickForm) && (
                <div>
                  {!quickForm && !shortPath && <StepHeading title="생활 정보" description={targets.open ? "인스타그램 아이디는 오픈카드에만 필요해요." : "평소 생활에 가까운 쪽을 골라 주세요."} />}
                  {targets.oneOnOne && (
                    <div className="mt-5">
                      <FieldLabel>흡연</FieldLabel>
                      <div className="grid grid-cols-3 gap-2">
                        {SMOKING_OPTIONS.map(([value, label]) => <Choice key={value} active={smoking === value} onClick={() => setSmoking(value)}>{label}</Choice>)}
                      </div>
                      <FieldLabel className="mt-5">운동 빈도</FieldLabel>
                      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                        {WORKOUT_OPTIONS.map(([value, label]) => <Choice key={value} active={workoutFrequency === value} onClick={() => setWorkoutFrequency(value)}>{label}</Choice>)}
                      </div>
                    </div>
                  )}
                  {targets.open && (
                    <div className="mt-5 grid grid-cols-2 gap-3 border-t border-neutral-100 pt-4">
                      <TextField {...fieldProps("trainingYears")} value={trainingYears} onChange={(value) => setTrainingYears(value.replace(/\D/g, "").slice(0, 2))} label="운동 경력(년, 선택)" placeholder="예: 3" inputMode="numeric" />
                      <TextField {...fieldProps("total3Lift")} value={total3Lift} onChange={(value) => setTotal3Lift(value.replace(/\D/g, "").slice(0, 4))} label="3대 합계(선택)" placeholder="선택 입력" inputMode="numeric" />
                      <TextField {...fieldProps("instagramId")} value={instagramId} onChange={(value) => setInstagramId(normalizeInstagramId(value))} label="인스타그램 아이디 (오픈카드 필수)" placeholder="@ 제외" className="col-span-2" />
                      {canChooseOneOnly && (
                        <button type="button" className="col-span-2 min-h-11 rounded-xl border border-neutral-200 px-3 text-sm font-semibold text-neutral-800 hover:bg-neutral-50 focus-visible:outline-2 focus-visible:outline-rose-600"
                          onClick={() => {
                            setTargets({ open: false, oneOnOne: true });
                            setConsentOpenCard(false);
                          }}>
                          인스타 없이 1:1만 작성하기
                        </button>
                      )}
                    </div>
                  )}
                  {step === 2 && !quickForm && targets.oneOnOne && !targets.open && available.open && !completed.open && (
                    <p role="status" className="mt-4 text-xs leading-5 text-neutral-600">1:1만 선택했어요. 오픈카드에도 올리려면 위에서 다시 선택해 주세요.</p>
                  )}
                </div>
              )}

              {(step === 3 || quickForm) && (
                <div className={quickForm ? "mt-5" : ""}>
                  {quickForm ? <h2 className="text-sm font-medium">사진 두 장 <span className="text-xs font-normal text-neutral-500">눌러서 변경</span></h2>
                    : <StepHeading title="사진 두 장" description="마지막에 등록을 완료하면 선택한 서비스에 사진이 저장돼요." />}
                  <div className={`grid grid-cols-2 gap-3 ${quickForm ? "mt-2 max-w-64" : "mt-5"}`}>
                    {[0, 1].map((index) => (
                      <div key={index} className="min-w-0"><label className="relative flex aspect-[4/5] cursor-pointer items-center justify-center overflow-hidden rounded-xl border border-dashed border-neutral-300 bg-neutral-50 focus-within:ring-2 focus-within:ring-rose-500">
                        {previewUrls[index] ? <NextImage src={previewUrls[index] ?? ""} alt={`사진 ${index + 1} 미리보기`} fill sizes="(max-width: 640px) 45vw, 250px" unoptimized className="object-contain" /> : <span className="text-sm font-bold text-neutral-500">사진 {index + 1} 선택</span>}
                        <input id={onboardingFieldId(`photo${index}`)} aria-label={`사진 ${index + 1}`} aria-invalid={Boolean(fieldErrors[index === 0 ? "photo0" : "photo1"] || photoSelectionErrors[index])} aria-describedby={(fieldErrors[index === 0 ? "photo0" : "photo1"] || photoSelectionErrors[index]) ? `${onboardingFieldId(`photo${index}`)}-error` : undefined} type="file" accept={DATING_PHOTO_ACCEPT} className="sr-only" onChange={(event) => {
                          const file = event.target.files?.[0] ?? null;
                          event.currentTarget.value = "";
                          void photoPreparation.select(index, file, (prepared) => {
                            setError("");
                            setPhotos((current) => current.map((item, itemIndex) => itemIndex === index ? prepared : item));
                            setOpenAssets(null);
                            setOneOnOnePhotoPaths(null);
                          }, () => trackOnboardingEvent(draftUserId, "photo_rejected"));
                        }} />
                      </label><FieldError id={onboardingFieldId(`photo${index}`)} error={photoSelectionErrors[index] || fieldErrors[index === 0 ? "photo0" : "photo1"]} /></div>
                    ))}
                  </div>
                  <PhotoPreparationStatus pending={photoPreparation.pending} errors={["", ""]} />
                  <p className="mt-3 text-xs leading-5 text-neutral-500">장당 10MB 이하. {HEIC_HELP}</p>
                  <p className="mt-1 text-xs leading-5 text-neutral-500">최근 본인 모습이 잘 보이는 사진을 올려주세요. 다른 사람의 사진이나 실제 모습과 다른 AI 합성 사진은 사용하지 말아 주세요.</p>
                  {targets.open && (
                    <div className="mt-5 border-t border-neutral-200 pt-5">
                      <FieldLabel>오픈카드 사진 공개</FieldLabel>
                      <div className="grid grid-cols-2 gap-2">
                        <Choice active={photoVisibility === "blur"} onClick={() => setPhotoVisibility("blur")}>블러 공개</Choice>
                        <Choice active={photoVisibility === "public"} onClick={() => setPhotoVisibility("public")}>원본 공개</Choice>
                      </div>
                      <p className="mt-2 text-xs leading-5 text-neutral-500">블러 공개가 기본값입니다. 1:1 사진은 후보 확인 과정에서만 사용됩니다.</p>
                      {previewUrls[0] && photoVisibility === "blur" && (
                        <div className="mt-3 flex items-center gap-3 border border-neutral-200 bg-neutral-50 p-3">
                          <div className="relative h-16 w-14 overflow-hidden bg-white"><NextImage src={previewUrls[0]} alt="블러 공개 예시" fill sizes="56px" unoptimized className="scale-110 object-cover blur-md" /></div>
                          <div><p className="text-xs font-bold text-neutral-800">목록에서는 이런 느낌으로 보여요</p><p className="mt-1 text-[11px] text-neutral-500">서버에는 별도의 블러 이미지도 함께 생성해 저장합니다.</p></div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {!(quick && step === REVIEW_STEP) && (
                <DatingProfilePreview fields={fields} previews={previewUrls} open={targets.open}
                  one={targets.oneOnOne} review={step === REVIEW_STEP} />
              )}
              {step === 4 && (
                <div>
                  {quick ? <h2 className="sr-only">마지막 확인</h2> : <StepHeading title="마지막 확인" description="등록되는 서비스와 개인정보 안내를 확인해 주세요." />}
                  <p className="mt-3 rounded-lg border border-neutral-200 bg-neutral-50 px-3 py-3 text-sm font-semibold text-neutral-900">등록할 서비스: {[targets.open && !completed.open ? "오픈카드" : "", targets.oneOnOne && !completed.oneOnOne ? "1:1 매칭" : ""].filter(Boolean).join(" · ") || "등록 완료"}</p>
                  {quick && <QuickProfileReview fields={fields} previews={previewUrls} onEdit={editQuickProfile} />}
                  <div className="mt-5 space-y-3">
                    {targets.open && (
                      <Consent {...fieldProps("consentOpenCard")} checked={consentOpenCard} onChange={setConsentOpenCard}>오픈카드의 소개·강점·사진 공개 범위를 확인했고, 수락 후 인스타그램 아이디가 상대에게 공개되는 것에 동의합니다.</Consent>
                    )}
                    {targets.oneOnOne && (
                      <>
                        <Consent {...fieldProps("consentFakeInfo")} checked={consentFakeInfo} onChange={setConsentFakeInfo}>허위 정보 작성 시 이용이 제한될 수 있어요.</Consent>
                        <Consent {...fieldProps("consentNoShow")} checked={consentNoShow} onChange={setConsentNoShow}>노쇼나 무단 취소 시 재이용이 제한될 수 있어요.</Consent>
                        <Consent {...fieldProps("consentFee")} checked={consentFee} onChange={setConsentFee}>번호 교환 시 매칭비가 발생하고 연락처가 공개돼요.</Consent>
                        <Consent {...fieldProps("consentNoDirectContact")} checked={consentNoDirectContact} onChange={setConsentNoDirectContact}>신청서에는 휴대폰 번호, 카카오톡 ID, 인스타 계정, 오픈채팅 링크 등 외부 연락처를 적지 않아요.</Consent>
                        <Consent {...fieldProps("consentPrivacy")} checked={consentPrivacy} onChange={setConsentPrivacy}>개인정보는 1:1 매칭 진행, 운영 확인, 안전 관리 목적으로만 사용돼요.</Consent>
                      </>
                    )}
                  </div>
                  <DatingAdultNotice />
                </div>
              )}

              {error && <p role="alert" className="mt-5 whitespace-pre-line border border-rose-200 bg-rose-50 p-3 text-sm leading-6 text-rose-700">{error}</p>}
              {info && <p className="mt-5 border border-emerald-200 bg-emerald-50 p-3 text-sm leading-6 text-emerald-700">{info}</p>}
              {progress && <p className="mt-3 text-center text-xs font-semibold text-neutral-500">{progress}</p>}

              <div className="mt-6 grid grid-cols-[auto_1fr] gap-2">
                {!quickForm && <button type="button" disabled={submitting || step === 0} onClick={quick ? editQuickProfile : () => setStep(visibleSteps[position - 1] ?? 0)} className="h-12 rounded-xl border border-neutral-300 bg-white px-5 text-sm font-bold text-neutral-700 disabled:opacity-30">이전</button>}
                {quickForm ? (
                  <button type="button" data-onboarding-next disabled={photoPreparation.busy} onClick={reviewQuickProfile} className="col-span-2 min-h-12 rounded-xl bg-rose-600 px-4 py-3 text-sm font-semibold text-white hover:bg-rose-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-600 disabled:opacity-50">등록 내용 확인</button>
                ) : step < STEP_LABELS.length - 1 ? (
                  <button type="button" data-onboarding-next disabled={photoPreparation.busy} onClick={moveNext} className="min-h-12 rounded-xl bg-rose-600 px-4 py-3 text-sm font-semibold text-white transition-colors hover:bg-rose-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-600 disabled:opacity-50">{shortPath && step === 1 ? "사진 선택하기" : ["소개 작성하기", "생활 정보 입력하기", "사진 선택하기", "등록 내용 확인"][step]}</button>
                ) : allSelectedDone ? (
                  <button
                    type="button"
                    onClick={() => router.replace(completed.oneOnOne ? ONE_ON_ONE_CANDIDATES_HREF : "/community/dating/cards")}
                    className="h-12 rounded-xl bg-neutral-950 px-5 text-sm font-bold text-white"
                  >
                    {completed.oneOnOne ? "1:1 추천 후보 확인하기" : "오픈카드 홈으로"}
                  </button>
                ) : (
                  <button type="button" data-onboarding-submit disabled={submitting || photoPreparation.busy} onClick={() => void submit()} className="h-12 rounded-xl bg-rose-600 px-4 text-sm font-bold text-white disabled:opacity-50">{submitting ? "등록 중..." : (available.open && completed.open) || (available.oneOnOne && completed.oneOnOne) ? "남은 등록 다시 시도" : continueToInstantOpenCard ? "등록 후 결제로 이동" : targets.open && targets.oneOnOne ? "두 프로필 등록하기" : targets.oneOnOne ? "1:1 프로필 등록하기" : "오픈카드 등록하기"}</button>
                )}
              </div>
            </section>
          </>
        )}
        </fieldset>
      </div>
    </main>
  );
}

function QuickProfileReview({ fields, previews, onEdit }: { fields: DraftFields; previews: (string | null)[]; onEdit: () => void }) {
  const smoking = SMOKING_OPTIONS.find(([value]) => value === fields.smoking)?.[1];
  const workout = WORKOUT_OPTIONS.find(([value]) => value === fields.workoutFrequency)?.[1];
  return (
    <section aria-label="1:1 프로필 미리보기" className="mt-3 break-words rounded-xl border border-neutral-200 p-3 text-sm leading-6 text-neutral-800 [overflow-wrap:anywhere]">
      <div className="flex items-center justify-between gap-3">
        <h3 className="font-bold">{fields.name} · {fields.birthYear}년생</h3>
        <button type="button" onClick={onEdit} className="min-h-11 shrink-0 font-semibold underline underline-offset-4">내용 수정</button>
      </div>
      <p>{fields.sex === "male" ? "남자" : "여자"} · {fields.heightCm}cm · {fields.region} · {fields.job}</p>
      <p>{smoking}{workout ? ` · 운동 ${workout}` : ""}</p>
      <div className="mt-3 grid max-w-64 grid-cols-2 gap-2">
        {previews.map((url, index) => url && <div key={url} className="relative aspect-[4/5] overflow-hidden rounded-lg bg-neutral-50">
          <NextImage src={url} alt={`등록 사진 ${index + 1}`} fill sizes="124px" unoptimized className="object-contain" />
        </div>)}
      </div>
      <dl>
        {[["자기소개", fields.introText], ["장점", fields.strengthsText], ["이상형", fields.preferredPartnerText]].map(([label, value]) => (
          <div key={label} className="mt-3"><dt className="text-xs text-neutral-500">{label}</dt><dd className="whitespace-pre-line">{value}</dd></div>
        ))}
      </dl>
    </section>
  );
}

function StepHeading({ title, description }: { title: string; description: string }) {
  return <div><h2 className="text-lg font-bold tracking-tight text-neutral-950">{title}</h2><p className="mt-1 text-sm leading-6 text-neutral-500">{description}</p></div>;
}

function FieldLabel({ children, className = "" }: { children: ReactNode; className?: string }) {
  return <p className={`mb-2 text-sm font-medium text-neutral-700 ${className}`}>{children}</p>;
}

function Choice({ active, onClick, children }: { active: boolean; onClick: () => void; children: ReactNode }) {
  return <button type="button" aria-pressed={active} onClick={onClick} className={`min-h-12 rounded-xl border px-2 py-2 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-600 ${active ? "border-rose-300 bg-rose-50 text-rose-700" : "border-neutral-200 bg-white text-neutral-600 hover:bg-neutral-50"}`}>{children}</button>;
}

type FieldFeedback = { id: string; error?: string };

function FieldError({ id, error }: FieldFeedback) {
  return error ? <p id={`${id}-error`} className="mt-1.5 text-xs leading-5 text-rose-700">{error}</p> : null;
}

function TextField({ id, error, value, onChange, label, placeholder, className = "", inputMode, maxLength }: FieldFeedback & { value: string; onChange: (value: string) => void; label: string; placeholder: string; className?: string; inputMode?: "text" | "numeric"; maxLength?: number }) {
  return <label className={`min-w-0 ${className}`}><span className="mb-2 block text-sm font-medium text-neutral-700">{label}</span><input id={id} aria-invalid={Boolean(error)} aria-describedby={error ? `${id}-error` : undefined} value={value} onChange={(event) => onChange(event.target.value)} placeholder={placeholder} inputMode={inputMode} maxLength={maxLength} className={`h-12 min-w-0 w-full rounded-xl border ${error ? "border-rose-400" : "border-neutral-200"} bg-neutral-50/60 px-3 text-base text-neutral-900 outline-none transition-colors placeholder:text-neutral-400 focus:border-rose-400 focus:bg-white focus:ring-2 focus:ring-rose-50`} /><FieldError id={id} error={error} /></label>;
}

function Consent({ id, error, checked, onChange, children }: FieldFeedback & { checked: boolean; onChange: (value: boolean) => void; children: ReactNode }) {
  return <div><label className={`flex min-h-12 items-start gap-3 rounded-xl border ${error ? "border-rose-400" : "border-neutral-200"} bg-neutral-50 p-3 text-sm leading-6 text-neutral-700`}><input id={id} aria-invalid={Boolean(error)} aria-describedby={error ? `${id}-error` : undefined} type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} className="mt-1 h-4 w-4 shrink-0 accent-rose-600" /><span>{children}</span></label><FieldError id={id} error={error} /></div>;
}
