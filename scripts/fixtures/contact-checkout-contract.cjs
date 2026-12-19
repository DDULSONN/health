/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require("node:assert/strict");

// Reconstruct the original handlers for older fingerprint checks. Only the
// exact additions exercised in check-contact-checkout-events.cjs are allowed.
function withoutRequestMilestones(source) {
  source = source.replace(/\r\n/g, "\n");
  const myPage = source.includes("const AdminTodayPaymentSummary =");
  const indent = myPage ? "      " : "        ";
  const parts = [
    'import { recordRequestMilestone } from "@/lib/growth-analytics";\n',
    indent + '  void recordRequestMilestone(matchId);\n',
    indent + 'void recordRequestMilestone((body as { id?: unknown }).id);\n',
  ];
  for (const part of parts) {
    assert.equal(source.split(part).length, 2, "Expected a single request milestone addition: " + part);
    source = source.replace(part, "");
  }
  return source;
}
function withoutCheckoutObservations(source) {
  source = withoutRequestMilestones(source);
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
module.exports = { withoutCheckoutObservations, withoutRequestMilestones };
