#!/usr/bin/env bash
# 좌석 자동 배정 실행이 끝난 뒤 이 스크립트를 돌리면
# downloads/train-ep01/seats.json 을 사이트로 복사하고 GitHub에 커밋·푸시합니다.
#
#   ./tools/sync-seats.sh            # 기본 경로(../train-ep01/seats.json) 사용
#   ./tools/sync-seats.sh <경로>     # 다른 seats.json 지정
set -euo pipefail

SITE_DIR="$(cd "$(dirname "$0")/.." && pwd)"
SRC="${1:-$SITE_DIR/../train-ep01/seats.json}"

if [ ! -f "$SRC" ]; then
  echo "seats.json을 찾지 못했어요: $SRC" >&2
  exit 1
fi

cp "$SRC" "$SITE_DIR/data/seats.json"
echo "복사 완료: $SRC → data/seats.json"

# GitHub Pages는 gh-pages 브랜치를 배포 소스로 씁니다.
# main(작업 사본)과 gh-pages(배포본) 두 곳에 같은 내용을 밀어 넣습니다.
PUBLISH_REF="${PUBLISH_REF:-gh-pages}"

cd "$SITE_DIR"
if git rev-parse --git-dir >/dev/null 2>&1; then
  git add data/seats.json
  if git diff --cached --quiet; then
    echo "바뀐 좌석이 없어요 (커밋 생략)"
  else
    git commit -q -m "seats: $(date '+%Y-%m-%d %H:%M')"
    if git push -q origin HEAD:$(git rev-parse --abbrev-ref HEAD) && git push -q origin HEAD:"$PUBLISH_REF"; then
      echo "푸시 완료(main → $PUBLISH_REF) — 1~2분 뒤 사이트에 반영돼요"
    else
      echo "푸시 실패: 원격 저장소와 인증을 확인해 주세요" >&2
      exit 1
    fi
  fi
else
  echo "아직 Git 저장소가 아니에요. GitHub Pages 배포(README 참고) 후 다시 실행해 주세요."
fi
