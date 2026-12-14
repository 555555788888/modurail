#!/usr/bin/env python3
"""모두레일 seats.json 병합 도구

관리자 모드(공홈 관리자 탭)는 GitHub API 로 data/seats.json 을 직접 커밋합니다.
자동 배정(스케줄 액션)이 그 위에 좌석을 덮어쓰지 않도록, 푸시하기 전에
원격(gh-pages · main)의 최신 좌석표와 로컬 좌석표를 안전하게 합칩니다.

    python3 tools/merge-seats.py <local.json> <remote.json> <out.json>

규칙
  1. 로컬(자동 배정 결과)을 기준으로 시작한다.
  2. 원격에만 있는 좌석은 살린다.            ← 관리자가 수동으로 넣은 좌석 보존
  3. 같은 좌석을 서로 다른 아이디가 차지하면 원격을 우선한다. (원격 = 관리자의 최신 손길)
  4. 한 아이디가 두 좌석 이상을 가지면 원격에 있는 좌석을 남기고 나머지를 취소한다. (1계정 1좌석)
  5. blocked_seats 에 들어 있는 좌석은 비운다. (4호차 4D 등)
  6. processed_comments · cancellations · reserved_seats · blocked_seats · notes · pending_comments 는 합집합.
  7. 지금 그 좌석을 같은 아이디가 쓰고 있으면 '청소 미참여' 취소 기록은 철회된 것으로 보고 버린다.
     (예외 계정 복구처럼 취소를 되돌린 좌석을, 아직 갱신되지 않은 원격 사본의 취소 기록이 다시 넣지 않게)
"""
import json
import re
import sys

SEAT_RE = re.compile(r'^(\d+)\s*(?:호차)?\s*-\s*(\d+)\s*([A-Da-d])$')


def norm_handle(v):
    return str(v or '').strip().lstrip('@').lower()


def norm_seat(k):
    """'1호차-1D' / '1-1D' / '1 호차 - 1d' → '1호차-1D'"""
    m = SEAT_RE.match(str(k or '').strip())
    if not m:
        return None
    return '%s호차-%s%s' % (int(m.group(1)), int(m.group(2)), m.group(3).upper())


def seat_label(key):
    m = SEAT_RE.match(str(key))
    return '%s호차 %s%s번' % (int(m.group(1)), int(m.group(2)), m.group(3).upper()) if m else str(key)


def load(path):
    with open(path, encoding='utf-8') as f:
        return json.load(f)


def seat_map(doc):
    out = {}
    for k, v in (doc.get('seats') or {}).items():
        nk = norm_seat(k)
        if nk and norm_handle(v):
            out[nk] = str(v).strip()
    return out


def merge(local, remote):
    """local 을 기준으로 remote 를 합친 새 dict 를 돌려준다."""
    out = json.loads(json.dumps(local))  # deep copy
    stats = {'remote_only': [], 'conflicts': [], 'dup_handles': [], 'cleared_blocked': [],
             'cancelled_kept': [], 'comments_added': 0, 'cancellations_reverted': 0}
    if not isinstance(remote, dict):
        remote = {}

    lseats = seat_map(out)
    rseats = seat_map(remote)

    merged = dict(lseats)
    for k, v in rseats.items():
        if k not in merged:
            merged[k] = v
            stats['remote_only'].append((k, v))
        elif norm_handle(merged[k]) != norm_handle(v):
            stats['conflicts'].append((k, merged[k], v))
            merged[k] = v  # 원격(관리자 수동 배정) 우선

    # 이미 취소된 좌석은 원격에 남아 있는 예전 배정으로 되살리지 않는다.
    # (언팔로우·좌석 변경으로 비운 좌석을, 아직 갱신되지 않은 원격 사본이 다시 채우는 것을 막는다.
    #  원격에서 같은 좌석에 다른 아이디가 새로 배정된 경우에는 그대로 살린다.)
    cancelled_by_seat = {}
    for field, who_key in (('cancellations', 'passenger'), ('unfollow_cancelled', 'author')):
        for c in (out.get(field) or []):
            if not isinstance(c, dict):
                continue
            nk = norm_seat(c.get('seat'))
            h = norm_handle(c.get(who_key))
            if nk and h:
                cancelled_by_seat.setdefault(nk, set()).add(h)
    for k, v in list(stats['remote_only']):
        if norm_handle(v) in cancelled_by_seat.get(k, ()):
            merged.pop(k, None)
            stats['cancelled_kept'].append((k, v))

    # 4호차 4D 등 배정 불가 좌석은 비운다
    blocked = set()
    for src in (out.get('blocked_seats') or [], remote.get('blocked_seats') or []):
        for k in src:
            nk = norm_seat(k)
            if nk:
                blocked.add(nk)

    for k in blocked:
        if k in merged:
            stats['cleared_blocked'].append((k, merged.pop(k)))

    # 1계정 1좌석 — 같은 아이디가 여러 좌석을 가지면 원격에 있는 좌석을 남긴다
    by_handle = {}
    for k, v in merged.items():
        by_handle.setdefault(norm_handle(v), []).append(k)
    for h, keys in by_handle.items():
        if len(keys) < 2:
            continue
        remote_keys = [k for k in keys if norm_handle(rseats.get(k)) == h]
        keep = remote_keys[0] if remote_keys else keys[0]
        for k in keys:
            if k != keep:
                dropped = merged.pop(k)
                stats['dup_handles'].append((h, k, keep, dropped))

    out['seats'] = dict(sorted(merged.items(), key=lambda kv: (int(kv[0].split('호차')[0]), kv[0].split('-')[1])))

    # reserved_seats — 합집합, 이미 배정된 좌석은 보류에서 뺀다
    reserved = {}
    for src in (out.get('reserved_seats') or {}, remote.get('reserved_seats') or {}):
        for k, v in src.items():
            nk = norm_seat(k)
            if nk and nk not in reserved:
                reserved[nk] = str(v).strip()
    for k in list(reserved):
        if k in merged or norm_handle(reserved[k]) in by_handle:
            reserved.pop(k)
    out['reserved_seats'] = reserved

    # blocked_seats — 표기는 그대로 두고 합집합만 (기존 '4-4D' 표기 유지)
    seen = set()
    blocked_out = []
    for src in (out.get('blocked_seats') or [], remote.get('blocked_seats') or []):
        for k in src:
            nk = norm_seat(k) or str(k)
            if nk in seen:
                continue
            seen.add(nk)
            blocked_out.append(k)
    out['blocked_seats'] = blocked_out

    # processed_comments — (작성자, 좌석, 답글시각, 원문) 기준 합집합
    def ckey(c):
        return (norm_handle(c.get('author')), norm_seat(c.get('seat')) or '',
                str(c.get('replied_at') or ''), str(c.get('text') or ''))

    local_comments = list(out.get('processed_comments') or [])
    have = {ckey(c) for c in local_comments}
    added = 0
    for c in (remote.get('processed_comments') or []):
        k = ckey(c)
        if k not in have:
            have.add(k)
            local_comments.append(c)
            added += 1
    out['processed_comments'] = local_comments
    stats['comments_added'] = added

    # cancellations
    def xkey(c):
        return (norm_seat(c.get('seat')) or str(c.get('seat')), norm_handle(c.get('passenger')),
                str(c.get('checked_at') or ''), str(c.get('reason') or ''))

    local_cancel = list(out.get('cancellations') or [])
    have = {xkey(c) for c in local_cancel}
    for c in (remote.get('cancellations') or []):
        k = xkey(c)
        if k not in have:
            have.add(k)
            local_cancel.append(c)
    # 이미 철회된 취소 기록은 버린다 — 같은 좌석을 지금 같은 아이디가 쓰고 있으면 취소가 아니다.
    # (원격 사본이 아직 옛 취소 기록을 갖고 있어도 예외 복구 좌석을 다시 취소로 만들지 않는다)
    def reverted(c):
        nk = norm_seat(c.get('seat'))
        return (c.get('reason') == 'cleaning_no_comment' and nk in merged
                and norm_handle(c.get('passenger')) == norm_handle(merged.get(nk)))

    kept_cancel = [c for c in local_cancel if not reverted(c)]
    stats['cancellations_reverted'] = len(local_cancel) - len(kept_cancel)
    out['cancellations'] = kept_cancel

    # notes · pending_comments · unfollow_cancelled — 문자열 합집합(순서 유지)
    for field in ('notes', 'pending_comments', 'unfollow_cancelled'):
        local_list = list(out.get(field) or [])
        have = {json.dumps(x, ensure_ascii=False, sort_keys=True) for x in local_list}
        for x in (remote.get(field) or []):
            k = json.dumps(x, ensure_ascii=False, sort_keys=True)
            if k not in have:
                have.add(k)
                local_list.append(x)
        out[field] = local_list

    # 나머지 최상위 필드는 로컬 우선, 로컬에 없으면 원격에서 가져온다
    for k, v in remote.items():
        if k not in out:
            out[k] = v

    return out, stats


def main():
    if len(sys.argv) < 4:
        print(__doc__, file=sys.stderr)
        return 2
    local_path, remote_path, out_path = sys.argv[1], sys.argv[2], sys.argv[3]
    try:
        local = load(local_path)
    except Exception as e:
        print('로컬 seats.json 을 읽지 못했어요: %s (%s)' % (local_path, e), file=sys.stderr)
        return 2
    try:
        remote = load(remote_path)
    except Exception as e:
        print('원격 seats.json 을 읽지 못했어요: %s (%s) — 로컬만 사용합니다' % (remote_path, e), file=sys.stderr)
        remote = {}

    merged, s = merge(local, remote)

    with open(out_path, 'w', encoding='utf-8') as f:
        json.dump(merged, f, ensure_ascii=False, indent=2)
        f.write('\n')

    print('좌석 병합: 로컬 %d석 + 원격 %d석 → %d석' % (len(local.get('seats') or {}), len(remote.get('seats') or {}), len(merged['seats'])))
    if s['remote_only']:
        print('  · 원격에만 있던 좌석 %d석 살림: %s' % (
            len(s['remote_only']),
            ', '.join('%s %s' % (seat_label(k), v) for k, v in s['remote_only'][:6]) +
            (' 외' if len(s['remote_only']) > 6 else '')))
    for k, l, r in s['conflicts']:
        print('  · 충돌 %s: 로컬 %s → 원격 %s 우선' % (seat_label(k), l, r))
    for h, k, keep, dropped in s['dup_handles']:
        print('  · 1계정 1좌석: %s 의 %s 취소 (%s 유지)' % (dropped, seat_label(k), seat_label(keep)))
    for k, v in s['cleared_blocked']:
        print('  · 배정 불가 좌석 비움: %s (%s)' % (seat_label(k), v))
    for k, v in s['cancelled_kept']:
        print('  · 취소된 좌석이라 되살리지 않음: %s (%s)' % (seat_label(k), v))
    if s['cancellations_reverted']:
        print('  · 철회된 청소 취소 기록 %d건 제거' % s['cancellations_reverted'])
    if s['comments_added']:
        print('  · 원격 처리기록 %d건 합침' % s['comments_added'])
    return 0


if __name__ == '__main__':
    sys.exit(main())
