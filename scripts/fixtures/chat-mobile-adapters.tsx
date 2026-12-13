import type { ReactNode } from "react";

type RealtimeHandler = (payload: { new: unknown }) => void;
const callbacks = new Map<string, RealtimeHandler[]>();
const dispatch = (event: Event) => {
  const { channel, message } = (event as CustomEvent<{ channel: string; message: unknown }>).detail;
  for (const listener of callbacks.get(channel) ?? []) listener({ new: message });
};
window.addEventListener("fixture-chat-incoming", dispatch);

const client = {
  auth: { getUser: async () => ({ data: { user: { id: "fixture-member" } } }) },
  channel(name: string) {
    const listeners: RealtimeHandler[] = [];
    const channel = {
      fixtureName: name,
      on(_event: string, filter: { event: string }, handler: RealtimeHandler) {
        if (filter.event === "INSERT") listeners.push(handler);
        return channel;
      },
      subscribe() { callbacks.set(name, listeners); return channel; },
    };
    return channel;
  },
  removeChannel: async (channel: { fixtureName: string }) => { callbacks.delete(channel.fixtureName); },
};
export const createClient = () => client;

export default function FakeLink({ children, href, className }: { children: ReactNode; href: string; className?: string }) {
  return <a href={href} className={className}>{children}</a>;
}
