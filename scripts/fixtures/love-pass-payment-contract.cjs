/* eslint-disable @typescript-eslint/no-require-imports */
const assert = require('node:assert/strict');

// Synthetic checkout tests cover these exact additive branches. Continue to
// pin every byte of the prior checkout/disclosure contracts outside them.
const createOnly = [
  'import { createLovePassCheckout, LovePassCheckoutError } from "@/lib/dating-love-pass-checkout";\n',
  '  getLovePassSwipeStatus,\n',
  `      try {
        if (await getLovePassSwipeStatus(admin, user.id)) {
          return json(409, {
            ok: false,
            code: "SWIPE_ALREADY_INCLUDED_IN_LOVE_PASS",
            requestId,
            message: "이용 중인 연애 패스에 빠른매칭 혜택이 포함돼 있어요. 따로 결제하지 않아도 돼요.",
          });
        }
      } catch (error) {
        console.error("[toss-create] Love Pass swipe status check failed", error);
        return json(503, { ok: false, code: "SWIPE_BENEFIT_CHECK_FAILED", requestId, message: "이용 중인 혜택을 확인하지 못했어요. 잠시 후 다시 시도해 주세요." });
      }
`,
  `    if (body.productType === "dating_love_pass_30d") {
      try {
        return json(200, { ...await createLovePassCheckout(createAdminClient(), user, getBaseUrl(req), body.resumedFromOrderId), requestId });
      } catch (error) {
        if (error instanceof LovePassCheckoutError) return json(error.status, { ok: false, code: error.code, requestId, message: error.message });
        throw error;
      }
    }
`,
];

const confirmOnly = [
  'import { activateLovePassOrder, LovePassCheckoutError } from "@/lib/dating-love-pass-checkout";\n',
  '    | "dating_love_pass_30d"\n',
  `async function finalizeLovePassConfirmation(
  admin: ReturnType<typeof createAdminClient>,
  order: TossOrderRow,
  paymentKey: string,
  requestId: string,
  approvedPayment?: TossConfirmPaymentResponse,
) {
  try {
    await activateLovePassOrder(admin, order.toss_order_id, paymentKey, approvedPayment);
  } catch (error) {
    if (error instanceof LovePassCheckoutError) return json(error.status, { ok: false, code: error.code, requestId, message: error.message });
    throw error;
  }
  return json(200, {
    ok: true, requestId, orderId: order.toss_order_id, orderName: order.order_name,
    productType: order.product_type, amount: order.amount, method: approvedPayment?.method ?? null,
    alreadyConfirmed: !approvedPayment,
  });
}

`,
  `      if (order.product_type === "dating_love_pass_30d") {
        return await finalizeLovePassConfirmation(admin, order, paymentKey, requestId);
      }
`,
  `    if (order.product_type === "dating_love_pass_30d") {
      // Do not use the generic paid update. The grant and paid status for this
      // product must both commit or both roll back on duplicate/failed delivery.
      return await finalizeLovePassConfirmation(admin, order, paymentKey, requestId, payment);
    }

`,
];

// Keep every downstream historical hash intact. Pin the two new preflight
// blocks separately (including their closing braces), then reconstruct only
// the prior guards. Their behavior is exercised against isolated checkout DBs.
function withoutCheckoutGuards(source, kind) {
  function priorBlock(start, end, digest, prior) {
    const i = source.indexOf(start), j = source.indexOf(end, i);
    assert.ok(i >= 0 && j > i);
    assert.equal(require('node:crypto').createHash('sha256').update(source.slice(i,j)).digest('hex'), digest, kind + ' checkout preflight');
    return source.slice(0,i) + prior + source.slice(j);
  }
  if (kind === 'create') {
    // The 1:1 voucher switch and paid approval now claim the same checkout.
    // Verify the two guard blocks, then compare the original payment contracts.
    source = priorBlock('async function cancelReadyOrders(', 'async function recoverMoreViewAccess(',
      '6b7c421913269c1d2e7b877c83bbeb3cd93e1112e18427b8640a53ce6321d0ae',
      `async function cancelReadyOrders(admin: ReturnType<typeof createAdminClient>, orderIds: string[]) {
  if (orderIds.length === 0) return;

  const res = await admin
    .from("toss_test_payment_orders")
    .update({
      status: "canceled",
      updated_at: new Date().toISOString(),
    })
    .in("id", orderIds)
    // Discount retries retain one authoritative order until the provider confirms expiry.
    .is("product_meta->>profileAllPassOfferKey", null)
    .eq("status", "ready");

  if (res.error) {
    throw res.error;
  }
}

`);
    source = priorBlock('      const checkoutPending = () => json(409,', '      if (payerContact) {',
      '44b0783d30219caf3cdd3143648ca1948fb7dc3efef0bedabc0f194a9e8830d8', '')
      .replace('import { contactConfirmationEnded, getContactPaymentRecovery }', 'import { getContactPaymentRecovery }')
      .replace('.select("id,status,created_at,amount,product_meta,toss_order_id")', '.select("id,status,created_at,amount")')
      .replace('        .limit(9);', '        .limit(5);')
      .replace('if (readyOrderIds.length && !await cancelReadyOrders(admin, readyOrderIds, matchId, endedClaim)) return checkoutPending();',
        'await cancelReadyOrders(admin, readyOrderIds);');
    source = source.replace('  expectedNewCount?: unknown;\n  expectedLocalCount?: unknown;\n','')
      .replace(`      if (!["none", "awaiting_applicant_payment"].includes(match.contact_exchange_status)) {
        return json(409, { ok: false, code: "CONTACT_CHECKOUT_CHANGED", requestId, message: "교환 내역을 확인해 주세요. 추가 결제는 하지 마세요." });
      }
`, '');
    return priorBlock('      // Both first and additional', '      const readyOrderIds',
      'fb20cea5df57635e40df0667e4255b8853a1ed62cdda07d194a89574b46235c9',
      `      if (body.requireNewCandidates === true) {
        if (normalizeDatingCityViewSex(body.targetSex) !== targetSex) {
          return json(409, { ok: false, code: "TARGET_SEX_CHANGED", requestId, message: "프로필의 성별 정보가 변경되었습니다. 새로고침 후 후보를 다시 확인해주세요." });
        }
        const preview = await getCityViewPurchasePreview(admin, user.id, province, targetSex);
        if (preview.newCount === 0) {
          return json(409, { ok: false, code: "NO_NEW_CANDIDATES", requestId, message: "현재 새로 열람할 후보가 없습니다. 나중에 다시 확인해주세요." });
        }
      }

`);
  }
  source = source.replace('import { contactOrderMatchId } from "@/lib/contact-payment-order-state";\nimport { getContactExchangeBlockedPeers } from "@/lib/contact-care-targets";\n','')
    .replace('    const alreadyPaid = async () => {','    if (order.status === "paid") {')
    .replace('    };\n\n    if (order.status === "paid") return await alreadyPaid();\n','    }\n\n');
  return priorBlock('      const matchId = contactOrderMatchId(order);','    const recoveredOfferPayment =',
    '60c07c4f62c3a96fc6356ed9cc095c0b0fd797a80ec55c6d429ecfacb6356b24',
    `      const matchId = (typeof order.product_meta?.matchId === "string" ? order.product_meta.matchId.trim() : "") || order.product_ref_id?.trim();
      const storedContact = order.product_meta?.payerContact == null ? null : parsePayerContact(order.product_meta.payerContact);
      if (storedContact) await preflightPrivateContact(admin, matchId ?? "", user.id, storedContact.instagram);
      const pairRes = await admin.from("dating_1on1_match_proposals")
        .select("source_card_id,candidate_card_id,source_user_id,candidate_user_id").eq("id", matchId ?? "").maybeSingle();
      if (pairRes.error) throw pairRes.error;
      if (!pairRes.data || ![pairRes.data.source_user_id, pairRes.data.candidate_user_id].includes(user.id) ||
        !await isOneOnOnePairAgeEligible(admin, pairRes.data)) {
        return json(409, { ok: false, code: "DATING_AGE_INELIGIBLE", requestId, message: DATING_AGE_INELIGIBLE_MESSAGE });
      }
    }
`);
}

function withoutLovePassPaymentAdditions(source, kind) {
  // Compare the original checkout contract byte-for-byte after removing only
  // the pinned measurement additions. Reject any edits or extra hooks.
  if (kind === 'create' && source.includes('queueAdKekeOutcome')) {
    const normalized = source.replace(/\r\n/g, '\n');
    const digest = require('node:crypto').createHash('sha256').update(normalized).digest('hex');
    require('node:assert/strict').equal(digest, 'a99e06ea4ed871b3fc3566213e75b3f9d6f31adaa48a45a4226aa4971140aae5', 'Exact checkout and measurement integration');
    source = normalized
      .replace('import { queueAdKekeOutcome } from "@/lib/adkeke/outcomes";\n', '')
      .replace('const { user, authMode } = await getRequestAuthContext(req);', 'const { user } = await getRequestAuthContext(req);')
      .replace("        const admin = createAdminClient();\n        const checkout = await createLovePassCheckout(admin, user, getBaseUrl(req), body.resumedFromOrderId);\n        if (\"orderId\" in checkout && checkout.reusedOrder === false && body.resumedFromOrderId === undefined) {\n          queueAdKekeOutcome(req, admin, user.id, authMode, \"checkout\", checkout.orderId);\n        }\n        return json(200, { ...checkout, requestId });",
        '        return json(200, { ...await createLovePassCheckout(createAdminClient(), user, getBaseUrl(req), body.resumedFromOrderId), requestId });')
      .replace('    if (authMode === "cookie") queueAdKekeOutcome(req, admin, user.id, authMode, "checkout", tossOrderId);\n', '');
  }
  source = source.replace(/\r\n/g, '\n');
  source = withoutCheckoutGuards(source, kind);
  for (const addition of kind === 'create' ? createOnly : confirmOnly) {
    assert.equal(source.split(addition).length, 2, 'Exact reviewed love-pass checkout addition: ' + kind);
    source = source.replace(addition, '');
  }
  return source;
}

function withoutLovePassMypageAdditions(source) {
  source = source.replace(/\r\n/g, '\n');
  // The optional membership setting must not change any existing control.
  // Accept only one import and the exact gated component at the reviewed
  // location, then run the unchanged payment and admin fingerprints.
  if (source.includes('MeasurementPreference')) {
    const lines = [
      ['import MeasurementPreference from "@/components/MeasurementPreference";\n' +
        'import SignupMeasurementPreference from "@/components/SignupMeasurementPreference";\n',
        'import AdminSupportAttention from "@/components/admin/AdminSupportAttention";'],
      ['      {showSettingsSection && process.env.NEXT_PUBLIC_ADKEKE_PREFERENCES === "1" && <MeasurementPreference />}\n' +
        '      {showSettingsSection && oneOnOneReplaceViewerId && <SignupMeasurementPreference key={oneOnOneReplaceViewerId} viewer={oneOnOneReplaceViewerId} />}\n',
        '      {showSettingsSection && (\n      <section className="mb-4 rounded-xl border border-neutral-200 bg-white px-4 py-3 text-xs text-neutral-600">'],
    ];
    for (const [line, next] of lines) {
      assert.equal(source.split(line + next).length, 2, 'Exact opt-in placement');
      source = source.replace(line + next, next);
    }
    assert.doesNotMatch(source, /MeasurementPreference|ADKEKE_PREFERENCES/);
  }
  // Confirm both labels stay after the existing product/paid-status guards
  // and that only paid orders link to their own report. Remove these exact
  // additions before checking the original payment and admin contracts.
  const saju = [
    ['  if (order.product_type === "love_fortune_detail") return "연애운 상세 분석";\n',
      '  if (order.product_type === "saju_report") return "연애·결혼 사주";\n'],
    ['  if (order.product_type === "love_fortune_detail") return "연애운 상세 분석 이용권 반영 완료";\n',
      '  if (order.product_type === "saju_report") return "사주 풀이 저장 완료";\n'],
    [`                                매출전표 보기
                              </a>
                            ) : null}
`, `                            {order.status === "paid" && order.product_type === "saju_report" ? (
                              <Link href={"/saju?orderId=" + encodeURIComponent(order.toss_order_id)} prefetch={false} className="inline-flex min-h-11 items-center px-2 font-semibold text-emerald-800 underline underline-offset-4">
                                내 사주 풀이 다시 보기
                              </Link>
                            ) : null}
`],
  ];
  for (const [before, addition] of saju) {
    assert.equal(source.split(before + addition).length, 2, 'Exact reviewed saju MyPage addition and placement');
    source = source.replace(before + addition, before);
  }
  // Only undo the two reviewed basket UI lines. Keep every existing payment,
  // matching, and contact-disclosure action protected by the same snapshot.
  const basketImport = 'import FriendRecommendButton, { FriendRecommendationBasketButton } from "@/components/dating/sharing/FriendRecommendButton";\n';
  const basketMount = '        <h2 className="mb-3 text-base font-bold text-neutral-950">1:1 진행 내역</h2>\n        <FriendRecommendationBasketButton />\n';
  assert.equal(source.split(basketImport).length, 2, 'Exact friend recommendation basket import');
  assert.equal(source.split(basketMount).length, 2, 'Render the friend basket once in the 1:1 history section');
  source = source.replace(basketImport, 'import FriendRecommendButton from "@/components/dating/sharing/FriendRecommendButton";\n')
    .replace(basketMount, basketMount.slice(0, basketMount.indexOf('        <FriendRecommendationBasketButton')));
  const additions = [
    '  if (order.product_type === "dating_love_pass_30d") return "짐툴 연애 패스";\n',
    '  if (order.product_type === "dating_love_pass_30d") return "연애 패스 혜택 적용 완료";\n',
    `        amount?: number;
        alreadyActive?: boolean;
      };
      if (res.ok && body.ok && order.product_type === "dating_love_pass_30d" && body.alreadyActive) {
        window.location.href = "/dating/love-pass";
        return;
      }
      if (!res.ok || body.ok === false || !body.checkoutUrl) {
`,
    `                                      : order.product_type === "dating_love_pass_30d"
                                        ? "짐툴 연애 패스"
`,
    `                            {order.status === "paid" && order.product_type === "dating_love_pass_30d" ? (
                              <Link href="/dating/love-pass" prefetch={false} className="inline-flex min-h-11 items-center px-2 font-semibold text-emerald-800 underline underline-offset-4">
                                연애 패스 상태 확인
                              </Link>
                            ) : null}
`,
  ];
  for (const [index, addition] of additions.entries()) {
    assert.equal(source.split(addition).length, 2, 'Exact reviewed love-pass MyPage addition: ' + (index + 1));
    const previous = index === 2 ? `        amount?: number;
      };
      if (!res.ok || body.ok === false || !body.checkoutUrl) {
` : '';
    source = source.replace(addition, previous);
  }
  return withoutSingleCandidateMypageChanges(source);
}

// Recommendation-only UI has its own browser coverage. Validate the exact edits
// before hashing every remaining MyPage byte, including payment/disclosure.
function withoutSingleCandidateMypageChanges(source) {
  const changes = [
    // Review only the account key and existing in-flight IDs, not the request
    // filter, its actions, or any payment/reveal markup.
    ['            <OneOnOneIncomingRequests\n              key={oneOnOneReplaceViewerId}\n              processingIds={processingOneOnOneMatchIds}\n              viewerId={oneOnOneReplaceViewerId}\n              sourceRegion={myOneOnOneCards.find(card => !card.archived && card.status !== "rejected")?.region}\n',
      '            <OneOnOneIncomingRequests\n'],
    ['import OneOnOneCandidateReplaceButton from "@/components/dating/OneOnOneCandidateReplaceButton";\n', ''],
    ['import OneOnOneCandidateAvailabilityNotice, { firstWaitingSingleCandidateGroup } from "@/components/dating/OneOnOneCandidateAvailabilityNotice";\n', ''],
    ['import { eligibleForSingleCandidateRefresh, useOneOnOneCandidateReplace, type SingleCandidateRefreshFields } from "@/lib/use-one-on-one-candidate-replace";\n', ''],
    ['type MyOneOnOneAutoRecommendationGroup = SingleCandidateRefreshFields & {\n', 'type MyOneOnOneAutoRecommendationGroup = {\n'],
    ['  source_card_id: string;\n  source_card_status?: "submitted" | "reviewing" | "approved" | "rejected";\n', '  impression_ticket?: string | null;\n  source_card_id: string;\n  source_card_status?: "submitted" | "reviewing" | "approved" | "rejected";\n'],
    ['  const oneOnOneReplaceIdentityRef = useRef<string | null>(null);\n  const [oneOnOneReplaceViewerId, setOneOnOneReplaceViewerId] = useState<string | null>(null);\n', ''],
    ['      oneOnOneReplaceIdentityRef.current = next;\n      setOneOnOneReplaceViewerId(next);\n', ''],
    [`  const { replace: replaceOneOnOneCandidate, busy: singleRefreshBusy, notice: singleRefreshNotice } = useOneOnOneCandidateReplace({
    identity: oneOnOneReplaceIdentityRef, viewerId: oneOnOneReplaceViewerId, locks: oneOnOneRefreshLocksRef,
    needsReload: oneOnOneRefreshNeedsReloadRef, reload: () => reloadOneOnOneRecommendations(true, true),
    onReadFailure: setOneOnOneRefreshReadError,
  });

`, ''],
    ['    if (oneOnOneRefreshLocksRef.current.has(sourceCardId) || processingOneOnOneAutoKeys.includes(actionKey)) return;\n', '    if (processingOneOnOneAutoKeys.includes(actionKey)) return;\n'],
    ['    if (oneOnOneRefreshLocksRef.current.has(sourceCardId) || processingOneOnOneFavoriteKeys.includes(actionKey)) return;\n', '    if (processingOneOnOneFavoriteKeys.includes(actionKey)) return;\n'],
    ['blocked={!canRefreshAutoRecommendations || Boolean(oneOnOneRefreshReadError) || singleRefreshBusy?.sourceCardId === item.id}', 'blocked={!canRefreshAutoRecommendations || Boolean(oneOnOneRefreshReadError)}'],
    [`                        {singleRefreshNotice?.sourceCardId === item.id ? <p role="status" className="mt-2 rounded-lg bg-neutral-50 px-3 py-2 text-xs leading-5 text-neutral-700">{singleRefreshNotice.message}</p> : null}
`, ''],
    ['  const waitingSingleCandidateGroup = firstWaitingSingleCandidateGroup(myOneOnOneAutoRecommendations, singleRefreshNotice);\n', ''],
    [`                        {waitingSingleCandidateGroup === autoRecommendationGroup && pageSectionTab === "matching" &&
                          showMatchingGroup(matchingFilter, "one_on_one", myOneOnOneCards.length) && !isArchivedOneOnOneCard && !accountBanStatus?.is_banned &&
                          !singleRefreshBusy && !refreshingOneOnOneRecommendationIds.length && !oneOnOneRefreshReadError &&
                          !processingOneOnOneAutoKeys.length && !processingOneOnOneFavoriteKeys.length && !processingOneOnOneMatchIds.length &&
                          !processingOneOnOneContactExchangeIds.length && !processingOneOnOneNudgeIds.length ?
                          <OneOnOneCandidateAvailabilityNotice group={autoRecommendationGroup} viewerId={oneOnOneReplaceViewerId} identity={oneOnOneReplaceIdentityRef}
                            onRead={() => { void reloadOneOnOneRecommendations(true, true).catch(() => setOneOnOneRefreshReadError("추천 후보를 불러오지 못했어요. 잠시 후 다시 확인해 주세요.")); }} /> : null}
`, ''],
    ['                            const replacing = singleRefreshBusy?.sourceCardId === item.id;\n', ''],
    ['disabled={processing || replacing}', 'disabled={processing}'],
    ['disabled={processing || replacing || processingOneOnOneFavoriteKeys.includes(actionKey)}', 'disabled={processing || processingOneOnOneFavoriteKeys.includes(actionKey)}'],
    ['disabled={processing || replacing || refreshingAutoRecommendations || processingOneOnOneFavoriteKeys.includes(actionKey)}', 'disabled={processing || refreshingAutoRecommendations || processingOneOnOneFavoriteKeys.includes(actionKey)}'],
    [`                                  {!isArchivedOneOnOneCard && oneOnOneReplaceViewerId && autoRecommendationGroup && eligibleForSingleCandidateRefresh(autoRecommendationGroup, card.id) ?
                                    <OneOnOneCandidateReplaceButton busy={replacing && singleRefreshBusy?.candidateId === card.id}
                                      disabled={Boolean(singleRefreshBusy) || refreshingAutoRecommendations || Boolean(oneOnOneRefreshReadError) || processingOneOnOneAutoKeys.length > 0 || processingOneOnOneFavoriteKeys.length > 0}
                                      onClick={() => { void replaceOneOnOneCandidate(autoRecommendationGroup, card.id); }} /> : null}
`, ''],
  ];
  for (const [index, [next, previous]] of changes.entries()) {
    assert.equal(source.split(next).length, 2, 'Exact reviewed single candidate MyPage edit: ' + (index + 1));
    source = source.replace(next, previous);
  }
  return source;
}

function withoutSingleCandidateHomeChanges(source) {
  source = source.replace(/\r\n/g, '\n');
  const changes = [
    ['import { useOneOnOneCandidateReplace } from "@/lib/use-one-on-one-candidate-replace";\n', ''],
    ['  const oneOnOneReplaceIdentityRef = useRef<string | null>(null);\n', ''],
    ['        oneOnOneReplaceIdentityRef.current = state.status === "authenticated" ? state.userId : null;\n', ''],
    ['        oneOnOneReplaceIdentityRef.current = null;\n', ''],
    [`  const reloadOneOnOneRecommendationsOnly = useCallback(async () => {
    if (!viewerLoggedIn || !draftUserId || oneOnOneReplaceIdentityRef.current !== draftUserId) throw new Error("로그인 상태를 다시 확인해 주세요.");
    let updated = false;
    await oneOnOneRecommendationsRequest.run({
      replace: true,
      start: () => { setOneOnOneRecommendationsLoading(true); setOneOnOneRecommendationsError(""); },
      load: async (signal) => {
        const { response, body } = await fetchClientJson<unknown>(
          "/api/dating/1on1/recommendations/my", { cache: "no-store", signal }, 15000,
        );
        if (response.status === 401 || response.status === 403) throw new Error("one_on_one_auth_required");
        if (!response.ok || !isOneOnOneRecommendationPayload(body)) throw new Error("후보 조회 응답을 확인하지 못했어요.");
        return (body as { items: OneOnOneHomeState["recommendations"] }).items;
      },
      commit: (items) => {
        if (oneOnOneReplaceIdentityRef.current !== draftUserId) return;
        setOneOnOneRecommendations(old => items.map(item => reconcileBrowseGroup(item, old.find(g => g.source_card_id === item.source_card_id))));
        oneOnOneRefreshNeedsReloadRef.current = false;
        updated = true;
      },
      fail: (error) => {
        if (oneOnOneReplaceIdentityRef.current !== draftUserId) return;
        setOneOnOneRecommendations([]);
        setOneOnOneRecommendationsError("추천 후보를 불러오지 못했어요. 잠시 후 다시 확인해 주세요.");
        if (error instanceof Error && error.message === "one_on_one_auth_required") {
          oneOnOneHomeRequest.cancel();
          setOneOnOneHome(null);
          setOneOnOneHomeViewerId(null);
          setOneOnOneHomeLoading(false);
          setOneOnOneHomeError("로그인 상태와 이용 권한을 다시 확인해 주세요.");
        }
      },
      finish: () => setOneOnOneRecommendationsLoading(false),
    });
    if (!updated) throw new Error("새 후보 명단을 불러오지 못했어요.");
  }, [viewerLoggedIn, draftUserId, oneOnOneHomeRequest, oneOnOneRecommendationsRequest]);

`, ''],
    [`  const { replace: replaceOneOnOneCandidate, busy: singleRefreshBusy, notice: singleRefreshNotice } = useOneOnOneCandidateReplace({
    identity: oneOnOneReplaceIdentityRef, viewerId: draftUserId, locks: oneOnOneRefreshLocksRef,
    needsReload: oneOnOneRefreshNeedsReloadRef, reload: reloadOneOnOneRecommendationsOnly,
    onReadFailure: setOneOnOneRecommendationsError,
  });

`, ''],
    ['      if (oneOnOneRefreshLocksRef.current.has(sourceCardId) || processingOneOnOneAutoKeys.includes(actionKey)) return;\n', '      if (processingOneOnOneAutoKeys.includes(actionKey)) return;\n'],
    ['          onRetryRecommendations={() => { void reloadOneOnOneRecommendationsOnly().catch(() => {}); }}\n', ''],
    [`          onReplaceCandidate={replaceOneOnOneCandidate}
          singleRefreshBusy={singleRefreshBusy}
          singleRefreshNotice={singleRefreshNotice}
          singleRefreshViewerId={draftUserId}
          singleRefreshIdentity={oneOnOneReplaceIdentityRef}
`, ''],
  ];
  for (const [index, [next, previous]] of changes.entries()) {
    assert.equal(source.split(next).length, 2, 'Exact reviewed single candidate Home edit: ' + (index + 1));
    source = source.replace(next, previous);
  }
  return source;
}

function withoutSingleCandidatePanelChanges(source) {
  source = source.replace(/\r\n/g, '\n');
  const changes = [
    ['import OneOnOneCandidateReplaceButton from "@/components/dating/OneOnOneCandidateReplaceButton";\n', ''],
    ['import OneOnOneCandidateAvailabilityNotice, { firstWaitingSingleCandidateGroup } from "@/components/dating/OneOnOneCandidateAvailabilityNotice";\n', ''],
    ['import { eligibleForSingleCandidateRefresh, type SingleCandidateRefreshFields, type SingleCandidateRefreshNotice } from "@/lib/use-one-on-one-candidate-replace";\n', ''],
    ['type OneOnOneRecommendationGroup = SingleCandidateRefreshFields & {\n', 'type OneOnOneRecommendationGroup = {\n'],
    ['  expansion_enabled?: boolean;\n  source_card_status?: string;\n', '  impression_ticket?: string | null;\n  expansion_enabled?: boolean;\n  source_card_id?: string;\n  source_card_status?: string;\n'],
    ['  onReplaceCandidate,\n  singleRefreshBusy,\n  singleRefreshNotice,\n  singleRefreshViewerId,\n  singleRefreshIdentity,\n', ''],
    ['  onRetryRecommendations,\n', ''],
    ['  onRetryRecommendations?: () => void;\n', ''],
    ['data-recommendation-retry onClick={onRetryRecommendations ?? onReload}', 'data-recommendation-retry onClick={onReload}'],
    [`  onReplaceCandidate?: (group: SingleCandidateRefreshFields, candidateId: string, ageRange?: CandidateAgeRange) => Promise<void>;
  singleRefreshBusy?: { sourceCardId: string; candidateId: string } | null;
  singleRefreshNotice?: SingleCandidateRefreshNotice | null;
  singleRefreshViewerId?: string | null;
  singleRefreshIdentity?: import("react").RefObject<string | null>;
`, ''],
    ['                    const replacing = singleRefreshBusy?.sourceCardId === sourceCardId;\n', ''],
    ['disabled={!canSelect || replacing || refreshing || processingAutoKeys.length > 0 || favoriteBusyKeys.includes(actionKey)}', 'disabled={!canSelect || refreshing || processingAutoKeys.length > 0 || favoriteBusyKeys.includes(actionKey)}'],
    ['disabled={!canSelect || refreshing || replacing || processingAutoKeys.includes(actionKey) || favoriteBusyKeys.includes(actionKey)}', 'disabled={!canSelect || refreshing || processingAutoKeys.includes(actionKey) || favoriteBusyKeys.includes(actionKey)}'],
    ['disabled={!canSelect || refreshing || replacing || processingAutoKeys.length > 0}', 'disabled={!canSelect || refreshing || processingAutoKeys.length > 0}'],
    [`                            {!additional && onReplaceCandidate && eligibleForSingleCandidateRefresh(group, candidateId) ?
                              <OneOnOneCandidateReplaceButton busy={replacing && singleRefreshBusy?.candidateId === candidateId}
                                disabled={!ageValid || Boolean(singleRefreshBusy) || refreshing || processingAutoKeys.length > 0 || favoriteBusyKeys.length > 0 || Boolean(error)}
                                onClick={() => { void onReplaceCandidate(group, candidateId, refreshAgeRange); }} /> : null}
`, ''],
    ['blocked={!ageValid || !canRefresh || replacing || favoriteBusyKeys.length > 0 || processingAutoKeys.length > 0}', 'blocked={!canRefresh || favoriteBusyKeys.length > 0 || processingAutoKeys.length > 0}'],
    [`                        {singleRefreshNotice?.sourceCardId === sourceCardId ? <p role="status" className="mt-2 rounded-lg bg-neutral-50 px-3 py-2 text-xs leading-5 text-neutral-700">{singleRefreshNotice.message}</p> : null}
`, ''],
    ['  const waitingSingleCandidateGroup = customizedView ? undefined : firstWaitingSingleCandidateGroup(displayedGroups, singleRefreshNotice);\n', ''],
    [`                        {group === waitingSingleCandidateGroup && viewerLoggedIn && !sessionError && !singleRefreshBusy && !refreshingRecommendationIds.length &&
                          !processingAutoKeys.length && !processingMatchIds.length && !processingContactIds.length &&
                          !processingNudgeIds.length && !favoriteBusyKeys.length ?
                          <OneOnOneCandidateAvailabilityNotice group={group} viewerId={singleRefreshViewerId} identity={singleRefreshIdentity} onRead={onRetryRecommendations} /> : null}
`, ''],
  ];
  for (const [index, [next, previous]] of changes.entries()) {
    assert.equal(source.split(next).length, 2, 'Exact reviewed single candidate Home panel edit: ' + (index + 1));
    source = source.replace(next, previous);
  }
  return source;
}

module.exports = { withoutLovePassPaymentAdditions, withoutLovePassMypageAdditions, withoutSingleCandidateHomeChanges, withoutSingleCandidatePanelChanges };
