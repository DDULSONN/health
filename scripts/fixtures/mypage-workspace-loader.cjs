/* eslint-disable @typescript-eslint/no-require-imports */
const baseLoader = require('./mypage-navigation-loader.cjs');

module.exports = function (source) {
  // Exercise the actual detail opened by the voucher shortcut. Exclude unrelated
  // lazy admin and purchase widgets, as in the other member UI fixtures.
  for (const modulePath of [
    '@/components/dating/ContactCarePanel',
    '@/components/dating/sharing/FriendShareSettings',
  ]) {
    source = source.replace(`dynamic(() => import("${modulePath}"))`, `require("${modulePath}").default`);
  }
  return baseLoader.call(this, source);
};
