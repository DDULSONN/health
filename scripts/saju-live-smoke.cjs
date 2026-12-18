/* eslint-disable @typescript-eslint/no-require-imports */
// Manual, one synthetic SDK call. Never run during build or CI; no account, DB or payment.
const {load} = require("./fixtures/contact-checkout-runtime.cjs");
function snapshot() {
  const common = { "@fullstackfamily/manseryeok": require("@fullstackfamily/manseryeok"), "./types": load("lib/saju/types.ts") };
  const deps = { ...common, "./chart": load("lib/saju/chart.ts", common) };
  for (const file of ["cycles", "months", "partnership", "portraits", "habits", "affinity"]) {
    deps["./" + file] = load("lib/saju/" + file + ".ts", deps);
  }
  return load("lib/saju/report.ts", deps).buildSajuReport(
    {date:"1996-08-19",time:"17:42"}, new Date("2026-12-18T04:00Z"),
  );
}
async function main() {
  if (process.argv[2] !== "--live" || !(process.env.VERCEL_OIDC_TOKEN || process.env.AI_GATEWAY_API_KEY)) {
    throw new Error("ExplicitLiveFlagAndGatewayAuthRequired");
  }
  const { generateSajuReading } = load("lib/saju/interpretation.ts");
  const result = await generateSajuReading(snapshot());
  if (!result) throw new Error("ReadingValidationFailed");
  console.log("Validated synthetic response:", result);
}
main().catch(error => {
  console.error(error.name, error.statusCode ?? "-", String(error.message).split("\n")[0].slice(0,130).replace(/\S{25,}/g, "[omitted]"));
  process.exitCode = 1;
});
