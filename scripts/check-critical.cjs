/* eslint-disable @typescript-eslint/no-require-imports */
// Fail closed: sequential bounded tests, no live credentials, no network, no skipped SQL suites.
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const env = { ...process.env };
for (const key of Object.keys(env)) {
  if (/SUPABASE|SOLAPI|RESEND|TOSS|KAKAO|SERVICE_ROLE|CRON_SECRET|PAYMENT_SECRET|SMTP/i.test(key)) delete env[key];
}
const unitFiles = [
  'check-member-contact-block.cjs',
  'check-support-auto-reply.cjs',
  'check-operator-page-repair.cjs',
  'check-admin-operations-worklist.cjs',
  'check-contact-payment-order-state.cjs',
  'check-open-card-one-on-one-entry.cjs',
  'check-matching-participation.cjs',
  'check-candidate-activity-balance.cjs',
  'check-voucher-profile-ux.cjs',
  'check-onboarding-polish.cjs',
  'check-site-reliability.cjs',
  'check-payment-confirmation-diagnostics.cjs',
  'check-landing-stories.cjs',
  'check-contextual-paid-offers.cjs',
  'check-apply-credit-balance-events.cjs',
  'check-city-preview-and-card-order.cjs',
  'check-apply-credit-checkout.cjs',
  'check-love-pass-db.cjs',
  'check-love-pass-access.cjs',
  'check-love-pass-file-access.cjs',
  'check-open-card-photo-privacy.cjs',
  'check-open-card-member-only-db.cjs',
  'check-open-card-member-only-photo.cjs',
  'check-open-card-member-only-views.cjs',
  'check-love-pass-payment.cjs',
  'check-love-pass-swipe.cjs',
  'check-dating-open-quick-pass.cjs',
  'check-friend-recommendation.cjs',
  'check-friend-active-request.cjs',
  'check-release-db.cjs',
  'check-home-candidate-hides.cjs',
  'check-matching-engagement.cjs',
  'check-dating-reports.cjs',
  'check-candidate-hides.cjs',
  'check-refresh-monitor.cjs',
  'check-refresh-monitor-sql.cjs',
  'check-partial-refresh.cjs',
  'check-partial-refresh-sql.cjs',
  'check-automatic-profile-review.cjs',
  'test-dating-auto-review.cjs',
  'check-signup-verification.cjs',
  'check-signup-email-consent.cjs',
  'check-home-performance.cjs',
  'check-home-one-on-one-resilience.cjs',
  'check-dating-read-recovery.cjs',
  'check-dating-expansion-mail.cjs',
  'check-dating-1on1-expansion.cjs',
  'check-dating-1on1-scarcity-ranking.cjs',
  'check-winter-candidate-alerts.cjs',
  'check-signed-image-optimization.cjs',
  'check-signup-stories.cjs',
  'check-onboarding-user.cjs',
  'check-viewer-session-recovery.cjs',
  'check-dating-1on1-action-copy.cjs',
  'check-mypage-incoming-requests.cjs',
  'check-one-on-one-notification-status.cjs',
  'check-dating-1on1-match-journey.cjs',
  'check-dating-1on1-ui-polish.cjs',
  'check-site-button-tone.cjs',
  'check-legacy-ux.cjs',
  'check-admin-review-confirmation.cjs',
  'check-dating-sexual-text-review.cjs',
  'check-dating-contact-text-review.cjs',
  'check-dating-1on1-checked-refresh-sql.cjs',
  'check-dating-1on1-impressions.cjs',
  'check-dating-1on1-best-fit.cjs',
  'check-single-candidate-swap-sql.cjs',
  'check-city-view-region-priority.cjs',
  'check-notification-reliability.cjs',
  'check-paid-registration-status.cjs',
  'check-site-audit-fixes.cjs',
  'check-instant-registration.cjs',
  'check-growth-invites.cjs',
  'check-incoming-swipe-dismissals.cjs',
  'check-site-announcement.cjs',
  'check-all-pass-profile-offer.cjs',
  'check-contact-intro-pilot.cjs',
  'check-return-profile-reward.cjs',
  'check-first-profile-reward.cjs',
  'check-onboarding-entry.cjs',
  'check-open-card-profile-reuse-mail.cjs',
  'check-dating-photo-preparation.cjs',
  'check-dating-photo-upload.cjs',
  'check-dating-1on1-photo-slots.cjs',
  'check-dating-trust-ux.cjs',
  'check-dating-1on1-recommendations.cjs',
  'check-dating-1on1-repeat-rotation-sql.cjs',
  'check-recommendation-rotation-history.cjs',
  'check-recommendation-refresh-ui.cjs',
  'check-dating-1on1-refresh-copy.cjs',
  'check-dating-age.cjs',
  'check-dating-contact-block-sync.cjs',
  'check-auth-session-middleware.cjs',
  'check-account-recovery.cjs',
  'check-account-recovery-safety.cjs',
  'check-contact-payment-conversion.cjs',
  'check-contact-checkout-integration.cjs',
  'check-private-contact.cjs',
  'check-private-contact-client.cjs',
  'check-private-chat-inbox.cjs',
  'check-contact-presentation.cjs',
  'check-contact-care.cjs',
  'check-contact-home-notice.cjs',
  'check-admin-contact-vouchers.cjs',
  'check-contact-care-client.cjs',
  'check-payment-recovery.cjs',
  'check-payment-measurement.cjs',
  'check-revenue-journey.cjs',
  'check-admin-contact-exchanges.cjs',
  'check-dating-1on1-contact-nudge.cjs',
  'check-contact-nudge-read.cjs',
  'check-contact-greetings.cjs',
  'check-contact-nudge-reply.cjs',
  'check-chat-profile-history.cjs',
  'check-account-deletion-matching.cjs',
  'check-account-deletion-regression.cjs',
  'check-dating-1on1-sms-message.cjs',
  'check-dating-1on1-delivery-upgrade.cjs',
  'check-profiles-read-privacy.cjs',
  'check-profiles-authority-write-guard.cjs',
];
const browserFiles = [
  'check-support-browser.cjs',
  'check-love-pass-journey-browser.cjs',
  'check-love-pass-placement-browser.cjs',
  'check-mobile-navigation-browser.cjs',
  'check-contact-home-notice-browser.cjs',
  'check-one-on-one-conversion-browser.cjs',
  'check-profile-edit-browser.cjs',
  'check-payment-confirmation-browser.cjs',
  'check-contact-payment-order-state-browser.cjs',
  'check-landing-stories-browser.cjs',
  'check-contextual-paid-offers-browser.cjs',
  'check-contact-care-checkout-browser.cjs',
  'check-contact-care-recovery-browser.cjs',
  'check-friend-notice-browser.cjs',
  'check-friend-recommendation-browser.cjs',
  'check-candidate-hides-browser.cjs',
  'check-site-button-tone-browser.cjs',
  'check-legacy-ux-browser.cjs',
  'check-refresh-monitor-browser.cjs',
  'check-dating-notification-email-browser.cjs',
  'check-signup-verification-browser.cjs',
  'check-home-performance-browser.cjs',
  'check-signup-stories-browser.cjs',
  'check-signup-profile-journey-browser.cjs',
  'check-onboarding-polish-browser.cjs',
  'check-entry-profile-flow-browser.cjs',
  'check-viewer-session-browser.cjs',
  'check-dating-1on1-action-browser.cjs',
  'check-growth-invites-browser.cjs',
  'check-incoming-swipe-browser.cjs',
  'check-all-pass-profile-offer-browser.cjs',
  'check-return-profile-reward-browser.cjs',
  'check-return-credit-balance-browser.cjs',
  'check-first-profile-reward-browser.cjs',
  'check-onboarding-entry-browser.cjs',
  'check-dating-photo-browser.cjs',
  'check-dating-photo-upload-browser.cjs',
  'check-dating-1on1-photo-recovery-browser.cjs',
  'check-open-card-apply-photo-browser.cjs',
  'check-dating-trust-ux-browser.cjs',
  'check-recommendation-refresh-browser.cjs',
  'check-winter-candidates-browser.cjs',
  'check-contact-conversion-browser.cjs',
  'check-contact-nudge-read-browser.cjs',
  'check-contact-nudge-reply-browser.cjs',
  'check-contact-care-browser.cjs',
  'check-voucher-profile-browser.cjs',
  'check-admin-contact-vouchers-browser.cjs',
  'check-admin-operations-worklist-browser.cjs',
  'check-payment-measurement-browser.cjs',
  'check-revenue-journey-browser.cjs',
  'check-contact-intro-browser.cjs',
  'check-admin-contact-exchanges-browser.cjs',
  'check-admin-contact-review-browser.cjs',
  'check-admin-today-profiles-browser.cjs',
  'check-profile-writing-browser.cjs',
  'check-funnel-recovery-browser.cjs',
];
function run(args, timeout) {
  const result = spawnSync(process.execPath, args, { cwd: root, env, stdio: 'inherit', timeout });
  if (result.error) console.error(result.error.message);
  if (result.error || result.status !== 0) process.exit(result.status || 1);
}
if (process.argv.includes('--browser')) {
  env.CONTACT_CONVERSION_CSS_DIR = path.join(root, '.next/static/css');
  env.PROFILE_UX_CSS_DIR = env.CONTACT_CONVERSION_CSS_DIR;
  for (const file of browserFiles) run([path.join(__dirname, file)], 10 * 60_000);
  run([path.join(__dirname, 'check-dating-1on1-action-browser.cjs'), '--journey'], 10 * 60_000);
  run([path.join(__dirname, 'check-dating-1on1-action-browser.cjs'), '--ui-polish'], 10 * 60_000);
  run([path.join(__dirname, 'check-dating-1on1-action-browser.cjs'), '--resilience'], 10 * 60_000);
  run([path.join(__dirname, 'check-recommendation-refresh-browser.cjs'), '--expansion'], 10 * 60_000);
  run([path.join(__dirname, 'check-recommendation-refresh-browser.cjs'), '--hides'], 10 * 60_000);
  run([path.join(__dirname, 'check-recommendation-refresh-browser.cjs'), '--availability'], 10 * 60_000);
  run([path.join(__dirname, 'check-recommendation-refresh-browser.cjs'), '--engagement'], 10 * 60_000);
  run([path.join(__dirname, 'check-recommendation-refresh-browser.cjs'), '--participation'], 10 * 60_000);
  run([path.join(__dirname, 'check-recommendation-refresh-browser.cjs'), '--impressions'], 10 * 60_000);
  run([path.join(__dirname, 'check-recommendation-refresh-browser.cjs'), '--new-candidates'], 10 * 60_000);
  run([path.join(__dirname, 'check-recommendation-refresh-browser.cjs'), '--profile-state'], 10 * 60_000);
  run([path.join(__dirname, 'check-recommendation-refresh-browser.cjs'), '--single-candidate'], 10 * 60_000);
} else {
  const pglite = require.resolve('@electric-sql/pglite');
  for (const key of ['ACCOUNT_DELETION_PGLITE_PATH', 'PAYMENT_RECOVERY_PGLITE_PATH', 'PRIVACY_TEST_PGLITE_PATH', 'REVIEW_TEST_PGLITE_PATH', 'REFRESH_TEST_PGLITE_PATH']) env[key] = pglite;
  // The full offline SQL suite can exceed ten minutes on shared build machines.
  // Keep every test and fail-closed behavior; allow bounded CI headroom instead
  // of killing pending test files before they can report their results.
  run(['--require', path.join(__dirname, 'test-no-network.cjs'), '--test', '--test-concurrency=1',
    ...unitFiles.map(file => path.join(__dirname, file))], 20 * 60_000);
  run(['scripts/check-no-direct-supabase-image-urls.mjs'], 30_000);
}
console.log('Critical regression gate passed (' + (process.argv.includes('--browser') ? 'browser' : 'unit + local SQL') + ').');
