import { getMaxDatingBirthYear } from "@/lib/dating-age";
import SajuClient from "./SajuClient";

export default async function Page({ searchParams }: { searchParams: Promise<{ orderId?: string | string[] }> }) {
  const { orderId } = await searchParams;
  const id = typeof orderId === "string" ? orderId : "";
  return <SajuClient key={id} orderId={id} maxYear={getMaxDatingBirthYear()}
    openingSoon={!process.env.SAJU_CHECKOUT_ENABLED} />;
}
