#!/usr/bin/env bash
# tools/sync-seats.sh 의 안전장치 검증 (임시 bare 원격에서, 실제 저장소는 건드리지 않음)
#
#   ./tools/qa_sync.sh
#
# 확인하는 것
#  1) 관리자 모드(웹)가 gh-pages 에 직접 커밋해 둔 좌석을 자동 배정이 덮어쓰지 않는지
#  2) 원격 히스토리가 갈라져 있어도(API 커밋) 푸시가 거절되지 않는지
#  3) main 과 gh-pages 의 좌석표가 같은 내용으로 맞춰지는지
#  4) 바뀐 게 없을 때 쓸데없는 커밋을 만들지 않는지
set -u

TOOLS="$(cd "$(dirname "$0")" && pwd)"
fail=0
pass() { printf 'PASS %s\n' "$*"; }
no() { printf 'FAIL %s\n' "$*"; fail=$((fail + 1)); }

BASE="$(mktemp -d)"
trap 'rm -rf "$BASE"' EXIT
cd "$BASE" || exit 1

git init -q --bare remote.git
git clone -q remote.git seed 2>/dev/null
cd seed || exit 1
git config user.email qa@local; git config user.name qa
mkdir -p data
python3 - <<'PY'
import json
base = {'episode': 2, 'open_cars': [1, 2, 3, 4, 5],
        'seats': {'1호차-1A': '@a1', '2호차-2B': '@b2'},
        'processed_comments': [{'author': '@a1', 'seat': '1호차-1A', 'replied_at': '2026-11-29T10:00+09:00', 'text': '1A'}],
        'reserved_seats': {'3호차-5C': '@pend1'},
        'blocked_seats': ['4-4D'], 'notes': ['seed'], 'cancellations': [], 'pending_comments': []}
json.dump(base, open('data/seats.json', 'w'), ensure_ascii=False, indent=2)
PY
echo "<html>site</html>" > index.html
git add -A && git commit -q -m init && git branch -M main
git push -q origin main && git push -q origin main:gh-pages
git -C "$BASE/remote.git" symbolic-ref HEAD refs/heads/main
cd "$BASE" || exit 1

# 1) 관리자 웹(API)이 gh-pages 에 직접 커밋한 상황
git clone -q remote.git admin; cd admin || exit 1
git config user.email a@a.a; git config user.name a
git checkout -q gh-pages
python3 - <<'PY'
import json
d = json.load(open('data/seats.json'))
d['seats']['5호차-7D'] = '@admin_web'
d['processed_comments'].append({'author': '@admin_web', 'seat': '5호차-7D',
                                'replied_at': '2026-12-01T07:30+09:00', 'text': '관리자', 'source': 'admin_web'})
json.dump(d, open('data/seats.json', 'w'), ensure_ascii=False, indent=2)
PY
git add -A && git commit -q -m "seats(admin): @admin_web -> 5호차 7D"
git push -q origin gh-pages
cd "$BASE" || exit 1

# 2) 로컬 작업 사본 + 자동 배정 결과(새 좌석 하나)
git clone -q remote.git site; cd site || exit 1
git config user.email w@w.w; git config user.name w
mkdir -p ../train-ep01 tools
python3 - <<'PY'
import json
d = json.load(open('data/seats.json'))
d['seats']['3호차-9A'] = '@auto_bot'
d['processed_comments'].append({'author': '@auto_bot', 'seat': '3호차-9A',
                                'replied_at': '2026-12-01T08:00+09:00', 'text': '9A', 'source': 'auto'})
json.dump(d, open('../train-ep01/seats.json', 'w'), ensure_ascii=False, indent=2)
PY
cp "$TOOLS/merge-seats.py" "$TOOLS/sync-seats.sh" tools/
chmod +x tools/sync-seats.sh

./tools/sync-seats.sh > /tmp/qa-sync-run1.log 2>&1 && pass "1회차 실행" || no "1회차 실행 실패 ($(tail -2 /tmp/qa-sync-run1.log))"
git fetch -q origin
git show origin/gh-pages:data/seats.json > /tmp/qa-pages.json 2>/dev/null
git show origin/main:data/seats.json > /tmp/qa-main.json 2>/dev/null
python3 - <<'PY'
import json, sys
pages = json.load(open('/tmp/qa-pages.json'))
main = json.load(open('/tmp/qa-main.json'))
ok = True
if pages['seats'].get('5호차-7D') != '@admin_web':
    print('FAIL 관리자 수동 배정이 사라짐:', pages['seats'].get('5호차-7D')); ok = False
else:
    print('PASS 관리자 수동 배정 보존 (5호차 7D @admin_web)')
if pages['seats'].get('3호차-9A') != '@auto_bot':
    print('FAIL 자동 배정이 반영되지 않음'); ok = False
else:
    print('PASS 자동 배정 추가 (3호차 9A @auto_bot)')
if main['seats'] != pages['seats']:
    print('FAIL main 과 gh-pages 좌석표가 다름:', main['seats'], pages['seats']); ok = False
else:
    print('PASS main · gh-pages 동일')
cnt = len([c for c in pages['processed_comments'] if c.get('seat') in ('5호차-7D', '3호차-9A')])
if cnt != 2:
    print('FAIL 처리기록 병합 이상:', cnt); ok = False
else:
    print('PASS 처리기록 병합 (2건)')
sys.exit(0 if ok else 1)
PY
[ $? -eq 0 ] || fail=$((fail + 1))

BEFORE="$(git rev-parse origin/gh-pages)"
./tools/sync-seats.sh > /tmp/qa-sync-run2.log 2>&1
AFTER="$(git rev-parse origin/gh-pages)"
if [ "$BEFORE" = "$AFTER" ]; then pass "2회차(변경 없음) — 새 커밋 없음"; else no "2회차에서 쓸데없는 커밋 생성"; fi

echo
if [ "$fail" -eq 0 ]; then echo "=== sync-seats 안전장치 전부 통과 ==="; else echo "=== 실패 $fail 건 ==="; exit 1; fi
