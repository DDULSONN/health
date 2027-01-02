export default function MetaRegistrationNotice() {
  return (
    <div className="space-y-2 [overflow-wrap:anywhere]">
      <p>
        <strong>제3자 제공 및 국외 이전</strong>에 동의하면 신규 가입 인증을 확인할 때 브라우저에서{" "}
        <strong>Meta Platforms, Inc. (미국)</strong>에 웹 픽셀(이미지 요청)로 가입 완료 정보를 한 번 보냅니다.
        기존 가입에는 소급 적용하지 않습니다.
      </p>
      <p>
        <strong>전송 항목</strong>은 가입 완료 사실(CompleteRegistration), 시각, 사이트 도메인(helchang.com),
        무작위 이벤트 번호, IP 주소와 브라우저 정보입니다. 브라우저 설정에 따라 Meta 쿠키 식별자가 함께 전송될 수 있습니다.
        짐툴 회원번호, 연락처, 프로필 내용, 인증 링크는 보내지 않습니다.
      </p>
      <p>
        <strong>이용 목적</strong>은 가입 광고 성과 측정과 게재 최적화입니다.
        Meta는 쿠키 등 저장 기술을 통해 이 사이트 안팎의 정보를 수집하거나 받아 광고 효과를 측정하고,
        광고 대상을 선정하거나 맞춤형 광고를 게재할 수 있습니다.
      </p>
      <p>
        Meta는{" "}
        <a href="https://www.facebook.com/legal/technology_terms" target="_blank" rel="noopener noreferrer" className="font-semibold underline underline-offset-4">
          Meta 비즈니스 도구 약관(새 창)
        </a>에 따라 이벤트 데이터를 <strong>최대 2년간 보유·이용</strong>합니다.
        짐툴의 동의 확인용 쿠키는 최대 24시간 유효합니다. 중복 전송을 막기 위해 회원번호, 무작위 확인 번호,
        동의 시각과 문구 버전, 처리 시각을 처리 후 24시간 동안 보관하고 15분마다 만료된 기록을 삭제합니다.
      </p>
      <p>
        <strong>거부하려면</strong> 가입 신청 전에 이 항목을 비워 두거나 체크를 해제하세요.
        거부해도 가입과 프로필 작성에 불이익이 없습니다. 이메일 수신 및 짐툴 내부 측정과 별개로 선택할 수 있습니다.
        브라우저에서 쿠키를 차단하거나{" "}
        <a href="https://www.facebook.com/adpreferences/" target="_blank" rel="noopener noreferrer" className="font-semibold underline underline-offset-4">
          Meta 광고 설정(새 창)
        </a>에서 맞춤 광고를 관리할 수 있습니다. 문의 방법은{" "}
        <a href="https://www.facebook.com/privacy/policy/" target="_blank" rel="noopener noreferrer" className="font-semibold underline underline-offset-4">
          Meta 개인정보처리방침(새 창)
        </a>에서 확인할 수 있습니다.
      </p>
    </div>
  );
}
