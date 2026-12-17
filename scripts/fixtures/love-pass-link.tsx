import type { AnchorHTMLAttributes } from "react";

export default function JourneyLink({ prefetch: _prefetch, ...props }: AnchorHTMLAttributes<HTMLAnchorElement> & { prefetch?: boolean }) {
  return <a {...props} />;
}
