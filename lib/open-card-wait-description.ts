type QueueSnapshot = { slot_limit: number; public_count: number; pending_count: number };

export function openCardWaitDescription(position?: number | null, queue?: QueueSnapshot | null) {
  const free = "순서가 되면 무료로 공개돼요.";
  if (typeof position !== "number" || !Number.isSafeInteger(position) || position <= 0) return free;
  const rank = `대기 ${position}번째예요. `;
  // Only a full queue with a consistent snapshot supports a rough estimate.
  // A slot normally opens once every 24h. Never promise a date or project
  // beyond a week: requeues, first-card boosts and capacity changes shift ranks.
  if (!queue || !Number.isSafeInteger(queue.slot_limit) || queue.slot_limit <= 0 ||
    queue.public_count !== queue.slot_limit || !Number.isSafeInteger(queue.pending_count) ||
    queue.pending_count < position) return rank + free;
  const cycles = Math.ceil(position / queue.slot_limit);
  if (cycles > 7) return rank + free;
  const wait = cycles === 1 ? "24시간 이내" : `약 ${cycles - 1}~${cycles}일 뒤`;
  return `대기 ${position}번째 · 무료 공개 예상: ${wait}. 순번에 따라 달라질 수 있어요.`;
}
