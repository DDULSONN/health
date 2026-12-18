# 연애·결혼 사주 웹 결제

토스 단건 1,000원(`saju_report`). 기존 연애운 관리자 상품, 소개팅 상품, 앱 스토어 상품과 별개다.

출시 전에는 `NEXT_PUBLIC_SAJU_VISIBLE`을 설정하지 않는다. 이 상태에서는 공개 링크·사이트맵·상품 안내를 노출하지 않고 `/saju` 하위 주소는 404, 신규 주문은 비활성화한다. 공개하려면 이 값을 `true`로 설정하고 다시 빌드한다. 결제 활성화는 별도다. 판매 개시 후 구매자의 재열람을 유지하면서 판매만 멈출 때는 공개 설정을 유지하고 `SAJU_CHECKOUT_ENABLED=false`만 적용한다.

웹 로그인 → 생년월일·시각 입력 및 즉시 제공 동의 → 토스 결제 → 결제한 계정에서 풀이 열람 순서다. 결제 전에는 소개와 가격만 표시한다. 같은 입력으로 결제한 주문은 결제창을 다시 열지 않는다. 예전 `/saju/sample` 링크는 상품 화면으로 이동하며 `POST /api/saju/preview`는 410으로 종료한다.

1. 테스트 DB에 기존 결제 테이블과 `supabase/sql/saju_reports.sql`을 순서대로 적용한다. 기존 상품 제약이 없으면 적용이 중단된다. 관리자 권한의 서비스 키는 서버에만 둔다.
2. 운영에서는 `NEXT_PUBLIC_SITE_URL=https://helchang.com`과 운영용 `TOSS_SECRET_KEY`(`live_sk_`)가 필요하다. 검증 환경에서는 HTTPS 웹 원본과 **테스트용** 토스 키(`test_sk_`)만 사용한다. `TOSS_SECRET_KEY`가 `TOSS_TEST_SECRET_KEY`보다 우선한다. `SAJU_FINGERPRINT_KEY`는 32자 이상의 독립적인 무작위 비밀값으로 설정한다. 같은 계정·같은 양력 환산일·같은 시각을 판별하는 데 쓰므로 재배포 때 바꾸지 않는다. 변경 시 중복 주문 방지가 끊긴다.
3. 위 조건을 갖춘 뒤 서버에서만 `SAJU_CHECKOUT_ENABLED=true`로 설정한다. 미설정은 출시 준비 상태, `false`는 판매 중지다. Vercel에서 운영 변수 변경 후에는 해당 설정으로 다시 배포하고 비로그인 웹의 `GET /api/saju/orders`에서 `enabled`가 기대와 맞는지 확인한다. 로그인 쿠키가 있는 웹 사용자가 구매하며, 앱 전용 인증과 감지된 앱 내 웹뷰는 판매 대상에서 제외된다. 별도 스토어 상품은 등록하지 않는다.
4. `node --test scripts/check-saju-orders.cjs scripts/check-saju-refund.cjs`로 모의 토스와 임시 PostgreSQL에서 검증한다. 별도 테스트 환경에서는 결제 취소 후 재진입, 동일 입력 두 번 제출, 성공 화면 → 내 사주 풀이 보기, 다른 계정 접근 거부, 전액 환불 후 열람 차단까지 확인한다. 카드 승인은 됐는데 DB 저장이 지연되면 같은 입력으로 조회하여 기존 토스 주문을 대조하고 임의로 새 주문을 만들지 않는다.
5. 판매만 중단하려면 `SAJU_CHECKOUT_ENABLED=false`로 바꾼다. 완료 주문 목록·상세 조회와 이미 열린 결제의 승인은 유지된다. 판매 중지는 기존 주문 삭제나 환불이 아니다.

입력 원문을 주문이나 URL에 넣지 않는다. 구매 시도 시 별도 서버 전용 테이블에 개인별 HMAC과 풀이 스냅숏이 저장된다. 전액 환불·취소 또는 주문/계정 삭제 시 해당 스냅숏도 삭제된다. 브라우저 취소 콜백만으로는 주문을 종료하지 않는다. 토스 상점의 온라인 사주 상품 취급 가능 여부와 방치된 미승인 주문의 보관·파기 기준을 확인한 뒤 신규 판매를 켠다. 미승인 대기 중에는 결제 대조를 위해 스냅숏이 남는다. 토스 승인 여부가 불명확하다면 시간 경과만으로 삭제하거나 환불하지 않는다.

## 선택형 AI 맞춤 해석

실모델 검증은 연결된 프로젝트의 개발 환경에서만 `vercel env run --project <프로젝트 ID> -e development -- node scripts/saju-live-smoke.cjs --live`로 수행한다. 실제 호출 1회로 비용이 생길 수 있으므로 자동 검사에는 포함하지 않는다. 가상 입력만 쓰며 주문 저장이나 결제는 하지 않는다.

- Node.js 22 이상. `saju_reports.sql` 다음에 `supabase/sql/saju_ai.sql`을 적용한다. 기존 주문 상세 조회 함수가 바뀌므로 기본 SQL을 다시 적용했다면 AI SQL도 다시 적용한다. AI SQL만으로는 판매나 생성이 켜지지 않는다.
- 서버에서만 `SAJU_AI_ENABLED=true`를 설정한다. Vercel AI Gateway 인증은 서버의 `AI_GATEWAY_API_KEY` 또는 Vercel OIDC를 사용한다. 외부 처리 안내·제공자 설정·사용 한도와 실제 응답 품질을 점검한 뒤 켠다. 일반 결제 스위치와 별개이며, 기존 구매자도 대상이다.
- 주문·승인, 재열람은 모델을 호출하지 않는다. 유료 상세에서 회원이 동의 버튼을 눌렀을 때만 `POST /api/saju/interpretation`으로 주문번호와 동의값을 보낸다. 서버가 결제한 본인의 해당 주문임을 확인하고 저장된 풀이에서 일간 상징, 오행 개수, 관계 성향과 연·월 주제만 추린다. 생년월일·시각 원문, 사주 네 기둥 전체, 회원·결제·주문 식별자는 모델 입력에서 제외한다.
- Gateway는 OpenAI 경로의 GPT-4.1만 사용하며 `zeroDataRetention: true`, `store: false`를 요청한다. 모델 응답은 다섯 항목으로 검증한 뒤 유효한 주문에만 저장한다. 사용자에게 별도 결제는 없고, 생성 요청에는 사업자 측 모델 사용료가 발생할 수 있다.
- 한 번에 한 요청만 처리한다. 모델 제한은 출력 1,800토큰, 25초, SDK 재시도 0회다. 실패 또는 90초간 저장되지 않은 첫 시도는 회원이 다시 동의하면 한 번 더 시도할 수 있다. 결과가 저장됐으면 다시 생성하지 않는다. 오류가 나도 기존 풀이를 유지한다. 생성만 중지하려면 `SAJU_AI_ENABLED=false`로 설정한다. 저장된 결과는 계속 열람할 수 있다.
- 오프라인 검증: `node --test scripts/check-saju-chart.cjs scripts/check-saju-orders.cjs scripts/check-saju-ai-db.cjs scripts/check-saju-ai.cjs`. 모바일 화면은 로컬 서버에 `SAJU_TEST_ORIGIN`을 맞추고 `node --test scripts/check-saju-browser.cjs`를 실행한다.
