/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");

// Reconstruct the original handlers for older fingerprint checks. Only the
// exact additions exercised in check-contact-checkout-events.cjs are allowed.
function withoutCheckoutObservations(source) {
  source = source.replace(/\r\n/g, "\n");
  const myPage = source.includes("const AdminTodayPaymentSummary =");
  const indent = myPage ? "      " : "        ";
  const parts = [
    'import { observeContactRedirect } from "@/lib/contact-checkout-client";\n',
    indent + "if (body.orderId) observeContactRedirect(body.orderId);\n",
  ];
  if (myPage) parts.push(
    'import type { ContactCheckoutDays } from "@/lib/admin-contact-checkout";\n',
    'const AdminContactCheckout = dynamic(() => import("@/components/admin/AdminContactCheckout"));\n',
    "  contactCheckoutDays: ContactCheckoutDays;\n",
    "            contactCheckoutDays?: ContactCheckoutDays;\n",
    "            contactCheckoutDays: body.contactCheckoutDays ?? [],\n",
    "                <AdminContactCheckout days={adminPaymentCenter.contactCheckoutDays} />\n\n",
  );
  for (const part of parts) {
    assert.equal(source.split(part).length, 2, "Expected a single checkout observation addition: " + part);
    source = source.replace(part, "");
  }
  const typed = indent + "  orderId?: string;\n" + indent + "  fulfilledWithoutPayment?: boolean;";
  assert.equal(source.split(typed).length, 2);
  return source.replace(typed, indent + "  fulfilledWithoutPayment?: boolean;");
}
module.exports = { withoutCheckoutObservations };
