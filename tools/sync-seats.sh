#!/usr/bin/env bash
# 좌석 자동 배정 결과(downloads/train-ep01/seats.json)를 사이트로 옮기고
# main · gh-pages 두 브랜치에 커밋·푸시합니다.
#
#   ./tools/sync-seats.sh            # 기본 경로(../train-ep01/seats.json) 사용
#   ./tools/sync-seats.sh <경로>     # 다른 seats.json 지정
#
# 안전장치 (중요)
#  · 관리자 모드(공홈 관리자 탭)는 GitHub API 로 data/seats.json 을 직접 커밋합니다.
#    그래서 푸시 전에 원격 gh-pages · main 의 seats.json 을 읽어
#    tools/merge-seats.py 로 병합합니다. 관리자가 수동 배정한 좌석을 덮어쓰지 않습니다.
#  · 원격에 (API 로 만들어진) 새 커밋이 쌓여 있으면 fast-forward 가 아니므로,
#    원격 브랜치 팁 위에 data/seats.json 만 바꾼 커밋을 만들어 올립니다.
set -euo pipefail

SITE_DIR="$(cd "$(dirname "$0")/.." && pwd)"
SRC="${1:-$SITE_DIR/../train-ep01/seats.json}"
MERGER="$SITE_DIR/tools/merge-seats.py"
BRANCH_MAIN="${BRANCH_MAIN:-main}"
BRANCH_PAGES="${PUBLISH_REF:-gh-pages}"
MSG="seats: $(date '+%Y-%m-%d %H:%M')"

say() { printf '%s\n' "$*"; }

if [ ! -f "$SRC" ]; then
  say "seats.json을 찾지 못했어요: $SRC" >&2
  exit 1
fi
if [ ! -f "$MERGER" ]; then
  say "merge-seats.py를 찾지 못했어요: $MERGER" >&2
  exit 1
fi

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

cd "$SITE_DIR"
if ! git rev-parse --git-dir >/dev/null 2>&1; then
  say "아직 Git 저장소가 아니에요. GitHub Pages 배포(README 참고) 후 다시 실행해 주세요." >&2
  exit 1
fi

# ---------------------------------------------------------------
# 1) 원격 최신 좌석표와 병합
# ---------------------------------------------------------------
cp "$SRC" "$TMP/merged.json"

# 내용이 같으면(좌석 변화 없음) 원본 파일의 서식·키 순서를 그대로 써서 쓸데없는 diff 를 만들지 않는다
same_json() {
  python3 -c 'import json,sys
try:
    a=json.load(open(sys.argv[1],encoding="utf-8")); b=json.load(open(sys.argv[2],encoding="utf-8"))
    print("1" if a==b else "0")
except Exception:
    print("0")' "$1" "$2"
}

REMOTE_OK=0
if git fetch -q origin "$BRANCH_MAIN" "$BRANCH_PAGES" 2>/dev/null; then
  REMOTE_OK=1
else
  say "경고: 원격을 읽지 못했어요 — 이번에는 로컬 좌석만으로 진행합니다" >&2
fi

merge_ref() {  # $1=ref  $2=임시파일 접미사
  local ref="$1" tag="$2"
  if git show "$ref:data/seats.json" > "$TMP/remote-$tag.json" 2>/dev/null && [ -s "$TMP/remote-$tag.json" ]; then
    if python3 "$MERGER" "$TMP/merged.json" "$TMP/remote-$tag.json" "$TMP/out-$tag.json"; then
      mv "$TMP/out-$tag.json" "$TMP/merged.json"
      return 0
    fi
    say "  경고: $ref 좌석표 병합에 실패해 건너뜁니다" >&2
  fi
  return 1
}

if [ "$REMOTE_OK" = 1 ]; then
  say "원격 $BRANCH_PAGES · $BRANCH_MAIN 의 좌석표를 확인합니다"
  merge_ref "origin/$BRANCH_PAGES" pages || say "  (원격 $BRANCH_PAGES 좌석표 없음/읽기 실패)"
  merge_ref "origin/$BRANCH_MAIN" main || say "  (원격 $BRANCH_MAIN 좌석표 없음/읽기 실패)"
fi

if [ "$(same_json "$TMP/merged.json" "$SRC")" = "1" ]; then
  cp "$SRC" "$TMP/merged.json"
fi
cp "$TMP/merged.json" "$SITE_DIR/data/seats.json"
FILE_BLOB="$(git hash-object data/seats.json)"
say "병합 완료: $SRC → data/seats.json"

# 관리자 모드로 들어온 좌석을 자동 배정 원본에도 반영해 두면
# (아침 좌석현황 영상 등) 다른 작업이 같은 좌석표를 보게 된다.
if ! cmp -s "$TMP/merged.json" "$SRC"; then
  cp "$TMP/merged.json" "$SRC"
  say "원본 좌석표에도 병합 결과를 반영: $SRC"
fi

# ---------------------------------------------------------------
# 2) 로컬 커밋 (바뀐 게 있을 때만)
# ---------------------------------------------------------------
git add data/seats.json
if git diff --cached --quiet; then
  say "로컬에 새로 바뀐 좌석은 없어요 (커밋 생략)"
else
  git commit -q -m "$MSG"
  say "커밋: $MSG"
fi

# ---------------------------------------------------------------
# 3) 원격에 올리기
# ---------------------------------------------------------------
same_as() {  # $1=ref  → data/seats.json 이 같은가
  [ "$(git rev-parse "$1:data/seats.json" 2>/dev/null || true)" = "$FILE_BLOB" ]
}

# 원격 브랜치 팁 위에 data/seats.json 만 바꾼 커밋을 만든다 (fast-forward 보장)
publish_commit() {  # $1=parent ref → 새 커밋 sha
  local parent="$1" idx tree
  idx="$TMP/idx-$RANDOM"
  GIT_INDEX_FILE="$idx" git read-tree "$parent" || return 1
  GIT_INDEX_FILE="$idx" git update-index --add \
    --cacheinfo "100644,$(git hash-object -w data/seats.json),data/seats.json" || return 1
  tree="$(GIT_INDEX_FILE="$idx" git write-tree)" || return 1
  rm -f "$idx"
  git commit-tree "$tree" -p "$parent" -m "$MSG"
}

push_main() {
  local ahead cur
  cur="$(git rev-parse --abbrev-ref HEAD)"
  ahead="$(git rev-list --count "origin/$BRANCH_MAIN..HEAD" 2>/dev/null || printf 0)"

  if [ "$ahead" -gt 0 ]; then
    say "로컬에 아직 올리지 않은 커밋이 $ahead개 있어 원격 위로 재배치합니다"
    if ! git rebase -q "origin/$BRANCH_MAIN"; then
      say "  재배치 중 충돌 — 병합한 좌석표로 해결합니다"
      cp "$TMP/merged.json" data/seats.json
      git add data/seats.json
      GIT_EDITOR=true git rebase --continue || { git rebase --abort || true; say "재배치 실패" >&2; return 1; }
    fi
  fi

  if same_as "origin/$BRANCH_MAIN"; then
    say "  $BRANCH_MAIN: 이미 최신"
  else
    local c
    c="$(publish_commit "origin/$BRANCH_MAIN")" || return 1
    git push -q origin "$c:refs/heads/$BRANCH_MAIN" || return 1
    if [ "$cur" = "$BRANCH_MAIN" ]; then
      git update-ref "refs/heads/$BRANCH_MAIN" "$c"
    fi
    say "  $BRANCH_MAIN: 반영 완료 (${c:0:7})"
  fi
  return 0
}

push_pages() {
  if same_as "origin/$BRANCH_PAGES"; then
    say "  $BRANCH_PAGES: 이미 최신"
    return 0
  fi
  local c
  c="$(publish_commit "origin/$BRANCH_PAGES")" || return 1
  git push -q origin "$c:refs/heads/$BRANCH_PAGES" || return 1
  say "  $BRANCH_PAGES: 반영 완료 (${c:0:7})"
  return 0
}

if [ "$REMOTE_OK" != 1 ]; then
  # 원격을 못 읽었을 때는 예전처럼 그대로 밀어 본다
  if git push -q origin "HEAD:refs/heads/$BRANCH_MAIN" && git push -q origin "HEAD:refs/heads/$BRANCH_PAGES"; then
    say "푸시 완료($BRANCH_MAIN → $BRANCH_PAGES) — 1~2분 뒤 사이트에 반영돼요"
  else
    say "푸시 실패: 원격 저장소와 인증을 확인해 주세요" >&2
    exit 1
  fi
  exit 0
fi

# 관리자 웹 커밋과 겹치면 한 번은 다시 시도한다 (원격을 새로 읽고 병합부터 재시도)
attempt=1
while : ; do
  if push_main && push_pages; then
    say "푸시 완료($BRANCH_MAIN + $BRANCH_PAGES) — 1~2분 뒤 사이트에 반영돼요"
    break
  fi
  if [ "$attempt" -ge 2 ]; then
    say "푸시 실패: 원격 저장소와 인증을 확인해 주세요" >&2
    exit 1
  fi
  attempt=$((attempt + 1))
  say "푸시가 거절되어 원격을 다시 읽고 재시도합니다 ($attempt/2)"
  sleep 2
  git fetch -q origin "$BRANCH_MAIN" "$BRANCH_PAGES" || true
  cp "$TMP/merged.json" "$TMP/retry.json"
  merge_ref "origin/$BRANCH_PAGES" pages2 || true
  merge_ref "origin/$BRANCH_MAIN" main2 || true
  cp "$TMP/merged.json" "$SITE_DIR/data/seats.json"
  FILE_BLOB="$(git hash-object data/seats.json)"
  git add data/seats.json
  git commit -q -m "$MSG (재시도)" || true
done
