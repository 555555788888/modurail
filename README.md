# 모두레일 MRT-1 · 공식 웹사이트

인스타그램 **@modurail_official** (모두레일 · MRT-1 ModuRailTrain)의 실시간 좌석 현황과 명예의 전당을 보여 주는 정적 사이트입니다.
HTML · CSS · JS 만 쓰기 때문에 **GitHub Pages 무료 호스팅**으로 바로 올릴 수 있습니다.

## 폴더 구조

```
modurail-site/
├── index.html
├── css/style.css
├── js/app.js                 ← 공개 화면 (좌석도 · 명예의 전당)
├── js/admin.js               ← 관리자 전용 좌석 배정 모드
├── tools/sync-seats.sh        ← 배정이 끝날 때마다 원격 병합 · 커밋 · 푸시
├── tools/merge-seats.py       ← 원격(관리자 수동 배정) ↔ 로컬 좌석표 병합
├── tools/qa_admin.py          ← 관리자 모드 전 과정 QA (Playwright)
├── assets/mrt1-train.jpg      ← 확정된 열차 이미지
└── data/
    ├── seats.json             ← 좌석 현황 (정기 배정 4회: 07:30·17:00·20:00·22:00 + 수시 반영)
    └── hall-of-fame.json      ← 명예의 전당 (완주자 등재)
```

## 화면 구성

- **상단**: 골드 `MODURAIL` 배지 + `모두레일` / `MRT-1` · 오른쪽 `HALL OF FAME` 버튼(누르면 명예의 전당, 다시 누르면 좌석도)
- **열차 카드**: MRT-1 사진, `n / 299석 배정 완료`(4호차 4D 제외), 남은 좌석, 진행 바, `매일 07:30 · 17:00 · 20:00 · 22:00 · 하루 4회 + 수시 반영` + 다음 갱신 시각 + 마지막 갱신 시각
- **검색창**: `@아이디`를 넣으면 내 좌석이 있는 호차로 이동해서 반짝인 뒤 탑승권을 열어 줍니다
- **1~5호차 탭**: 탭마다 `배정/전체` 숫자, 4호차는 `가족석` 표시
- **전체 5호차 한눈에 보기**: 5개 호차 300석을 한 화면에 압축해서 보여 줌 (4호차 카드는 마주 보는 짝 단위로 묶어서 표시)
- **좌석도**: 15열 × 4석(A·D 창가 / B·C 복도)
  - **4호차는 마주 보는 가족석**: 홀수 열과 바로 다음 짝수 열(1·2, 3·4 … 13·14)이 가운데 테이블 바를 사이에 두고 마주 보는 4인 1조 블록으로 묶입니다(A·B / C·D 각각). 15열(15A~15D)만 단독 줄이고, 좌석 키(`4-1A`~`4-15D`)와 60석 구조는 일반 호차와 동일합니다.
  - 보라 테두리 = 배정 완료 (좌석 번호 + @아이디, 누르면 탑승권)
  - 초록 테두리 = 선택 가능
  - 점선 보라 = 보류 (팔로우 확인 대기 중인 희망 좌석)
  - 빨강 점선 + 자물쇠 = 배정 불가 (4호차 4D)
- **탑승권 모달**: `MODURAIL BOARDING TICKET` — 좌석 번호, @아이디, 열차 편성 · 운행 구간 · 배정 일시 · 상태(탑승 확정). 링크 복사로 그 좌석 주소(`#seat=5-5B`)를 공유할 수 있습니다. 배정된 일반 탑승자용은 보라 테마이고, 골드 티켓은 **명예의 전당 완주자 전용**입니다.
- **명예의 전당**: 🏆 종착역 생존자 명단(완주자)만 표시 — 카드를 누르면 골드 명예의 전당 탑승권

## 관리자 모드 (좌석 수동 배정)

모바일에서도 쓸 수 있게 맨 아래 **푸터의 `관리자 전용` 버튼**에 붙여 두었습니다.

1. 푸터 `관리자 전용` → 비밀번호 입력 (코드에는 평문이 아니라 **SHA-256 해시**만 들어 있습니다)
2. **GitHub Fine-grained PAT** 를 한 번만 입력해 두면 `localStorage` 에 저장되어 다음부터는 자동 연결됩니다.
   - 권한: **Contents — Read and write**, 저장소: `555555788888/modurail` 하나
   - 상단 연결 표시 + `테스트` 버튼으로 `gh-pages`·`main` 읽기/쓰기를 확인할 수 있어요. (토큰은 코드에 절대 넣지 않습니다)
3. **1단계** 아이디 입력 → 이미 좌석이 있으면 `현재 X호차 XX번 배정 중 (확정 시 기존 좌석이 자동 취소되고 새 좌석으로 이동됩니다)` 가 뜨고 유형이 `좌석변경` 으로 바뀝니다.
4. **2단계** 1~5호차 탭 좌석표(4호차는 마주 보는 가족석)에서 좌석 클릭, 또는 호차/좌석 직접 입력, 또는 `형식오류 (빈자리 랜덤 배정)`.
   - 이미 배정된 좌석·보류 좌석·`4호차 4D` 를 고르면 **자동으로 빈자리 중 하나를 랜덤 배정**하고, 요청 좌석과 배정 좌석을 함께 기억해 유형을 `매진좌석` 으로 전환합니다.
5. **3단계** `좌석 확정 및 공홈 반영` → 화면 좌석표가 즉시 갱신되고, GitHub REST API 로 `data/seats.json` 을 **`gh-pages` + `main`** 두 브랜치에 커밋합니다(성공/실패·커밋 해시 표시). 1~2분 뒤 라이브에 반영됩니다.
6. **4단계** 상황에 맞는 댓글 문구가 자동 생성됩니다 — `좌석 신청 완료` / `매진좌석` / `좌석변경` / `형식오류`, 각 문구 옆 `복사` 버튼으로 바로 복사.

| 유형 | 문구 |
| --- | --- |
| 좌석 신청 완료 | `{호차}호차 {좌석}번 좌석 신청 완료!🚂` ⏎ `팔로우를 유지해야 좌석이 유지돼요.` |
| 매진좌석 | `{요청호차}호차 {요청좌석}번은 이미 매진돼서, 빈자리인 {배정호차}호차 {배정좌석}번으로 임의 배정해 드렸어요! 🚂` ⏎ `팔로우를 유지해야 좌석이 유지돼요.` |
| 좌석변경 | `좌석 변경 반영되어 {배정호차}호차 {배정좌석}번으로 이동되었어요! 🚂 팔로우를 유지해야 좌석이 유지돼요.` |
| 형식오류 | `좌석 형식이 정확하지 않아 빈자리인 {배정호차}호차 {배정좌석}번으로 랜덤 배정해 드렸어요! 🚂` ⏎ `팔로우를 유지해야 좌석이 유지돼요.` |

> 관리자 모드는 **비밀번호 게이트 + PAT** 두 겹입니다. 비밀번호는 공개 저장소 코드에 해시로 들어가므로 그 자체가 강한 잠금은 아니고, 실제 쓰기 권한은 PAT 를 가진 브라우저에만 있습니다.
>
> 관리자 모드 검수: `python3 tools/qa_admin.py` (모바일 390×844 · 데스크탑 1440×900, api.github.com 은 목으로 대체) · `python3 tools/qa_live.py` (라이브 Pages 사이트에서 관리자 모드 진입 확인, 실제 저장소에는 쓰지 않음) · `./tools/qa_sync.sh` (좌석 병합·푸시 안전장치, 임시 원격에서 검증)

## 데이터 갱신 (정기 배정 하루 4회 — 07:30 · 17:00 · 20:00 · 22:00 — 와 수시 반영)

사이트는 `data/seats.json` 하나만 읽습니다. 좌석 자동 배정 액션이 끝날 때마다 아래 한 줄을 돌리면 원격 병합·복사·커밋·푸시까지 끝납니다.

```bash
cd downloads/modurail-site
chmod +x tools/sync-seats.sh   # 처음 한 번만
./tools/sync-seats.sh
```

수동으로 하려면:

```bash
cp downloads/train-ep01/seats.json downloads/modurail-site/data/seats.json
cd downloads/modurail-site && git add data/seats.json \
  && git commit -m "seats: $(date '+%Y-%m-%d %H:%M')" \
  && git push origin main && git push origin main:gh-pages
```

푸시 후 1~2분 안에 사이트에 반영됩니다. (`fetch('./data/seats.json?t=' + Date.now())`로 캐시를 피합니다.)

### 관리자 수동 배정과 겹치지 않게 (중요)

관리자 탭에서 확정한 좌석은 GitHub API 가 `gh-pages`·`main` 에 **직접 커밋**하므로, 로컬 git 히스토리와 갈라집니다.
그래서 `tools/sync-seats.sh` 는 푸시 전에:

1. `git fetch origin main gh-pages` 로 원격 최신 좌석표를 읽고,
2. `tools/merge-seats.py` 로 **로컬 + 원격**을 병합합니다 — 원격에만 있는 좌석(관리자 수동 배정)은 살리고, 같은 좌석이 충돌하면 원격을 우선하며, 한 아이디가 두 좌석을 가지면 하나만 남기고, `4호차 4D` 같은 배정 불가 좌석은 비웁니다.
3. 원격 브랜치 팁 위에 `data/seats.json` 만 바꾼 커밋을 만들어 올리므로 **fast-forward 가 아니어도 푸시가 거절되지 않습니다.**

병합 결과는 `downloads/train-ep01/seats.json`(자동 배정 원본)에도 되돌려 써서, 아침 좌석현황 영상도 같은 좌석표를 봅니다.

> `tools/sync-seats.sh`는 원격 병합 후 `main`과 `gh-pages` 양쪽에 푸시합니다. Pages가 `gh-pages`에서 배포되기 때문에 두 곳을 함께 맞춰야 사이트에 반영됩니다.

> 손으로 급히 배포할 때만: `git push origin main && git push origin main:gh-pages` (관리자 모드로 생긴 원격 커밋이 있으면 거절될 수 있으니 `./tools/sync-seats.sh` 를 쓰는 편이 안전합니다)

> Google 스프레드시트는 사이트에서 직접 읽지 않습니다. 시트는 열람용 집계이고, 사이트는 공개 가능한 `seats.json`만 사용합니다. 시트를 완전히 비공개로 유지할 수 있어서 이 방식이 안전합니다.

### 명예의 전당 등재

`data/hall-of-fame.json`의 `survivors` 배열에 추가하면 명예의 전당에 카드가 생깁니다.

```json
{
  "season": 1,
  "status": "arrived",
  "survivors": [
    { "seat": "1-1D", "id": "@pico_bella98", "arrived_at": "2026-12-20T18:00+09:00", "note": "무사 완주" }
  ]
}
```

`note`는 티켓의 **비고** 칸에 그대로 들어갑니다. (예: `무사 완주`, `극적 생존`, `마지막 좌석`)

## GitHub Pages 배포 (완료됨)

- 공개 저장소: **https://github.com/555555788888/modurail** (`main` = 작업 사본)
- 배포 주소: **https://555555788888.github.io/modurail/**
- Pages 배포 소스: **`gh-pages` 브랜치 / (root)** — GitHub Pages가 `gh-pages` 브랜치를 자동으로 인식해 배포합니다.
- 그래서 **`main`에 푸시하는 것만으로는 사이트가 바뀌지 않습니다.** `tools/sync-seats.sh`가 `main`과 `gh-pages` 두 곳에 모두 푸시하도록 맞춰 두었습니다.
- 수동으로 배포하려면:
  ```bash
  cd downloads/modurail-site
  git add -A && git commit -m "사이트 수정"
  git push origin main && git push origin main:gh-pages
  ```
- Pages 소스를 `main / (root)`로 바꾸고 싶다면 저장소 Settings → Pages에서 직접 바꾸면 됩니다(앱 토큰에는 pages 권한이 없어 API로는 안 됩니다).

## 로컬에서 확인

```bash
cd downloads/modurail-site
python3 -m http.server 8080
# 브라우저에서 http://localhost:8080
```

> `index.html`을 파일로 더블클릭해서 열면 브라우저 보안 정책 때문에 `seats.json`을 못 읽습니다. 반드시 위처럼 서버로 열어 주세요.

## 참고

- 배포 주소는 `https://555555788888.github.io/modurail/`이고, `index.html`의 `og:image`는 그 주소 기준 절대 URL로 넣어 두었습니다. 카톡·인스타 DM으로 링크를 보내면 사진이 같이 떠요.
- 좌석 데이터가 이상하거나 열차 집계가 안 맞으면 `data/seats.json`의 `seats` · `reserved_seats` · `blocked_seats` 값을 확인하세요.
- `seats.json`은 좌석 자동 배정 액션의 원본(`downloads/train-ep01/seats.json`)을 그대로 복사한 것입니다. 사이트 쪽에서 직접 고치지 마세요.
