# GitHub + Vercel 연동 방법

로컬에서 이미 **git init**과 **첫 커밋**까지 완료된 상태입니다. 아래 순서대로 진행하면 됩니다.

---

## 1. GitHub에 저장소 만들기

1. [GitHub](https://github.com) 로그인
2. 오른쪽 상단 **+** → **New repository**
3. **Repository name**: 예) `health` 또는 `helchang-reader`
4. **Public** 선택
5. **"Add a README file"** 등은 체크하지 말고, **Create repository**만 클릭  
   (이미 로컬에 코드가 있으므로)

---

## 2. 로컬을 GitHub에 푸시

GitHub에서 저장소를 만든 뒤, 아래에서 **본인 아이디**와 **저장소 이름**만 바꿔서 실행하세요.

```powershell
cd c:\Users\wnstn\health

# 원격 저장소 연결 (USERNAME과 REPO를 본인 것으로 변경)
git remote add origin https://github.com/USERNAME/REPO.git

# 기본 브랜치 이름을 main으로 맞추기 (선택)
git branch -M main

# 푸시
git push -u origin main
```

예: 아이디가 `wnstn`이고 저장소 이름이 `health`라면  
`git remote add origin https://github.com/wnstn/health.git`

- **처음 푸시 시** GitHub 로그인 창이 뜨거나, 인증 실패 시 **Personal Access Token**으로 비밀번호 대신 입력해야 할 수 있습니다.  
  토큰 생성: GitHub → Settings → Developer settings → Personal access tokens → Generate new token (repo 권한 체크)

---

## 3. Vercel에 연동

1. [Vercel](https://vercel.com) 로그인 (GitHub 계정으로 로그인 권장)
2. **Add New...** → **Project**
3. **Import Git Repository**에서 방금 푸시한 **health** (또는 만든 저장소 이름) 선택
4. **Import** 클릭
5. 설정은 기본값 그대로 두고 **Deploy** 클릭  
   - Framework: Next.js 자동 감지  
   - Build Command: `npm run build`  
   - Output: `.next`
6. 배포가 끝나면 **Visit**로 배포된 URL 확인

이후에는 **GitHub에 push할 때마다** Vercel이 자동으로 다시 배포합니다.

---

## Git 사용자 정보 (선택)

커밋 작성자 이름/이메일을 본인 것으로 바꾸려면:

```powershell
git config --global user.name "본인이름"
git config --global user.email "github에 등록한 이메일"
```

이미 커밋은 되어 있으므로, 다음 커밋부터 적용됩니다.

## 짐툴 인스타 소개 신청

- `supabase/sql/dating_instagram_spotlight.sql`을 먼저 적용하고 테이블과 RPC 권한을 확인한 뒤 운영 빌드에 `NEXT_PUBLIC_INSTAGRAM_SPOTLIGHT_ENABLED=1`을 설정합니다. 미설정 상태에서는 신청 화면과 API가 꺼져 있습니다.
- `마이 → 관리 → 인스타 소개 신청`에서 검토합니다. 게시 직전에 회원이 철회하지 않았는지와 신청 당시의 카드·사진이 유지되는지 확인합니다. 공식 인스타그램에는 닉네임, 연령대, 시도, 대표 사진 한 장만 수동으로 올립니다. 신청 메모, 연락처, 개인 SNS는 올리지 않습니다.
- 정상적으로 게시 링크를 기록하면 기존 공개 오픈카드가 유료 고정 아래에 최대 48시간 동안 특별 고정됩니다. 기존 카드 공개 기간은 늘어나지 않습니다. 원본 카드가 내려가거나 만료되거나 게시물 삭제가 요청되면 특별 고정이 종료됩니다.
- 게시 기록과 철회가 겹치면 특별 고정 없이 삭제 요청으로 남을 수 있습니다. 인스타그램에서 직접 삭제한 뒤 관리자 화면에서 삭제를 확인합니다. 브라우저에서 기록이 실패했다면 새로 게시하기 전에 목록과 기존 인스타그램 게시물을 확인합니다.
- 일일 정리 작업은 90일이 지난 미게시 신청을 정리합니다. 게시된 건은 외부 삭제 요청을 처리할 최소한의 기록을 남깁니다. 기능을 끄기 전에 남은 삭제 요청과 게시물을 처리합니다.
