import { redirect } from "next/navigation";
import { SocksEventAdmin } from "@/components/admin/SocksEventAdmin";
import { getServerUserAndAdminStatus } from "@/lib/admin";

export const metadata = { title: "양말 이벤트 관리" };

export default async function SocksEventAdminPage() {
  const { user, isAdmin } = await getServerUserAndAdminStatus();
  if (!user) redirect("/login?next=%2Fadmin%2Fevents%2Fsocks");
  if (!isAdmin) redirect("/");

  return <SocksEventAdmin />;
}
