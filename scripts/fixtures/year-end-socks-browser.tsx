import { createRoot } from "react-dom/client";
import { SocksEvent } from "@/components/events/SocksEvent";
import { SocksEventAdmin } from "@/components/admin/SocksEventAdmin";

createRoot(document.getElementById("root")!).render(
  location.pathname === "/admin/events/socks" ? <SocksEventAdmin /> : <SocksEvent />,
);
