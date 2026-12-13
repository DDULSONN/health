"use client";

import Link from "next/link";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createLatestRequest } from "@/lib/latest-request";
import { fetchClientJson } from "@/lib/client-json-request";
import { DATING_CHAT_REPORT_REASONS } from "@/lib/dating-chat-report-reasons";
import { createClient } from "@/lib/supabase/client";
import ChatPeerProfile from "@/components/ChatPeerProfile";
import PrivateChatInbox, { type PrivateChatInboxStatus } from "@/components/dating/PrivateChatInbox";
import { isChatPagination, mergeChatMessages, mergeLatestChatPage, type ChatMessage, type ChatPagination } from "@/lib/chat-messages";

type ChatSourceKind = "open" | "paid" | "swipe";

type InboxItem = {
  thread_id: string;
  source_kind: ChatSourceKind;
  source_id: string;
  peer_user_id: string;
  peer_nickname: string;
  status: "open" | "closed";
  unread_count: number;
  last_message: string;
  last_message_at: string;
  created_at: string;
};

type AvailableItem = {
  sourceKind: ChatSourceKind;
  sourceId: string;
  peerUserId: string;
  peerNickname: string;
  title: string;
  createdAt: string;
  thread_id?: string | null;
};

type ThreadDetail = {
  thread: {
    id: string;
    source_kind: ChatSourceKind;
    source_id: string;
    current_user_id: string;
    user_a_id: string;
    user_b_id: string;
    user_a_nickname: string;
    user_b_nickname: string;
    status: "open" | "closed";
    created_at: string;
  };
  messages: ChatMessage[];
  pagination?: ChatPagination;
};

type SelectedState =
  | { kind: "thread"; threadId: string }
  | {
      kind: "available";
      sourceKind: AvailableItem["sourceKind"];
      sourceId: string;
      peerNickname: string;
      title: string;
      threadId?: string | null;
    }
  | null;

function formatDateTime(value: string | null | undefined) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString("ko-KR", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

async function fetchJsonWithTimeout<T>(input: RequestInfo | URL, init?: RequestInit, timeoutMs = 8000) {
  const { response, body } = await fetchClientJson<T>(input, init, timeoutMs);
  return { response, body: (body ?? {}) as T };
}

function avatarTone(seed: string) {
  const tones = [
    "border-violet-200 bg-violet-50 text-violet-500",
    "border-rose-200 bg-rose-50 text-rose-500",
    "border-sky-200 bg-sky-50 text-sky-500",
    "border-emerald-200 bg-emerald-50 text-emerald-500",
    "border-amber-200 bg-amber-50 text-amber-500",
  ];
  const sum = seed.split("").reduce((acc, char) => acc + char.charCodeAt(0), 0);
  return tones[sum % tones.length];
}

export default function ChatPage() {
  const supabase = useMemo(() => createClient(), []);
  const requestedConnection = useMemo(() => {
    if (typeof window === "undefined") return null;
    const params = new URLSearchParams(window.location.search);
    const sourceKind = params.get("source_kind") ?? "";
    const sourceId = params.get("source_id")?.trim() ?? "";
    if ((sourceKind !== "open" && sourceKind !== "paid" && sourceKind !== "swipe") || !sourceId) {
      return null;
    }
    return { sourceKind: sourceKind as ChatSourceKind, sourceId };
  }, []);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [currentUserId, setCurrentUserId] = useState<string | null>();
  const [privateInboxStatus, setPrivateInboxStatus] = useState<{ userId: string; status: PrivateChatInboxStatus } | null>(null);
  const [inbox, setInbox] = useState<InboxItem[]>([]);
  const [available, setAvailable] = useState<AvailableItem[]>([]);
  const [selected, setSelected] = useState<SelectedState>(null);
  const [threadDetail, setThreadDetail] = useState<ThreadDetail | null>(null);
  const [threadLoading, setThreadLoading] = useState(false);
  const [threadError, setThreadError] = useState("");
  const [olderLoading, setOlderLoading] = useState(false);
  const [olderError, setOlderError] = useState("");
  const [compose, setCompose] = useState("");
  const [pendingSendCount, setPendingSendCount] = useState(0);
  const [leaving, setLeaving] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [reportPanelOpen, setReportPanelOpen] = useState(false);
  const [reportReason, setReportReason] = useState<(typeof DATING_CHAT_REPORT_REASONS)[number]>(
    DATING_CHAT_REPORT_REASONS[0]
  );
  const [reportDetails, setReportDetails] = useState("");
  const messagesViewport = useRef<HTMLDivElement | null>(null);
  const listHeading = useRef<HTMLHeadingElement | null>(null);
  const conversationHeading = useRef<HTMLHeadingElement | null>(null);
  const mobileFocus = useRef<"list" | "conversation" | null>(null);
  const nearBottom = useRef(true);
  const forceBottom = useRef(true);
  const scrollAnchor = useRef<{ threadId: string; id: string; offset: number } | null>(null);
  const requestedConnectionAppliedRef = useRef(false);
  const selectedRef = useRef<SelectedState>(null);
  const currentDetail = useRef<ThreadDetail | null>(null);
  const readReceipt = useRef<{ threadId: string; messageId: string | null; acknowledged: boolean } | null>(null);
  const threadRequest = useMemo(() => createLatestRequest(), []);
  const olderRequest = useMemo(() => createLatestRequest(), []);
  const onPrivateInboxStatus = useCallback((status: PrivateChatInboxStatus) => {
    if (currentUserId) setPrivateInboxStatus({ userId: currentUserId, status });
  }, [currentUserId]);
  useLayoutEffect(() => { currentDetail.current = threadDetail; }, [threadDetail]);

  // Invalidate the previous room before paint. Rendering also masks mismatched details.
  useLayoutEffect(() => {
    selectedRef.current = selected;
    readReceipt.current = null;
    threadRequest.cancel();
    olderRequest.cancel();
    setOlderLoading(false);
    setOlderError("");
    scrollAnchor.current = null;
    forceBottom.current = true;
    nearBottom.current = true;
    setThreadLoading(false);
    setThreadError("");
    setReportPanelOpen(false);
    return () => {
      selectedRef.current = null;
      threadRequest.cancel();
      olderRequest.cancel();
    };
  }, [selected, threadRequest, olderRequest]);

  useLayoutEffect(() => {
    const destination = mobileFocus.current;
    if (!destination) return;
    mobileFocus.current = null;
    if (window.matchMedia("(min-width: 1024px)").matches) return;
    const heading = destination === "list" ? listHeading.current : conversationHeading.current;
    heading?.focus({ preventScroll: true });
    heading?.scrollIntoView({ block: "start" });
  }, [selected]);

  const sending = pendingSendCount > 0;

  const isVisibleConversation = useCallback((threadId: string) => {
    if (document.visibilityState !== "visible" || selectedRef.current?.kind !== "thread" ||
      selectedRef.current.threadId !== threadId || currentDetail.current?.thread.id !== threadId) return false;
    const rect = messagesViewport.current?.getBoundingClientRect();
    return Boolean(rect && rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.right > 0 &&
      rect.top < window.innerHeight && rect.left < window.innerWidth);
  }, []);

  const markThreadReadSilently = useCallback((threadId: string) => {
    if (!isVisibleConversation(threadId)) return;
    const detail = currentDetail.current;
    if (!detail || detail.thread.id !== threadId) return;
    let messageId: string | null = null;
    for (let index = detail.messages.length - 1; index >= 0; index--) {
      const message = detail.messages[index];
      if (message.receiver_id !== detail.thread.current_user_id) continue;
      messageId = message.id;
      break;
    }
    const clearBadge = () => {
      if (!isVisibleConversation(threadId)) return;
      setInbox((prev) => prev.some((item) => item.thread_id === threadId && item.unread_count > 0)
        ? prev.map((item) => item.thread_id === threadId ? { ...item, unread_count: 0 } : item)
        : prev);
    };
    const current = readReceipt.current;
    if (current?.threadId === threadId && current.messageId === messageId) {
      if (current.acknowledged) clearBadge();
      return;
    }
    const receipt = { threadId, messageId, acknowledged: false };
    readReceipt.current = receipt;
    void fetch("/api/dating/chat/read", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ thread_id: threadId }),
    }).then((response) => {
      if (!response.ok) throw new Error("CHAT_READ_FAILED");
      if (readReceipt.current !== receipt) return;
      receipt.acknowledged = true;
      clearBadge();
    }).catch(() => {
      if (readReceipt.current === receipt) readReceipt.current = null;
    });
  }, [isVisibleConversation]);

  const loadInboxAndAvailable = useCallback(
    async (options?: { withLoading?: boolean }) => {
      const withLoading = options?.withLoading ?? false;
      if (withLoading) {
        setLoading(true);
        setError("");
      }
      try {
        const [
          { response: inboxRes, body: inboxBody },
          { response: availableRes, body: availableBody },
        ] = await Promise.all([
          fetchJsonWithTimeout<{ items?: InboxItem[]; message?: string }>("/api/dating/chat/inbox", {
            cache: "no-store",
          }),
          fetchJsonWithTimeout<{ items?: AvailableItem[]; message?: string }>("/api/dating/chat/available", {
            cache: "no-store",
          }),
        ]);

        if (!inboxRes.ok) {
          throw new Error(inboxBody.message ?? "채팅 목록을 불러오지 못했습니다.");
        }
        if (!availableRes.ok) {
          throw new Error(availableBody.message ?? "채팅 가능한 연결을 불러오지 못했습니다.");
        }

        const inboxItems = inboxBody.items ?? [];
        const availableItems = availableBody.items ?? [];

        setInbox(inboxItems);
        setAvailable(availableItems);
        setError("");
        setSelected((prev) => {
          if (requestedConnection && !requestedConnectionAppliedRef.current) {
            const requestedThread = inboxItems.find(
              (item) =>
                item.source_kind === requestedConnection.sourceKind &&
                item.source_id === requestedConnection.sourceId
            );
            if (requestedThread) {
              requestedConnectionAppliedRef.current = true;
              return { kind: "thread", threadId: requestedThread.thread_id };
            }
            const requestedAvailable = availableItems.find(
              (item) =>
                item.sourceKind === requestedConnection.sourceKind &&
                item.sourceId === requestedConnection.sourceId
            );
            if (requestedAvailable) {
              requestedConnectionAppliedRef.current = true;
              return {
                kind: "available",
                sourceKind: requestedAvailable.sourceKind,
                sourceId: requestedAvailable.sourceId,
                peerNickname: requestedAvailable.peerNickname,
                title: requestedAvailable.title,
                threadId: requestedAvailable.thread_id ?? null,
              };
            }
          }
          if (prev?.kind === "thread") {
            return inboxItems.some((item) => item.thread_id === prev.threadId) ? prev : null;
          }
          if (prev?.kind === "available") {
            return availableItems.some(
              (item) => item.sourceKind === prev.sourceKind && item.sourceId === prev.sourceId
            )
              ? prev
              : null;
          }
          return null;
        });
      } catch (e) {
        setError(e instanceof Error ? e.message : "채팅을 불러오지 못했습니다.");
      } finally {
        if (withLoading) {
          setLoading(false);
        }
      }
    },
    [requestedConnection]
  );

  const syncThreadSilently = useCallback(async (threadId: string) => {
    const isSelected = () => selectedRef.current?.kind === "thread" && selectedRef.current.threadId === threadId;
    if (!isSelected()) return;
    await threadRequest.run({
      start: () => { setThreadLoading(true); setThreadError(""); },
      load: async (signal) => {
        const result = await fetchJsonWithTimeout<ThreadDetail & { message?: string }>(
          `/api/dating/chat/thread?thread_id=${encodeURIComponent(threadId)}&paged=1`,
          { cache: "no-store", signal }
        );
        if (result.response.ok && (result.body.thread?.id !== threadId ||
          (result.body.pagination !== undefined && !isChatPagination(result.body.pagination)) ||
          !Array.isArray(result.body.messages) || result.body.messages.some((message) =>
            !message || message.thread_id !== threadId || typeof message.id !== "string" || typeof message.content !== "string"))) {
          throw new Error("채팅 응답을 확인하지 못했습니다. 다시 시도해 주세요.");
        }
        if (!result.response.ok && result.response.status !== 404) {
          throw new Error(result.body.message ?? "채팅 내용을 불러오지 못했습니다.");
        }
        return result;
      },
      commit: ({ response: res, body }) => {
        if (!isSelected()) return;
        if (res.status === 404) {
          setThreadDetail((prev) => (prev?.thread.id === threadId ? null : prev));
          setSelected((prev) => (prev?.kind === "thread" && prev.threadId === threadId ? null : prev));
          void loadInboxAndAvailable();
          return;
        }
        const latestMessage = body.messages[body.messages.length - 1] ?? null;
        setThreadDetail((prev) => {
          if (!prev || prev.thread.id !== threadId) return body;
          return { ...body, ...mergeLatestChatPage(prev, body) };
        });
        if (latestMessage) {
          setInbox((prev) => {
            const current = prev.find((item) => item.thread_id === threadId);
            if (!current) return prev;
            const updated = { ...current, last_message: latestMessage.content, last_message_at: latestMessage.created_at };
            return [updated, ...prev.filter((item) => item.thread_id !== threadId)];
          });
        }
      },
      fail: (error) => {
        if (!isSelected()) return;
        setThreadError(error instanceof DOMException && error.name === "AbortError"
          ? "채팅 내용을 불러오는 중 시간이 초과되었습니다. 다시 시도해 주세요."
          : error instanceof TypeError ? "채팅 내용을 불러오지 못했습니다. 인터넷 연결을 확인한 뒤 다시 시도해 주세요."
          : error instanceof Error ? error.message : "채팅 내용을 불러오지 못했습니다.");
      },
      finish: () => { if (isSelected()) setThreadLoading(false); },
    });
  }, [threadRequest, loadInboxAndAvailable]);

  useEffect(() => {
    let active = true;

    void supabase.auth.getUser().then(({ data }) => {
      if (!active) return;
      setCurrentUserId(data.user?.id ?? null);
    }).catch(() => {
      if (active) setCurrentUserId(null);
    });

    return () => {
      active = false;
    };
  }, [supabase]);

  useEffect(() => {
    void loadInboxAndAvailable({ withLoading: true });
  }, [loadInboxAndAvailable]);

  useEffect(() => {
    if (selected?.kind === "thread") void syncThreadSilently(selected.threadId);
  }, [selected, syncThreadSilently]);

  useEffect(() => {
    if (!selected || selected.kind !== "thread") return;

    const threadId = selected.threadId;
    let subscribed = true;
    const channel = supabase
      .channel(`dating-chat-thread:${threadId}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "dating_chat_messages",
          filter: `thread_id=eq.${threadId}`,
        },
        async (payload) => {
          if (!subscribed || selectedRef.current?.kind !== "thread" || selectedRef.current.threadId !== threadId) return;
          const newMessage = payload.new as ChatMessage;

          setThreadDetail((prev) => {
            if (!prev || prev.thread.id !== threadId) return prev;
            if (prev.messages.some((message) => message.id === newMessage.id)) return prev;
            const optimisticIndex = prev.messages.findIndex(
              (message) =>
                message.optimistic &&
                message.sender_id === newMessage.sender_id &&
                message.content === newMessage.content &&
                Math.abs(new Date(message.created_at).getTime() - new Date(newMessage.created_at).getTime()) < 30_000
            );
            if (optimisticIndex >= 0) {
              return {
                ...prev,
                messages: prev.messages.map((message, index) =>
                  index === optimisticIndex ? { ...newMessage, optimistic: false } : message
                ),
              };
            }
            return {
              ...prev,
              messages: mergeChatMessages(prev.messages, [newMessage]),
            };
          });

          setInbox((prev) => {
            const current = prev.find((item) => item.thread_id === threadId);
            if (!current) return prev;
            const shouldCountUnread = !!currentUserId && newMessage.receiver_id === currentUserId && !isVisibleConversation(threadId);
            const updated: InboxItem = {
              ...current,
              last_message: newMessage.content,
              last_message_at: newMessage.created_at,
              unread_count: shouldCountUnread ? current.unread_count + 1 : current.unread_count,
            };
            const rest = prev.filter((item) => item.thread_id !== threadId);
            return [updated, ...rest];
          });

        }
      )
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "dating_chat_threads",
          filter: `id=eq.${threadId}`,
        },
        (payload) => {
          if (!subscribed || selectedRef.current?.kind !== "thread" || selectedRef.current.threadId !== threadId) return;
          const nextThread = payload.new as { status?: "open" | "closed" };
          const nextStatus = nextThread.status;
          if (!nextStatus) return;
          setThreadDetail((prev) => {
            if (!prev || prev.thread.id !== threadId) return prev;
            return {
              ...prev,
              thread: {
                ...prev.thread,
                status: nextStatus,
              },
            };
          });
          setInbox((prev) =>
            prev.map((item) => (item.thread_id === threadId ? { ...item, status: nextStatus } : item))
          );
        }
      )
      .subscribe();

    return () => {
      subscribed = false;
      void supabase.removeChannel(channel);
    };
  }, [selected, supabase, currentUserId, isVisibleConversation]);

  useEffect(() => {
    if (!currentUserId) return;

    let subscribed = true;
    const channel = supabase
      .channel(`dating-chat-incoming:${currentUserId}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "dating_chat_messages",
          filter: `receiver_id=eq.${currentUserId}`,
        },
        async (payload) => {
          if (!subscribed) return;
          const newMessage = payload.new as ChatMessage;

          setInbox((prev) => {
            const current = prev.find((item) => item.thread_id === newMessage.thread_id);
            if (!current) return prev;
            const isOpenThread = isVisibleConversation(newMessage.thread_id);
            const updated: InboxItem = {
              ...current,
              last_message: newMessage.content,
              last_message_at: newMessage.created_at,
              unread_count: isOpenThread ? 0 : current.unread_count + 1,
            };
            const rest = prev.filter((item) => item.thread_id !== newMessage.thread_id);
            return [updated, ...rest];
          });

          if (selected?.kind === "thread" && selected.threadId === newMessage.thread_id && document.visibilityState === "visible") {
            void syncThreadSilently(newMessage.thread_id);
          } else {
            void loadInboxAndAvailable();
          }
        }
      )
      .subscribe();

    return () => {
      subscribed = false;
      void supabase.removeChannel(channel);
    };
  }, [currentUserId, supabase, selected, syncThreadSilently, loadInboxAndAvailable, isVisibleConversation]);

  useEffect(() => {
    const onFocus = () => {
      if (document.visibilityState !== "visible") return;
      void loadInboxAndAvailable();
      if (selected?.kind === "thread") {
        void syncThreadSilently(selected.threadId);
      }
    };

    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
    };
  }, [loadInboxAndAvailable, selected, syncThreadSilently]);

  const availableWithoutThread = useMemo(() => {
    const existing = new Set(inbox.map((item) => `${item.source_kind}:${item.source_id}`));
    return available.filter((item) => !existing.has(`${item.sourceKind}:${item.sourceId}`));
  }, [available, inbox]);

  const selectedTitle = useMemo(() => {
    if (!selected) return "";
    if (selected.kind === "available") {
      return selected.peerNickname;
    }
    const thread = inbox.find((item) => item.thread_id === selected.threadId);
    return thread ? thread.peer_nickname : "채팅";
  }, [selected, inbox]);

  const activeThreadDetail = selected?.kind === "thread" && threadDetail?.thread.id === selected.threadId ? threadDetail : null;
  const activeThreadId = activeThreadDetail?.thread.id;
  const isClosedThread = selected?.kind === "thread" && activeThreadDetail?.thread.status === "closed";
  const hasRoomChoices = inbox.length > 0 || availableWithoutThread.length > 0;
  const privateInboxEmpty = currentUserId === null ||
    (privateInboxStatus?.userId === currentUserId && privateInboxStatus?.status === "empty");
  const showEmpty = !loading && !error && privateInboxEmpty && !hasRoomChoices;

  useEffect(() => {
    // Detail data can arrive before React shows the room. Read only the
    // selected, committed conversation while the tab and message pane are visible.
    if (activeThreadDetail) markThreadReadSilently(activeThreadDetail.thread.id);
  }, [activeThreadDetail, markThreadReadSilently]);

  useEffect(() => {
    const viewport = messagesViewport.current;
    if (!activeThreadId || !viewport || typeof IntersectionObserver === "undefined") return;
    let wasVisible = isVisibleConversation(activeThreadId);
    const observer = new IntersectionObserver(([entry]) => {
      const visible = Boolean(entry?.isIntersecting) && isVisibleConversation(activeThreadId);
      if (visible && !wasVisible) markThreadReadSilently(activeThreadId);
      wasVisible = visible;
    });
    observer.observe(viewport);
    return () => observer.disconnect();
  }, [activeThreadId, isVisibleConversation, markThreadReadSilently]);

  function selectFromList(next: NonNullable<SelectedState>) {
    if (next.kind === "thread" && selected?.kind === "thread" && selected.threadId === next.threadId) return;
    if (next.kind === "available" && selected?.kind === "available" && selected.sourceKind === next.sourceKind && selected.sourceId === next.sourceId) return;
    mobileFocus.current = "conversation";
    setCompose("");
    setReportDetails("");
    setSelected(next);
  }

  function backToList() {
    mobileFocus.current = "list";
    selectedRef.current = null;
    threadRequest.cancel();
    olderRequest.cancel();
    setCompose("");
    setReportDetails("");
    setThreadDetail(null);
    setSelected(null);
  }

  useLayoutEffect(() => {
    const viewport = messagesViewport.current;
    if (!viewport || !activeThreadDetail) return;
    const anchor = scrollAnchor.current;
    if (anchor && anchor.threadId === activeThreadDetail.thread.id) {
      const element = [...viewport.querySelectorAll<HTMLElement>("[data-message-id]")].find(row => row.dataset.messageId === anchor.id);
      if (element) viewport.scrollTop += element.getBoundingClientRect().top - viewport.getBoundingClientRect().top - anchor.offset;
      scrollAnchor.current = null;
    } else if (forceBottom.current || nearBottom.current) {
      viewport.scrollTop = viewport.scrollHeight;
      forceBottom.current = false;
    }
  }, [activeThreadDetail]);

  const loadOlder = async () => {
    const selection = selectedRef.current;
    const cursor = activeThreadDetail?.pagination?.older_cursor;
    if (selection?.kind !== "thread" || !cursor || !activeThreadDetail?.pagination?.has_more) return;
    await olderRequest.run({
      start: () => { setOlderLoading(true); setOlderError(""); },
      load: async signal => {
        const { response, body } = await fetchJsonWithTimeout<ThreadDetail & { message?: string }>(`/api/dating/chat/thread?thread_id=${encodeURIComponent(selection.threadId)}&paged=1&before=${encodeURIComponent(cursor)}`, { signal, cache: "no-store" });
        if (!response.ok) throw new Error(body.message ?? "이전 대화를 불러오지 못했어요.");
        if (body.thread?.id !== selection.threadId || !Array.isArray(body.messages) || !isChatPagination(body.pagination) ||
          body.messages.some(row => !row || row.thread_id !== selection.threadId || typeof row.id !== "string" || typeof row.content !== "string")) throw new Error("이전 대화 응답을 확인하지 못했어요.");
        return body;
      },
      commit: body => {
        if (selectedRef.current !== selection || currentDetail.current?.pagination?.older_cursor !== cursor) return;
        const viewport = messagesViewport.current;
        const top = viewport?.getBoundingClientRect().top ?? 0;
        const anchor = viewport && [...viewport.querySelectorAll<HTMLElement>("[data-message-id]")].find(row => row.getBoundingClientRect().bottom > top);
        if (anchor) scrollAnchor.current = { threadId: selection.threadId, id: anchor.dataset.messageId!, offset: anchor.getBoundingClientRect().top - top };
        setThreadDetail(prev => {
          if (prev?.thread.id !== selection.threadId || prev.pagination?.older_cursor !== cursor) return prev;
          return { ...prev, messages: mergeChatMessages(body.messages, prev.messages), pagination: body.pagination };
        });
      },
      fail: () => { if (selectedRef.current === selection) setOlderError("이전 대화를 불러오지 못했어요. 다시 눌러 시도해 주세요."); },
      finish: () => { if (selectedRef.current === selection) setOlderLoading(false); },
    });
  };

  const handleSend = async () => {
    const content = compose.trim();
    if (!content || !selected || (selected.kind === "available" && sending)) return;
    if (selected.kind === "thread" && (!activeThreadDetail || isClosedThread || threadError)) return;
    const selectionAtSend = selectedRef.current;
    const stillSelected = () => selectedRef.current === selectionAtSend;

    const previousCompose = compose;
    const baseCreatedAt = new Date().toISOString();
    const optimisticMessageId = `local-${crypto.randomUUID()}`;
    let usedOptimisticAppend = false;

    if (selected.kind === "thread" && threadDetail?.thread.id === selected.threadId) {
      const receiverId =
        threadDetail.thread.user_a_id === threadDetail.thread.current_user_id
          ? threadDetail.thread.user_b_id
          : threadDetail.thread.user_a_id;
      const optimisticMessage: ChatMessage = {
        id: optimisticMessageId,
        thread_id: selected.threadId,
        sender_id: threadDetail.thread.current_user_id,
        receiver_id: receiverId,
        content,
        is_read: true,
        created_at: baseCreatedAt,
        optimistic: true,
      };

      usedOptimisticAppend = true;
      forceBottom.current = true;
      setCompose("");
      setThreadDetail((prev) =>
        prev && prev.thread.id === selected.threadId
          ? {
              ...prev,
              messages: [...prev.messages, optimisticMessage],
            }
          : prev
      );
      setInbox((prev) => {
        const current = prev.find((item) => item.thread_id === selected.threadId);
        if (!current) return prev;
        const updated: InboxItem = {
          ...current,
          last_message: content,
          last_message_at: baseCreatedAt,
          unread_count: 0,
        };
        const rest = prev.filter((item) => item.thread_id !== selected.threadId);
        return [updated, ...rest];
      });
    }

    setPendingSendCount((prev) => prev + 1);
    try {
      const payload =
        selected.kind === "thread"
          ? { thread_id: selected.threadId, content }
          : { source_kind: selected.sourceKind, source_id: selected.sourceId, content };

      const res = await fetch("/api/dating/chat/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const body = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        message?: string;
        thread_id?: string;
        message_id?: string;
        created_at?: string;
      };

      if (!res.ok || !body.ok) {
        throw new Error(body.message ?? "메시지 전송에 실패했습니다.");
      }

      const nextThreadId = body.thread_id ?? (selected.kind === "thread" ? selected.threadId : "");
      const createdAt = body.created_at ?? baseCreatedAt;

      if (!usedOptimisticAppend && stillSelected()) {
        setCompose("");
      }

      setInbox((prev) => {
        const nextItem: InboxItem | null =
          selected.kind === "thread"
            ? (() => {
                const current = prev.find((item) => item.thread_id === selected.threadId);
                if (!current) return null;
                return {
                  ...current,
                  last_message: content,
                  last_message_at: createdAt,
                  unread_count: 0,
                };
              })()
            : {
                thread_id: nextThreadId,
                source_kind: selected.sourceKind,
                source_id: selected.sourceId,
                peer_user_id:
                  available.find(
                    (item) => item.sourceKind === selected.sourceKind && item.sourceId === selected.sourceId
                  )?.peerUserId ?? "",
                peer_nickname: selected.peerNickname,
                status: "open",
                unread_count: 0,
                last_message: content,
                last_message_at: createdAt,
                created_at: createdAt,
              };

        if (!nextItem) return prev;

        const rest = prev.filter((item) => item.thread_id !== nextItem.thread_id);
        return [nextItem, ...rest];
      });

      if (selected.kind === "thread") {
        setThreadDetail((prev) => {
          if (!stillSelected() || !prev || prev.thread.id !== selected.threadId) return prev;

          if (usedOptimisticAppend) {
            const confirmedId = body.message_id ?? optimisticMessageId;
            const alreadyHasConfirmed = prev.messages.some(
              (message) => message.id === confirmedId && message.id !== optimisticMessageId
            );

            if (alreadyHasConfirmed) {
              return {
                ...prev,
                messages: prev.messages.filter((message) => message.id !== optimisticMessageId),
              };
            }

            return {
              ...prev,
              messages: prev.messages.map((message) =>
                message.id === optimisticMessageId
                  ? {
                      ...message,
                      id: confirmedId,
                      created_at: createdAt,
                      optimistic: false,
                    }
                  : message
              ),
            };
          }

          const receiverId =
            prev.thread.user_a_id === prev.thread.current_user_id
              ? prev.thread.user_b_id
              : prev.thread.user_a_id;
          const confirmedMessage: ChatMessage = {
            id: body.message_id ?? optimisticMessageId,
            thread_id: selected.threadId,
            sender_id: prev.thread.current_user_id,
            receiver_id: receiverId,
            content,
            is_read: true,
            created_at: createdAt,
          };

          return {
            ...prev,
            messages: [...prev.messages, confirmedMessage],
          };
        });
      } else if (selected.kind === "available") {
        setAvailable((prev) =>
          prev.filter((item) => !(item.sourceKind === selected.sourceKind && item.sourceId === selected.sourceId))
        );
        if (stillSelected()) setThreadDetail(null);
      }

      if (
        stillSelected() && nextThreadId &&
        (selected.kind !== "thread" || selected.threadId !== nextThreadId)
      ) {
        setSelected({ kind: "thread", threadId: nextThreadId });
      }
    } catch (e) {
      alert(e instanceof Error ? e.message : "메시지 전송에 실패했습니다.");
      if (usedOptimisticAppend && selected.kind === "thread") {
        setThreadDetail((prev) =>
          prev && prev.thread.id === selected.threadId
            ? {
                ...prev,
                messages: prev.messages.filter((message) => message.id !== optimisticMessageId),
              }
            : prev
        );
        if (stillSelected()) setCompose((current) => current || previousCompose);
      }
    } finally {
      setPendingSendCount((prev) => Math.max(0, prev - 1));
    }
  };

  const handleLeave = async () => {
    if (!selected || selected.kind !== "thread" || leaving) return;
    if (!confirm("이 채팅방에서 나갈까요? 내 목록에서만 숨겨집니다.")) return;
    const selectionAtLeave = selectedRef.current;

    setLeaving(true);
    try {
      const res = await fetch("/api/dating/chat/leave", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ thread_id: selected.threadId }),
      });
      const body = (await res.json().catch(() => ({}))) as { ok?: boolean; message?: string };

      if (!res.ok || !body.ok) {
        throw new Error(body.message ?? "채팅 나가기에 실패했습니다.");
      }

      if (selectedRef.current === selectionAtLeave) {
        setThreadDetail(null);
        setSelected(null);
      }
      await loadInboxAndAvailable({ withLoading: true });
    } catch (e) {
      alert(e instanceof Error ? e.message : "채팅 나가기에 실패했습니다.");
    } finally {
      setLeaving(false);
    }
  };

  const handleReport = async () => {
    if (!selected || selected.kind !== "thread" || reporting) return;
    if (!confirm("이 채팅을 신고할까요? 최근 대화 내용이 함께 운영진에게 전달됩니다.")) return;
    const selectionAtReport = selectedRef.current;

    setReporting(true);
    try {
      const res = await fetch("/api/dating/chat/report", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          thread_id: selected.threadId,
          reason: reportReason,
          details: reportDetails,
        }),
      });
      const body = (await res.json().catch(() => ({}))) as { ok?: boolean; message?: string };

      if (!res.ok || !body.ok) {
        throw new Error(body.message ?? "채팅 신고에 실패했습니다.");
      }

      if (selectedRef.current === selectionAtReport) {
        setReportDetails("");
        setReportPanelOpen(false);
      }
      alert("채팅 신고가 접수되었습니다. 운영진이 확인할게요.");
    } catch (e) {
      alert(e instanceof Error ? e.message : "채팅 신고에 실패했습니다.");
    } finally {
      setReporting(false);
    }
  };

  return (
    <main className="min-h-screen bg-[#fbfaf9]">
      <div className="mx-auto max-w-6xl px-4 pt-4 pb-[calc(6rem+env(safe-area-inset-bottom))] sm:px-5 lg:px-6 lg:pb-8">
        <header className={`mb-4 ${selected ? "sr-only lg:not-sr-only" : ""}`}>
          <h1 ref={listHeading} tabIndex={-1} className="scroll-mt-24 text-2xl font-bold tracking-tight text-neutral-950">채팅</h1>
          <p className="mt-1 text-sm text-neutral-600">매칭된 상대와 나눈 대화예요.</p>
        </header>

        <div className={`grid items-start gap-4 ${hasRoomChoices || selected ? "lg:grid-cols-[340px_minmax(0,1fr)]" : "lg:max-w-xl"}`}>
          <aside aria-label="채팅 목록" className={`min-w-0 space-y-4 ${selected ? "hidden lg:block" : ""}`}>
            {currentUserId ? <PrivateChatInbox key={currentUserId} onStatus={onPrivateInboxStatus} /> : null}

            {loading ? <p role="status" className="rounded-xl border border-neutral-200 bg-white p-4 text-sm text-neutral-600">채팅을 불러오는 중...</p> : null}
            {error ? <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
              <p>{error}</p>
              <button type="button" onClick={() => void loadInboxAndAvailable({ withLoading: true })} disabled={loading}
                className="mt-2 min-h-11 rounded-lg border border-rose-200 bg-white px-3 font-semibold">목록 다시 불러오기</button>
            </div> : null}

            {inbox.length > 0 ? (
            <section className="rounded-[24px] border border-black/5 bg-white p-4 shadow-[0_10px_24px_rgba(15,23,42,0.05)]">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-bold text-neutral-900">채팅방</h2>
                <button
                  type="button"
                  onClick={() => void loadInboxAndAvailable({ withLoading: true })}
                  aria-label="채팅방 목록 새로고침"
                  className="min-h-11 rounded-full border border-neutral-200 px-3 py-1 text-xs font-semibold text-neutral-600 hover:bg-neutral-50"
                >
                  새로고침
                </button>
              </div>
              <div className="mt-3 space-y-2">
                {inbox.map((item) => {
                    const active = selected?.kind === "thread" && selected.threadId === item.thread_id;
                    const initial = item.peer_nickname.trim().charAt(0) || "?";
                    return (
                      <button
                        key={item.thread_id}
                        type="button"
                        aria-current={active ? "true" : undefined}
                        onClick={() => selectFromList({ kind: "thread", threadId: item.thread_id })}
                        className={`w-full rounded-[22px] border px-3 py-3 text-left transition ${
                          active ? "border-rose-200 bg-rose-50/80" : "border-neutral-200 bg-white hover:bg-neutral-50"
                        }`}
                      >
                        <div className="flex items-center gap-3">
                          <div className="shrink-0">
                            <div
                              className={`flex h-12 w-12 items-center justify-center rounded-full border text-lg font-black ${avatarTone(
                                item.peer_nickname
                              )}`}
                            >
                              {initial}
                            </div>
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-start justify-between gap-3">
                              <p className="truncate text-base font-black text-neutral-900">{item.peer_nickname}</p>
                              <div className="flex shrink-0 items-center gap-2">
                                <span className="text-[11px] text-neutral-400">{formatDateTime(item.last_message_at)}</span>
                                {item.unread_count > 0 ? (
                                  <span aria-label={`읽지 않은 메시지 ${item.unread_count}개`} className="inline-flex h-6 min-w-[24px] items-center justify-center rounded-full bg-rose-500 px-2 text-[11px] font-bold text-white">
                                    {item.unread_count}
                                  </span>
                                ) : null}
                              </div>
                            </div>
                            <p className="mt-1 line-clamp-1 text-sm text-neutral-500">
                              {item.last_message || "대화를 시작해 보세요"}
                            </p>
                          </div>
                        </div>
                      </button>
                    );
                  })}
              </div>
            </section>
            ) : null}

            {availableWithoutThread.length > 0 ? (
            <section className="rounded-[24px] border border-black/5 bg-white p-4 shadow-[0_10px_24px_rgba(15,23,42,0.05)]">
              <h2 className="text-sm font-bold text-neutral-900">새로 시작할 수 있는 대화</h2>
              <div className="mt-3 space-y-2">
                {availableWithoutThread.map((item) => {
                    const active =
                      selected?.kind === "available" &&
                      selected.sourceId === item.sourceId &&
                      selected.sourceKind === item.sourceKind;
                    const initial = item.peerNickname.trim().charAt(0) || "?";

                    return (
                      <button
                        key={`${item.sourceKind}:${item.sourceId}`}
                        type="button"
                        aria-current={active ? "true" : undefined}
                        onClick={() =>
                          selectFromList({
                            kind: "available",
                            sourceKind: item.sourceKind,
                            sourceId: item.sourceId,
                            peerNickname: item.peerNickname,
                            title: item.title,
                            threadId: item.thread_id ?? null,
                          })
                        }
                        className={`w-full rounded-[22px] border px-3 py-3 text-left transition ${
                          active ? "border-sky-200 bg-sky-50" : "border-neutral-200 bg-white hover:bg-neutral-50"
                        }`}
                      >
                        <div className="flex items-center gap-3">
                          <div
                            className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full border text-lg font-black ${avatarTone(
                              item.peerNickname
                            )}`}
                          >
                            {initial}
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center justify-between gap-3">
                              <p className="truncate text-sm font-bold text-neutral-900">{item.peerNickname}</p>
                              <span className="text-[11px] text-neutral-400">{formatDateTime(item.createdAt)}</span>
                            </div>
                            <p className="mt-1 line-clamp-1 text-sm text-neutral-500">{item.title}</p>
                          </div>
                        </div>
                      </button>
                    );
                  })}
              </div>
            </section>
            ) : null}

            {showEmpty ? (
              <section className="rounded-2xl border border-neutral-200 bg-white px-4 py-8 text-center">
                <h2 className="text-base font-bold text-neutral-900">아직 대화가 없어요</h2>
                <p className="mt-1 text-sm leading-6 text-neutral-600">채팅할 수 있는 상대가 생기면 이곳에 보여요.</p>
                <Link href="/community/dating/cards" className="mt-4 inline-flex min-h-11 items-center rounded-xl border border-neutral-200 bg-white px-4 text-sm font-semibold text-[#9e1944]">
                  매칭 둘러보기
                </Link>
              </section>
            ) : null}
          </aside>

          {selected || hasRoomChoices ? (
          <section aria-label="선택한 대화" className={`min-w-0 flex-col rounded-2xl border border-neutral-200 bg-white p-3 sm:p-4 ${selected
            ? "flex h-[max(24rem,calc(100dvh-10rem))] lg:h-[72svh] lg:min-h-[32rem]"
            : "hidden lg:flex lg:min-h-72"}`}>
            {!selected ? (
              <div className="flex h-full min-h-0 items-center justify-center rounded-[20px] bg-neutral-50 text-sm text-neutral-500">
                채팅방이나 연결을 선택해 주세요.
              </div>
            ) : (
              <div className="flex h-full min-h-0 flex-col">
                <div className="shrink-0 border-b border-neutral-100 pb-3">
                  <div className="flex items-center justify-between gap-1 sm:gap-3">
                  <button type="button" onClick={backToList} aria-label="대화 목록으로 돌아가기"
                    className="mr-1 inline-flex min-h-11 shrink-0 items-center gap-1 rounded-lg px-2 text-sm font-semibold text-neutral-700 hover:bg-neutral-100 focus-visible:outline-2 focus-visible:outline-[#b41748] lg:hidden">
                    <span aria-hidden="true">‹</span> 목록
                  </button>
                  <div className="min-w-0 flex-1">
                    <h2 ref={conversationHeading} tabIndex={-1} className="scroll-mt-24 truncate text-base font-bold text-neutral-950 sm:text-lg">{selectedTitle}</h2>
                  </div>
                  {selected.kind === "thread" ? (
                    <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
                      <ChatPeerProfile key={selected.threadId} query={`thread_id=${encodeURIComponent(selected.threadId)}`} />
                      <button
                        type="button"
                        onClick={() => void handleLeave()}
                        disabled={leaving}
                        className="rounded-full border border-neutral-200 px-3 py-1.5 text-xs font-semibold text-neutral-600 hover:bg-neutral-50 disabled:opacity-50"
                      >
                        {leaving ? "처리 중..." : "나가기"}
                      </button>
                    </div>
                  ) : <ChatPeerProfile key={`${selected.sourceKind}:${selected.sourceId}`} query={`source_kind=${selected.sourceKind}&source_id=${encodeURIComponent(selected.sourceId)}`} />}
                  </div>
                  <p className="mt-2 text-xs text-neutral-500">{isClosedThread ? "상대 또는 내가 채팅을 종료했어요" : "편하게 대화를 이어가 보세요"}</p>
                </div>

                <div ref={messagesViewport} aria-label="대화 내용" onScroll={() => { const element = messagesViewport.current; if (element) nearBottom.current = element.scrollHeight - element.scrollTop - element.clientHeight < 80; }} className="min-h-0 flex-1 space-y-3 overflow-y-auto py-4">
                  {activeThreadDetail?.pagination?.has_more && <div className="text-center"><button type="button" disabled={olderLoading} onClick={() => void loadOlder()} className="min-h-10 rounded-full border border-neutral-200 bg-white px-4 text-xs font-semibold text-neutral-600 disabled:opacity-50">{olderLoading ? "불러오는 중..." : "이전 대화 보기"}</button>{olderError && <p role="alert" className="mt-2 text-xs text-rose-700">{olderError}</p>}</div>}
                  {selected.kind === "available" ? (
                    <div className="rounded-[20px] bg-neutral-50 px-4 py-5 text-sm text-neutral-600">
                      아직 시작된 채팅은 없습니다. 아래에서 첫 메시지를 보내면 채팅방이 바로 열립니다.
                    </div>
                  ) : threadLoading && !activeThreadDetail ? (
                    <div className="rounded-[20px] bg-neutral-50 px-4 py-5 text-sm text-neutral-500">
                      대화를 불러오는 중...
                    </div>
                  ) : threadError ? (
                    <div role="alert" className="rounded-[20px] border border-rose-200 bg-rose-50 px-4 py-4 text-sm text-rose-700">
                      <p>{threadError}</p>
                      <button type="button" disabled={threadLoading} onClick={() => { if (selected.kind === "thread") void syncThreadSilently(selected.threadId); }} className="mt-3 min-h-10 rounded-lg border border-rose-200 bg-white px-3 font-semibold disabled:opacity-50">
                        {threadLoading ? "불러오는 중..." : "대화 다시 불러오기"}
                      </button>
                    </div>
                  ) : !activeThreadDetail ? (
                    <p className="text-sm text-neutral-500">대화를 불러오는 중...</p>
                  ) : activeThreadDetail.messages.length === 0 ? (
                    <div className="rounded-[20px] bg-neutral-50 px-4 py-5 text-sm text-neutral-500">
                      아직 메시지가 없습니다.
                    </div>
                  ) : (
                    activeThreadDetail.messages.map((message) => {
                      const mine = message.sender_id === activeThreadDetail.thread.current_user_id;
                      return (
                        <div key={message.id} data-message-id={message.id} className={`flex ${mine ? "justify-end" : "justify-start"}`}>
                          <div
                            className={`max-w-[80%] rounded-[20px] px-4 py-3 text-sm leading-6 transition-opacity ${
                              mine ? "bg-rose-600 text-white" : "bg-neutral-100 text-neutral-800"
                            } ${message.optimistic ? "opacity-70" : "opacity-100"}`}
                          >
                            <p className="whitespace-pre-wrap break-words">{message.content}</p>
                            <p className={`mt-1 text-[11px] ${mine ? "text-white/75" : "text-neutral-400"}`}>
                              {formatDateTime(message.created_at)}
                            </p>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>

                <div className="shrink-0 border-t border-neutral-100 pt-3">
                  {isClosedThread ? (
                    <div className="mb-3 rounded-[18px] border border-neutral-200 bg-neutral-50 px-4 py-3 text-sm text-neutral-500">
                      이 채팅방은 종료되어 더 이상 메시지를 보낼 수 없습니다.
                    </div>
                  ) : null}
                  <div className="flex gap-2">
                    <textarea
                      value={compose}
                      onChange={(e) => setCompose(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                          e.preventDefault();
                          void handleSend();
                        }
                      }}
                      rows={2}
                      placeholder="메시지를 입력해 주세요"
                      disabled={!!isClosedThread}
                      className="min-h-[56px] flex-1 resize-none rounded-[18px] border border-neutral-200 bg-white px-4 py-3 text-sm text-neutral-900 outline-none placeholder:text-neutral-400"
                    />
                    <button
                      type="button"
                      disabled={!compose.trim() || !!isClosedThread || (selected.kind === "thread" && (!activeThreadDetail || !!threadError)) || (selected.kind === "available" && sending)}
                      onClick={() => void handleSend()}
                      className="min-w-[92px] rounded-[18px] bg-rose-600 px-4 py-3 text-sm font-bold text-white disabled:opacity-50"
                    >
                      보내기
                    </button>
                  </div>
                  {selected.kind === "thread" ? (
                    <div className="mt-3 rounded-[18px] border border-neutral-200 bg-neutral-50 px-3 py-2.5">
                      <button
                        type="button"
                        onClick={() => setReportPanelOpen((prev) => !prev)}
                        className="flex w-full items-center justify-between text-left"
                      >
                        <span className="text-xs font-semibold text-neutral-600">문제가 있으면 신고하기</span>
                        <span className="text-[11px] text-neutral-400">{reportPanelOpen ? "접기" : "열기"}</span>
                      </button>
                      {reportPanelOpen ? (
                        <div className="mt-3 space-y-2 border-t border-neutral-200 pt-3">
                          <div className="grid gap-2 sm:grid-cols-[180px_minmax(0,1fr)]">
                            <select
                              value={reportReason}
                              onChange={(e) =>
                                setReportReason(e.target.value as (typeof DATING_CHAT_REPORT_REASONS)[number])
                              }
                              className="h-10 rounded-xl border border-neutral-200 bg-white px-3 text-sm text-neutral-900"
                            >
                              {DATING_CHAT_REPORT_REASONS.map((reason) => (
                                <option key={reason} value={reason}>
                                  {reason}
                                </option>
                              ))}
                            </select>
                            <input
                              value={reportDetails}
                              onChange={(e) => setReportDetails(e.target.value)}
                              maxLength={300}
                              placeholder="추가 설명이 있으면 적어 주세요 (선택)"
                              className="h-10 rounded-xl border border-neutral-200 bg-white px-3 text-sm text-neutral-900 placeholder:text-neutral-400"
                            />
                          </div>
                          <div className="flex items-center justify-between gap-3">
                            <p className="text-[11px] leading-5 text-neutral-500">
                              신고 시 최근 대화 일부가 함께 저장되어 운영진이 확인합니다.
                            </p>
                            <button
                              type="button"
                              onClick={() => void handleReport()}
                              disabled={reporting}
                              className="shrink-0 rounded-full border border-rose-200 bg-white px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-50"
                            >
                              {reporting ? "신고 중..." : "신고 접수"}
                            </button>
                          </div>
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              </div>
            )}
          </section>
          ) : null}
        </div>
      </div>
    </main>
  );
}
