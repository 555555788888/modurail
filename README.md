# 모두레일 MRT-1 · 공식 웹사이트

인스타그램 **@modurail_official** (모두레일 · MRT-1 ModuRailTrain)의 실시간 좌석 현황과 명예의 전당을 보여 주는 정적 사이트입니다.
HTML · CSS · JS 만 쓰기 때문에 **GitHub Pages 무료 호스팅**으로 바로 올릴 수 있습니다.

## 폴더 구조

```
modurail-site/
├── index.html
├── css/style.css
├── js/app.js
├── tools/sync-seats.sh        ← 배정이 끝날 때마다 seats.json 복사·커밋·푸시
├── assets/mrt1-train.jpg      ← 확정된 열차 이미지
└── data/
    ├── seats.json             ← 좌석 현황 (배정 4회: 08·12·17·22시 갱신 대상)
    └── hall-of-fame.json      ← 명예의 전당 (완주자 등재)
```

## 화면 구성

- **상단**: 골드 `MODURAIL` 배지 + `모두레일` / `MRT-1` · 오른쪽 `HALL OF FAME` 버튼(누르면 명예의 전당, 다시 누르면 좌석도)
- **열차 카드**: MRT-1 사진, `n / 299석 배정 완료`(4호차 4D 제외), 남은 좌석, 진행 바, `매일 08:00 · 12:00 · 17:00 · 22:00 · 하루 4회 업데이트` + 다음 갱신 시각 + 마지막 갱신 시각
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

## 데이터 갱신 (배정 때마다 · 하루 4회)

사이트는 `data/seats.json` 하나만 읽습니다. 좌석 자동 배정 액션이 끝날 때마다 아래 한 줄을 돌리면 복사·커밋·푸시까지 끝납니다.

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

> `tools/sync-seats.sh`는 커밋 후 `main`과 `gh-pages` 양쪽에 푸시합니다. Pages가 `gh-pages`에서 배포되기 때문에 두 곳을 함께 맞춰야 사이트에 반영됩니다.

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
