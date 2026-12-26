import Link from "next/link";

type Props = {
  title: string;
  body: string;
  href: string;
  action: string;
  loginHref?: string;
};

// A single, non-blocking next step. Auth, eligibility and drafts remain owned by the page.
export default function ProfileStartCard({ title, body, href, action, loginHref }: Props) {
  return (
    <section aria-label="내 소개 시작하기" className="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 rounded-xl bg-rose-50 px-3.5 py-2.5 sm:px-4">
      <div className="min-w-0 flex-1 basis-40 break-keep">
        <h2 className="text-sm font-bold tracking-tight text-neutral-950">{title}</h2>
        <p className="mt-0.5 text-xs leading-5 text-neutral-600">{body}</p>
      </div>
      <div className="flex flex-wrap items-center gap-x-3">
        <Link href={href} className="inline-flex min-h-11 items-center justify-center rounded-xl bg-rose-600 px-3 text-[13px] font-semibold text-white transition-colors hover:bg-rose-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-600">
          {action}
        </Link>
        {loginHref ? <Link href={loginHref} className="inline-flex min-h-11 items-center text-xs text-neutral-500 underline underline-offset-4 hover:text-neutral-800">이미 가입했어요</Link> : null}
      </div>
    </section>
  );
}
