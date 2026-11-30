/* =========================================================
   모두레일 MRT-1 · 관리자 전용 좌석 배정 모드
   - 푸터 '관리자 전용' → 비밀번호(SHA-256 해시 비교) → 관리자 뷰
   - 좌석 확정 시 GitHub REST API(PUT /contents)로
     data/seats.json 을 gh-pages · main 두 브랜치에 커밋한다.
   - GitHub 토큰(PAT)은 코드에 넣지 않고 localStorage 에만 둔다.
   ========================================================= */
(function () {
  'use strict';

  /* ---------------- 상수 ---------------- */
  // 비밀번호 원문은 코드에 두지 않는다. SHA-256(hex) 해시만 비교한다.
  var PASS_SHA256 = 'e03d8c2f005d63dfc1a68e568e7e489d8fdb1b55a72ce3ca762f7be844aa9beb';
  var REPO = '555555788888/modurail';
  var FILE_PATH = 'data/seats.json';
  var BRANCHES = ['gh-pages', 'main'];
  var API = 'https://api.github.com';
  var LS_PAT = 'modurail_admin_pat';
  var SS_AUTH = 'modurail_admin_auth';

  var CARS = [1, 2, 3, 4, 5];
  var COLS = ['A', 'B', 'C', 'D'];
  var ROWS = 15;
  var FAMILY_CAR = 4;
  var DATA_URL = './data/seats.json';

  var TYPES = ['new', 'soldout', 'change', 'format'];
  var TYPE_LABEL = {
    'new': '좌석 신청 완료',
    'soldout': '매진좌석',
    'change': '좌석변경',
    'format': '형식오류'
  };
  var HANDLE_RE = /^[a-z0-9._]{1,30}$/;

  /* ---------------- 상태 ---------------- */
  var S = {
    data: null,
    dataError: null,
    seats: new Map(),      // "3호차-7C" -> "@id"
    reserved: new Map(),
    blocked: new Set(),
    car: 1,
    handle: '',
    existing: null,        // { car,row,col,key }  이미 좌석을 가진 아이디
    selection: null,       // { car,row,col,key }
    requested: null,       // 매진/형식오류 때 원래 요청한 좌석
    randomCause: null,     // 'soldout' | 'format' | null
    commentType: 'new',
    step4Plan: null,
    pending: null,         // 공홈 반영에 실패한 작업(재시도용)
    pat: '',
    busy: false,
    fails: 0,
    lockUntil: 0
  };

  /* ---------------- DOM ---------------- */
  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var el = {};

  function grab() {
    el.adminBtn = $('#adminBtn');
    el.viewAdmin = $('#viewAdmin');
    el.viewSeats = $('#viewSeats');
    el.viewHall = $('#viewHall');
    el.adminClose = $('#adminClose');

    el.login = $('#adminLogin');
    el.loginForm = $('#admLoginForm');
    el.pw = $('#admPw');
    el.loginErr = $('#admLoginErr');

    el.conn = $('#admConn');
    el.connText = $('#admConnText');
    el.test = $('#admTest');
    el.pat = $('#admPat');
    el.patSave = $('#admPatSave');
    el.patClear = $('#admPatClear');

    el.stats = $('#admStats');
    el.carTabs = $('#admCarTabs');
    el.map = $('#admMap');

    el.handle = $('#admHandle');
    el.msg = $('#admHandleMsg');

    el.pick = $('#admPick');
    el.carSel = $('#admCarSel');
    el.seatInput = $('#admSeatInput');
    el.directApply = $('#admDirectApply');
    el.randomBtn = $('#admRandomBtn');
    el.reroll = $('#admReroll');

    el.confirm = $('#admConfirm');
    el.result = $('#admResult');

    el.step4 = $('#admStep4');
    el.commentTabs = $('#admCommentTabs');
    el.commentText = $('#admCommentText');
    el.commentCopy = $('#admCommentCopy');
    el.commentHint = $('#admCommentHint');
    el.toast = $('#toast');
  }

  /* ---------------- 유틸 ---------------- */
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function pad(n) { return (n < 10 ? '0' : '') + n; }

  function keyOf(car, row, col) { return car + '호차-' + row + col; }

  // "3호차-7C" / "3-7C" 둘 다 받는다 (기존 데이터에 두 표기가 섞여 있음)
  function parseKey(k) {
    var m = String(k == null ? '' : k).trim().match(/^(\d+)\s*(?:호차)?\s*-\s*(\d+)\s*([A-Da-d])$/);
    if (!m) return null;
    var car = Number(m[1]), row = Number(m[2]), col = m[3].toUpperCase();
    return { car: car, row: row, col: col, key: keyOf(car, row, col) };
  }
  function seatNo(p) { return p.row + p.col; }
  function seatShort(p) { return p.car + '호차 ' + p.row + p.col; }
  function seatFull(p) { return p.car + '호차 ' + p.row + p.col + '번'; }

  function normalizeHandle(v) {
    return String(v == null ? '' : v).trim().replace(/^@+/, '').replace(/\s+/g, '').toLowerCase();
  }

  function kstIso() {
    var d = new Date(Date.now() + 9 * 3600 * 1000);
    return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()) +
      'T' + pad(d.getUTCHours()) + ':' + pad(d.getUTCMinutes()) + '+09:00';
  }

  function toast(msg) {
    if (!el.toast) return;
    el.toast.textContent = msg;
    el.toast.hidden = false;
    requestAnimationFrame(function () { el.toast.classList.add('is-on'); });
    clearTimeout(toast._t);
    toast._t = setTimeout(function () {
      el.toast.classList.remove('is-on');
      setTimeout(function () { el.toast.hidden = true; }, 220);
    }, 2800);
  }

  /* ---------------- SHA-256 ---------------- */
  function sha256Hex(text) {
    var data = new TextEncoder().encode(text);
    return crypto.subtle.digest('SHA-256', data).then(function (buf) {
      var bytes = new Uint8Array(buf), out = '';
      for (var i = 0; i < bytes.length; i++) out += ('0' + bytes[i].toString(16)).slice(-2);
      return out;
    });
  }

  /* ---------------- base64 (UTF-8) ---------------- */
  function b64ToUtf8(b64) {
    var bin = atob(String(b64).replace(/\s/g, ''));
    var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder('utf-8').decode(bytes);
  }
  function utf8ToB64(str) {
    var bytes = new TextEncoder().encode(str), bin = '';
    for (var i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  }

  /* =========================================================
     데이터
     ========================================================= */
  function buildIndex() {
    S.seats = new Map();
    S.reserved = new Map();
    S.blocked = new Set();
    var d = S.data || {};
    var seats = d.seats || {};
    Object.keys(seats).forEach(function (k) {
      var p = parseKey(k);
      if (p) S.seats.set(p.key, seats[k]);
    });
    var reserved = d.reserved_seats || {};
    Object.keys(reserved).forEach(function (k) {
      var p = parseKey(k);
      if (p) S.reserved.set(p.key, reserved[k]);
    });
    (d.blocked_seats || []).forEach(function (k) {
      var p = parseKey(k);
      if (p) S.blocked.add(p.key);
    });
    S.blocked.add(keyOf(4, 4, 'D')); // 4호차 4D 는 언제나 배정 불가
  }

  function cellType(key) {
    if (S.blocked.has(key)) return 'blocked';
    if (S.seats.has(key)) return 'taken';
    if (S.reserved.has(key)) return 'hold';
    return 'open';
  }

  function openSeatKeys() {
    var list = [];
    CARS.forEach(function (car) {
      for (var r = 1; r <= ROWS; r++) {
        for (var i = 0; i < COLS.length; i++) {
          var k = keyOf(car, r, COLS[i]);
          if (cellType(k) === 'open') list.push(k);
        }
      }
    });
    return list;
  }

  function findSeatOf(handle) {
    var target = normalizeHandle(handle);
    var found = null;
    S.seats.forEach(function (id, key) {
      if (!found && normalizeHandle(id) === target) found = parseKey(key);
    });
    return found;
  }

  function totals() {
    var total = CARS.length * ROWS * COLS.length - S.blocked.size;
    var assigned = S.seats.size;
    return { total: total, assigned: assigned, remain: Math.max(0, total - assigned) };
  }

  /* =========================================================
     관리자 좌석표 렌더
     ========================================================= */
  function renderStats() {
    if (!el.stats) return;
    var t = totals();
    el.stats.innerHTML =
      '<div class="adm-stat"><b>' + t.assigned + '</b><span>배정 완료</span></div>' +
      '<div class="adm-stat is-remain"><b>' + t.remain + '</b><span>잔여 좌석</span></div>' +
      '<div class="adm-stat is-blocked"><b>' + S.blocked.size + '</b><span>배정 불가</span></div>';
  }

  function carCounts(car) {
    var taken = 0, total = 0;
    for (var r = 1; r <= ROWS; r++) {
      for (var i = 0; i < COLS.length; i++) {
        var k = keyOf(car, r, COLS[i]);
        if (S.blocked.has(k)) continue;
        total++;
        if (S.seats.has(k)) taken++;
      }
    }
    return { taken: taken, total: total };
  }

  function renderCarTabs() {
    if (!el.carTabs) return;
    el.carTabs.innerHTML = CARS.map(function (car) {
      var c = carCounts(car);
      var sel = car === S.car ? 'true' : 'false';
      var flag = car === FAMILY_CAR ? '<span class="tab-flag">가족석</span>' : '';
      return '<button class="tab" type="button" role="tab" data-adm-car="' + car + '" aria-selected="' + sel + '"' +
        ' aria-label="' + car + '호차 좌석도">' + car + '호차' +
        '<small>' + c.taken + '/' + c.total + '</small>' + flag + '</button>';
    }).join('');
  }

  function seatCell(car, row, col) {
    var key = keyOf(car, row, col);
    var type = cellType(key);
    var label = row + col;
    var inner, title;

    if (type === 'taken') {
      inner = '<span class="seat-num">' + label + '</span><span class="seat-id">' + esc(S.seats.get(key)) + '</span>';
      title = car + '호차 ' + label + ' · ' + S.seats.get(key);
    } else if (type === 'hold') {
      inner = '<span class="seat-num">' + label + '</span><span class="seat-id">' + esc(S.reserved.get(key)) + '</span>';
      title = car + '호차 ' + label + ' · 보류(팔로우 확인 대기) ' + S.reserved.get(key);
    } else if (type === 'blocked') {
      inner = '<span class="seat-icon" aria-hidden="true">🔒</span><span class="seat-num">' + label + '</span>';
      title = car + '호차 ' + label + ' · 배정 불가';
    } else {
      inner = '<span class="seat-num">' + label + '</span>';
      title = car + '호차 ' + label + ' · 선택 가능';
    }

    var sel = (S.selection && S.selection.key === key) ? ' is-selected' : '';
    var req = (S.requested && S.requested.key === key) ? ' is-requested' : '';

    return '<button type="button" class="seat is-' + type + sel + req + '" data-adm-seat="' + key + '"' +
      ' data-type="' + type + '" title="' + esc(title) + '" aria-label="' + esc(title) + '"' +
      ' aria-pressed="' + (sel ? 'true' : 'false') + '">' + inner + '</button>';
  }

  function admRow(car, r, facing) {
    return '<div class="row' + (facing ? ' is-face-' + facing : '') + '">' +
      '<span class="row-no" aria-hidden="true">' + r + '</span>' +
      seatCell(car, r, 'A') + seatCell(car, r, 'B') +
      '<span class="aisle-cell" aria-hidden="true"></span>' +
      seatCell(car, r, 'C') + seatCell(car, r, 'D') +
      '</div>';
  }

  function renderMap() {
    if (!el.map) return;
    var car = S.car;
    var family = car === FAMILY_CAR;
    var rowsHTML;
    var r;

    if (family) {
      var out = [];
      for (r = 1; r <= ROWS; r += 2) {
        if (r + 1 <= ROWS) {
          out.push('<div class="fam-block">' + admRow(car, r, 'up') +
            '<div class="fam-table" aria-hidden="true"><span class="ft-bar is-left"></span><span class="ft-bar is-right"></span></div>' +
            admRow(car, r + 1, 'down') + '</div>');
        } else {
          out.push('<div class="fam-block is-solo">' + admRow(car, r, '') + '</div>');
        }
      }
      rowsHTML = out.join('');
    } else {
      var rows = [];
      for (r = 1; r <= ROWS; r++) rows.push(admRow(car, r, ''));
      rowsHTML = rows.join('');
    }

    el.map.innerHTML =
      '<div class="map' + (family ? ' is-family' : '') + '" role="group" aria-label="제' + car + '호차 좌석도">' +
        '<div class="letters"><span class="lbl"></span><span>A</span><span>B</span>' +
          '<span class="aisle-cell" aria-hidden="true"></span><span>C</span><span>D</span></div>' +
        '<div class="rows">' + rowsHTML + '</div>' +
      '</div>';
  }

  function flashSeat(key) {
    var p = parseKey(key);
    if (!p) return;
    if (p.car !== S.car) {
      S.car = p.car;
      renderCarTabs();
      renderMap();
    }
    var btn = el.map.querySelector('[data-adm-seat="' + key + '"]');
    if (!btn) return;
    btn.classList.add('is-hit');
    btn.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    setTimeout(function () { btn.classList.remove('is-hit'); }, 5200);
  }

  /* =========================================================
     단계 UI
     ========================================================= */
  function setMsg(text, kind) {
    if (!el.msg) return;
    el.msg.className = 'adm-msg' + (kind ? ' is-' + kind : '');
    if (!text) { el.msg.innerHTML = ''; return; }
    var chip = '';
    if (kind === 'change') chip = '<span class="adm-badge is-change">자동 전환 · 좌석변경</span>';
    else if (kind === 'new') chip = '<span class="adm-badge is-new">신규</span>';
    el.msg.innerHTML = chip + '<span class="adm-msg-text">' + esc(text) + '</span>';
  }

  function updateHandleUI(opts) {
    opts = opts || {};
    if (!el.handle) return;
    var h = normalizeHandle(el.handle.value);
    S.handle = h;

    if (!h) {
      S.existing = null;
      setMsg('', '');
      renderPick();
      return;
    }
    if (!HANDLE_RE.test(h)) {
      S.existing = null;
      setMsg('아이디는 영문·숫자·점(.)·밑줄(_)만 쓸 수 있어요.', 'warn');
      renderPick();
      return;
    }

    var found = findSeatOf(h);
    var changed = !!(found && (!S.existing || S.existing.key !== found.key));
    S.existing = found || null;

    if (found) {
      setMsg('현재 ' + seatFull(found) + ' 배정 중 (확정 시 기존 좌석이 자동 취소되고 새 좌석으로 이동됩니다)', 'change');
      if (changed && opts.jump === true) flashSeat(found.key);
    } else {
      setMsg('신규 탑승자예요 — 좌석을 고르면 바로 배정할 수 있어요.', 'new');
    }
    renderPick();
  }

  function currentType() {
    if (S.randomCause === 'format') return 'format';
    if (S.randomCause === 'soldout') return 'soldout';
    return S.existing ? 'change' : 'new';
  }

  function renderPick() {
    if (!el.pick) return;

    if (!S.selection) {
      el.pick.className = 'adm-pick';
      el.pick.innerHTML = '<span class="adm-pick-empty">아직 선택한 좌석이 없어요 · 좌석표를 누르거나 2단계에서 직접 입력해 주세요</span>';
      el.reroll.hidden = true;
      return;
    }

    var t = currentType();
    var html = '<div class="adm-pick-line"><b>' + esc(seatFull(S.selection)) + '</b>' +
      '<span class="adm-badge is-' + t + '">' + TYPE_LABEL[t] + '</span></div>';

    if (S.requested && S.requested.key !== S.selection.key) {
      html += '<p class="adm-pick-sub">요청 <s>' + esc(seatFull(S.requested)) + '</s> → 빈자리 <b>' +
        esc(seatFull(S.selection)) + '</b>(으)로 임의 배정</p>';
    }
    if (S.existing && S.existing.key !== S.selection.key) {
      html += '<p class="adm-pick-sub">기존 좌석 <s>' + esc(seatFull(S.existing)) + '</s> 은 확정 시 자동으로 취소돼요</p>';
    }
    el.pick.className = 'adm-pick is-on';
    el.pick.innerHTML = html;
    el.reroll.hidden = !S.randomCause;
  }

  function chooseSeat(key, opts) {
    opts = opts || {};
    var p = parseKey(key);
    if (!p) return;
    S.selection = p;
    S.requested = opts.requested || null;
    S.randomCause = opts.cause || null;
    if (el.carSel) el.carSel.value = String(p.car);
    if (p.car !== S.car) S.car = p.car;
    renderCarTabs();
    renderMap();
    renderPick();
    flashSeat(key);
  }

  function assignRandom(cause, requestedKey) {
    var open = openSeatKeys();
    if (!open.length) { toast('빈자리가 없어요'); return; }
    var key = open[Math.floor(Math.random() * open.length)];
    var requested = requestedKey ? parseKey(requestedKey) : null;
    chooseSeat(key, { cause: cause, requested: requested });
    if (cause === 'soldout' && requested) {
      var why = cellType(requested.key) === 'blocked' ? '배정할 수 없는 자리'
        : (cellType(requested.key) === 'hold' ? '팔로우 확인 대기 중인 자리' : '이미 매진된 자리');
      toast(seatFull(requested) + '은 ' + why + '라 ' + seatFull(parseKey(key)) + '(으)로 임의 배정했어요');
    } else if (cause === 'format') {
      toast('빈자리인 ' + seatFull(parseKey(key)) + '(으)로 랜덤 배정했어요');
    }
  }

  function attemptSeat(key) {
    var type = cellType(key);
    if (type === 'taken' || type === 'hold' || type === 'blocked') {
      assignRandom('soldout', key);
      return;
    }
    chooseSeat(key, {});
  }

  /* =========================================================
     댓글 문구
     ========================================================= */
  function buildComment(job, type) {
    var seat = seatFull(job.seat);
    if (type === 'soldout') {
      var req = seatFull(job.requested || job.seat);
      return req + '은 이미 매진돼서, 빈자리인 ' + seat + '으로 임의 배정해 드렸어요! 🚂\n팔로우를 유지해야 좌석이 유지돼요.';
    }
    if (type === 'change') {
      return '좌석 변경 반영되어 ' + seat + '으로 이동되었어요! 🚂 팔로우를 유지해야 좌석이 유지돼요.';
    }
    if (type === 'format') {
      return '좌석 형식이 정확하지 않아 빈자리인 ' + seat + '으로 랜덤 배정해 드렸어요! 🚂\n팔로우를 유지해야 좌석이 유지돼요.';
    }
    return seat + ' 좌석 신청 완료!🚂\n팔로우를 유지해야 좌석이 유지돼요.';
  }

  function resultCode(type) {
    if (type === 'soldout') return 'reassigned_admin_soldout';
    if (type === 'format') return 'reassigned_format';
    if (type === 'change') return 'changed_admin';
    return 'seated';
  }

  function renderStep4(plan) {
    if (!el.step4) return;
    S.step4Plan = plan;
    S.commentType = plan.type;
    el.step4.hidden = false;

    el.commentTabs.innerHTML = TYPES.map(function (t) {
      var disabled = (t === 'soldout' && !plan.requested);
      return '<button type="button" class="adm-ctab" role="tab" data-adm-type="' + t + '"' +
        ' aria-selected="' + (t === S.commentType ? 'true' : 'false') + '"' +
        (disabled ? ' disabled aria-disabled="true"' : '') + '>' + TYPE_LABEL[t] + '</button>';
    }).join('');

    updateComment();
    el.step4.scrollIntoView({ block: 'start', behavior: 'smooth' });
  }

  function updateComment() {
    var plan = S.step4Plan;
    if (!plan || !el.commentText) return;
    var t = S.commentType;
    el.commentText.textContent = buildComment(plan, t);
    el.commentTabs.querySelectorAll('.adm-ctab').forEach(function (b) {
      b.setAttribute('aria-selected', b.getAttribute('data-adm-type') === t ? 'true' : 'false');
    });
    if (el.commentHint) {
      el.commentHint.textContent = '확정 유형 · ' + TYPE_LABEL[t] + ' — 인스타그램 답글에 그대로 붙여넣으면 돼요.';
    }
    el.commentCopy.textContent = '복사';
    el.commentCopy.classList.remove('is-done');
  }

  function copyComment() {
    var text = el.commentText ? el.commentText.textContent : '';
    if (!text) return;
    var done = function () {
      el.commentCopy.textContent = '복사됨 ✓';
      el.commentCopy.classList.add('is-done');
      toast('댓글 문구를 복사했어요');
      setTimeout(function () {
        el.commentCopy.textContent = '복사';
        el.commentCopy.classList.remove('is-done');
      }, 1800);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, function () { legacyCopy(text, done); });
    } else {
      legacyCopy(text, done);
    }
  }
  function legacyCopy(text, done) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); done(); } catch (e) { toast('복사하지 못했어요'); }
    document.body.removeChild(ta);
  }

  /* =========================================================
     seats.json 갱신 (로컬 · 원격 공통)
     ========================================================= */
  function mutate(json, plan) {
    if (!json || typeof json !== 'object') return false;
    if (!json.seats || typeof json.seats !== 'object') json.seats = {};

    var handle = normalizeHandle(plan.handle);
    var display = '@' + handle;

    // 1계정 1좌석 — 같은 아이디의 기존 좌석은 취소
    var prevKey = null;
    Object.keys(json.seats).forEach(function (k) {
      if (normalizeHandle(json.seats[k]) === handle) {
        var p = parseKey(k);
        var prev = p ? p.key : k;
        if (prev !== plan.seat.key) prevKey = prev;
        delete json.seats[k];
      }
    });

    json.seats[plan.seat.key] = display;

    // 보류(reserved_seats) 정리 — 이 자리/이 아이디가 걸려 있으면 해제
    if (json.reserved_seats && typeof json.reserved_seats === 'object') {
      Object.keys(json.reserved_seats).forEach(function (k) {
        var p = parseKey(k);
        if (normalizeHandle(json.reserved_seats[k]) === handle || (p && p.key === plan.seat.key)) {
          delete json.reserved_seats[k];
        }
      });
    }

    var nowIso = kstIso();

    if (!Array.isArray(json.processed_comments)) json.processed_comments = [];
    var entry = {
      comment_id: null,
      author: display,
      text: plan.requested ? seatFull(plan.requested) : seatFull(plan.seat),
      following: true,
      result: resultCode(plan.type),
      seat: plan.seat.key,
      reply: plan.comment,
      reply_type: 'thread',
      replied_at: nowIso,
      source: 'admin_web',
      note: '관리자 모드에서 수동 배정'
    };
    if (plan.requested) entry.requested = seatFull(plan.requested);
    if (prevKey) entry.previous_seat = prevKey;
    json.processed_comments.push(entry);

    if (prevKey) {
      if (!Array.isArray(json.cancellations)) json.cancellations = [];
      json.cancellations.push({
        seat: prevKey,
        passenger: display,
        reason: 'seat_change_admin',
        checked_at: nowIso,
        note: '관리자 모드에서 ' + seatFull(plan.seat) + '(으)로 좌석 변경'
      });
    }

    if (!Array.isArray(json.notes)) json.notes = [];
    json.notes.push(nowIso.slice(0, 16).replace('T', ' ') + ' 관리자 모드: ' + display + ' ' +
      TYPE_LABEL[plan.type] + ' → ' + seatFull(plan.seat) +
      (plan.requested ? ' (요청 ' + seatFull(plan.requested) + ')' : '') +
      (prevKey ? ' · 이전 ' + prevKey : ''));

    return true;
  }

  /* =========================================================
     GitHub REST API
     ========================================================= */
  function ghFetch(path, opts) {
    opts = opts || {};
    var headers = {
      'Accept': 'application/vnd.github+json',
      'Authorization': 'Bearer ' + S.pat,
      'X-GitHub-Api-Version': '2022-11-28'
    };
    var init = { method: opts.method || 'GET', headers: headers, mode: 'cors', cache: 'no-store' };
    if (opts.body) {
      headers['Content-Type'] = 'application/json';
      init.body = JSON.stringify(opts.body);
    }
    return fetch(API + path, init).then(function (res) {
      return res.json().then(function (data) {
        return { status: res.status, ok: res.ok, data: data };
      }, function () {
        return { status: res.status, ok: res.ok, data: null };
      });
    }, function (err) {
      return { status: 0, ok: false, data: null, netError: String((err && err.message) || err) };
    });
  }

  function apiError(res) {
    if (!res) return '알 수 없는 오류';
    if (res.status === 0) return '네트워크 연결 실패';
    if (res.status === 401) return 'PAT가 올바르지 않아요 (401)';
    if (res.status === 403) return '권한이 없어요 — Contents: Read and write 확인 (403)';
    if (res.status === 404) return '저장소·브랜치를 찾지 못했어요 (404)';
    if (res.status === 409) return '동시 수정 충돌 (409) — 다시 시도해 주세요';
    if (res.status === 422) return '요청 형식 오류 (422)';
    var msg = res.data && res.data.message ? ' · ' + res.data.message : '';
    return 'HTTP ' + (res.status || '?') + msg;
  }

  function commitMessage(plan) {
    return 'seats(admin): @' + normalizeHandle(plan.handle) + ' → ' + seatFull(plan.seat) +
      ' (' + TYPE_LABEL[plan.type] + ')';
  }

  function pushBranch(branch, plan) {
    var attempt = 0;

    function once() {
      return ghFetch('/repos/' + REPO + '/contents/' + FILE_PATH + '?ref=' + encodeURIComponent(branch) + '&_=' + Date.now())
        .then(function (get) {
          if (!get.ok) return { branch: branch, ok: false, error: apiError(get) };
          if (!get.data || !get.data.content || !get.data.sha) {
            return { branch: branch, ok: false, error: '파일 내용을 읽지 못했어요' };
          }
          var json;
          try {
            json = JSON.parse(b64ToUtf8(get.data.content));
          } catch (e) {
            return { branch: branch, ok: false, error: 'seats.json 형식이 올바르지 않아요' };
          }
          mutate(json, plan);
          var body = {
            message: commitMessage(plan),
            content: utf8ToB64(JSON.stringify(json, null, 2) + '\n'),
            sha: get.data.sha,
            branch: branch
          };
          return ghFetch('/repos/' + REPO + '/contents/' + FILE_PATH, { method: 'PUT', body: body })
            .then(function (put) {
              if (put.ok) {
                var sha = (put.data && put.data.commit && put.data.commit.sha) || '';
                return { branch: branch, ok: true, sha: sha };
              }
              if (put.status === 409 && attempt === 0) {
                attempt++;
                return once(); // 최신 sha 를 다시 읽고 한 번만 재시도
              }
              return { branch: branch, ok: false, error: apiError(put) };
            });
        });
    }
    return once();
  }

  function setBusy(on) {
    S.busy = on;
    if (!el.confirm) return;
    el.confirm.disabled = on;
    el.confirm.textContent = on ? '공홈에 반영하는 중…' : '좌석 확정 및 공홈 반영';
  }

  function showResult(kind, lines) {
    if (!el.result) return;
    el.result.hidden = false;
    el.result.className = 'adm-result is-' + kind;
    var html = lines.map(function (l) { return '<p class="adm-result-line">' + l + '</p>'; }).join('');
    if (kind !== 'ok' && S.pending) {
      html += '<button type="button" class="adm-btn-sm" id="admRetry">공홈에 다시 반영</button>';
    }
    el.result.innerHTML = html;
    var retry = document.getElementById('admRetry');
    if (retry) retry.addEventListener('click', function () { pushAll(S.pending); });
  }

  function pushAll(plan) {
    if (!plan || S.busy) return;
    if (!S.pat) {
      showResult('warn', ['GitHub PAT가 저장되어 있지 않아 <b>공홈에는 아직 반영되지 않았어요.</b>',
        '위쪽 PAT 칸에 토큰을 저장한 뒤 <b>[공홈에 다시 반영]</b>을 눌러 주세요.']);
      return;
    }
    setBusy(true);
    el.result.hidden = false;
    el.result.className = 'adm-result is-info';
    el.result.innerHTML = '<p class="adm-result-line">GitHub에 올리는 중…</p>';

    var results = [];
    var chain = Promise.resolve();
    BRANCHES.forEach(function (branch) {
      chain = chain.then(function () {
        el.result.className = 'adm-result is-info';
        el.result.innerHTML = '<p class="adm-result-line">GitHub에 올리는 중… <b>' + esc(branch) + '</b></p>';
        return pushBranch(branch, plan).then(function (r) {
          results.push(r);
        });
      });
    });

    chain.then(function () {
      setBusy(false);
      var lines = results.map(function (r) {
        if (r.ok) {
          return '<b>' + esc(r.branch) + '</b> 반영 완료' + (r.sha ? ' <code>' + esc(r.sha.slice(0, 7)) + '</code>' : '');
        }
        return '<b>' + esc(r.branch) + '</b> 반영 실패 — ' + esc(r.error || '알 수 없는 오류');
      });
      var okCount = results.filter(function (r) { return r.ok; }).length;

      if (okCount === results.length) {
        lines.push('<span class="adm-dim">1~2분 뒤 <b>https://555555788888.github.io/modurail/</b> 에 반영돼요.</span>');
        S.pending = null;
        showResult('ok', lines);
        // 라이브 파일은 Pages 빌드에 1~2분 걸리므로 여기서 다시 읽지 않는다.
        // (지금 다시 읽으면 방금 반영한 좌석이 되레 사라져 보인다. 공개 화면은 applyLocal 로 이미 갱신됨)
      } else if (okCount > 0) {
        lines.push('<span class="adm-dim">일부 브랜치만 반영됐어요. 아래 버튼으로 다시 시도해 주세요.</span>');
        showResult('warn', lines);
      } else {
        lines.push('<span class="adm-dim">화면에는 이미 반영되어 있어요. PAT·권한을 확인한 뒤 다시 시도해 주세요.</span>');
        showResult('err', lines);
      }
    }, function (err) {
      setBusy(false);
      showResult('err', ['반영 중 오류가 났어요 — ' + esc(String((err && err.message) || err))]);
    });
  }

  /* =========================================================
     PAT · 연결 상태
     ========================================================= */
  function readPat() {
    try { return localStorage.getItem(LS_PAT) || ''; } catch (e) { return ''; }
  }
  function writePat(v) {
    try {
      if (v) localStorage.setItem(LS_PAT, v);
      else localStorage.removeItem(LS_PAT);
    } catch (e) { toast('이 브라우저에서는 토큰을 저장할 수 없어요'); }
  }
  function maskPat(v) {
    if (!v) return 'github_pat_…';
    return '저장됨 · ' + v.slice(0, 4) + '…' + v.slice(-4);
  }

  function setConn(state, text) {
    if (!el.conn) return;
    el.conn.setAttribute('data-state', state);
    el.connText.textContent = text;
  }

  function updatePatUI() {
    if (!el.pat) return;
    if (S.pat) {
      el.pat.value = '';
      el.pat.placeholder = maskPat(S.pat);
      el.patClear.hidden = false;
    } else {
      el.pat.placeholder = 'github_pat_…';
      el.patClear.hidden = true;
    }
  }

  function savePat() {
    var v = String(el.pat.value || '').trim();
    if (!v) { toast('PAT를 입력해 주세요'); el.pat.focus(); return; }
    if (v.length < 20) { toast('PAT가 너무 짧아요 — 다시 확인해 주세요'); return; }
    S.pat = v;
    writePat(v);
    updatePatUI();
    toast('PAT를 이 브라우저에 저장했어요');
    testConnection();
  }

  function clearPat() {
    S.pat = '';
    writePat('');
    updatePatUI();
    setConn('idle', 'PAT를 저장하면 연결을 확인해요');
    toast('저장된 PAT를 지웠어요');
  }

  function testConnection() {
    if (!S.pat) { setConn('idle', 'PAT를 저장하면 연결을 확인해요'); return; }
    setConn('checking', 'GitHub 연결 확인 중…');
    ghFetch('/repos/' + REPO).then(function (repo) {
      if (!repo.ok) { setConn('err', apiError(repo)); return; }
      var perm = (repo.data && repo.data.permissions) || null;
      if (perm && perm.push === false) {
        setConn('err', '읽기 전용 토큰이에요 — Contents: Read and write 로 다시 발급해 주세요');
        return;
      }
      return ghFetch('/repos/' + REPO + '/contents/' + FILE_PATH + '?ref=gh-pages&_=' + Date.now())
        .then(function (file) {
          if (!file.ok) {
            setConn('err', 'gh-pages 브랜치의 seats.json 을 읽지 못했어요 — ' + apiError(file));
            return;
          }
          setConn('ok', 'GitHub 연결됨 · gh-pages · main 쓰기 가능');
        });
    });
  }

  /* =========================================================
     화면 전환 · 잠금
     ========================================================= */
  function openLogin() {
    if (!el.login) return;
    el.login.hidden = false;
    document.body.style.overflow = 'hidden';
    el.pw.value = '';
    el.loginErr.hidden = true;
    setTimeout(function () { el.pw.focus(); }, 40);
  }
  function closeLogin() {
    if (!el.login) return;
    el.login.hidden = true;
    document.body.style.overflow = '';
  }

  function loginError(text) {
    el.loginErr.textContent = text;
    el.loginErr.hidden = false;
    if (el.login) {
      el.login.querySelector('.adm-login').classList.remove('is-shake');
      void el.login.querySelector('.adm-login').offsetWidth;
      el.login.querySelector('.adm-login').classList.add('is-shake');
    }
  }

  function onLoginSubmit(e) {
    if (e) e.preventDefault();
    var v = String(el.pw.value || '');
    if (!v) { loginError('비밀번호를 입력해 주세요.'); return; }
    if (!(window.crypto && window.crypto.subtle && window.crypto.subtle.digest)) {
      loginError('이 페이지는 https 주소에서만 관리자 모드를 열 수 있어요.');
      return;
    }
    if (S.lockUntil > Date.now()) { loginError('잠시 후 다시 시도해 주세요.'); return; }

    sha256Hex(v).then(function (hex) {
      if (hex === PASS_SHA256) {
        try { sessionStorage.setItem(SS_AUTH, '1'); } catch (err) {}
        S.fails = 0;
        closeLogin();
        openAdmin();
      } else {
        S.fails++;
        if (S.fails >= 5) { S.lockUntil = Date.now() + 5000; S.fails = 0; }
        loginError('비밀번호가 맞지 않아요.');
        el.pw.value = '';
        el.pw.focus();
      }
    }, function () {
      loginError('비밀번호를 확인하지 못했어요. 새로고침 후 다시 시도해 주세요.');
    });
  }

  function openAdmin() {
    document.body.classList.add('is-admin');
    el.viewAdmin.hidden = false;
    el.viewSeats.hidden = true;
    el.viewHall.hidden = true;
    window.scrollTo({ top: 0, behavior: 'auto' });
    loadAdminData();
  }

  function closeAdmin() {
    document.body.classList.remove('is-admin');
    el.viewAdmin.hidden = true;
    try { sessionStorage.removeItem(SS_AUTH); } catch (e) {}
    if (window.MODURAIL && window.MODURAIL.showSeats) window.MODURAIL.showSeats();
    else el.viewSeats.hidden = false;
    window.scrollTo({ top: 0, behavior: 'auto' });
  }

  /* =========================================================
     데이터 로드
     ========================================================= */
  function loadAdminData() {
    el.map.innerHTML = '<p class="adm-loading">좌석표를 불러오는 중…</p>';
    el.stats.innerHTML = '';

    return fetch(DATA_URL + '?t=' + Date.now(), { cache: 'no-store' })
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      })
      .then(function (json) {
        S.data = json;
        S.dataError = null;
      }, function (err) {
        S.data = null;
        S.dataError = String((err && err.message) || err);
      })
      .then(function () {
        buildIndex();
        renderStats();
        renderCarTabs();
        renderPick();
        if (S.dataError) {
          el.map.innerHTML = '<p class="adm-error">좌석 데이터를 불러오지 못했어요 (' + esc(S.dataError) + ').<br>' +
            '공홈 주소(https://555555788888.github.io/modurail/)에서 새로고침해 주세요.</p>';
        } else {
          renderMap();
          updateHandleUI({ jump: false });
        }
      });
  }

  /* =========================================================
     확정
     ========================================================= */
  function onConfirm() {
    if (S.busy) return;

    var handle = normalizeHandle(el.handle.value);
    if (!S.data) {
      showResult('err', ['좌석 데이터를 아직 불러오지 못했어요. 새로고침 후 다시 시도해 주세요.']);
      return;
    }
    if (!handle) {
      setMsg('아이디를 먼저 입력해 주세요.', 'warn');
      el.handle.focus();
      return;
    }
    if (!HANDLE_RE.test(handle)) {
      setMsg('아이디는 영문·숫자·점(.)·밑줄(_)만 쓸 수 있어요.', 'warn');
      el.handle.focus();
      return;
    }
    if (!S.selection) {
      showResult('warn', ['좌석을 먼저 선택해 주세요. 좌석표를 누르거나 2단계에서 직접 입력할 수 있어요.']);
      el.map.scrollIntoView({ block: 'center', behavior: 'smooth' });
      return;
    }

    var type = currentType();
    var plan = {
      handle: handle,
      seat: { car: S.selection.car, row: S.selection.row, col: S.selection.col, key: S.selection.key },
      requested: S.requested ? { car: S.requested.car, row: S.requested.row, col: S.requested.col, key: S.requested.key } : null,
      type: type,
      comment: ''
    };
    plan.comment = buildComment(plan, type);

    var prevSeat = S.existing ? S.existing : null;

    // 1) 로컬 상태 + 화면 좌석표 즉시 갱신
    mutate(S.data, plan);
    buildIndex();
    S.pending = plan;
    S.selection = null;
    S.requested = null;
    S.randomCause = null;
    renderStats();
    renderCarTabs();
    renderMap();
    renderPick();
    flashSeat(plan.seat.key);
    updateHandleUI({ jump: false });

    if (window.MODURAIL && window.MODURAIL.applyLocal) {
      try { window.MODURAIL.applyLocal(JSON.parse(JSON.stringify(S.data))); } catch (e) {}
    }

    var head = '<b>@' + esc(handle) + '</b> → <b>' + esc(seatFull(plan.seat)) + '</b> · ' + TYPE_LABEL[type] +
      (prevSeat && prevSeat.key !== plan.seat.key ? ' <span class="adm-dim">(기존 ' + esc(seatFull(prevSeat)) + ' 취소)</span>' : '');
    S.lastHead = head;

    showResult('info', [head, '<span class="adm-dim">화면 좌석표에 먼저 반영했어요.</span>']);
    renderStep4(plan);
    pushAll(plan);
  }

  /* =========================================================
     이벤트
     ========================================================= */
  function bind() {
    el.adminBtn.addEventListener('click', function () {
      var authed = false;
      try { authed = sessionStorage.getItem(SS_AUTH) === '1'; } catch (e) {}
      if (authed) openAdmin(); else openLogin();
    });

    el.login.addEventListener('click', function (e) {
      if (e.target.closest('[data-adm-close]')) closeLogin();
    });
    el.loginForm.addEventListener('submit', onLoginSubmit);

    el.adminClose.addEventListener('click', closeAdmin);

    el.test.addEventListener('click', testConnection);
    el.patSave.addEventListener('click', savePat);
    el.patClear.addEventListener('click', clearPat);
    el.pat.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); savePat(); }
    });

    el.carTabs.addEventListener('click', function (e) {
      var b = e.target.closest('[data-adm-car]');
      if (!b) return;
      S.car = Number(b.getAttribute('data-adm-car'));
      if (el.carSel) el.carSel.value = String(S.car);
      renderCarTabs();
      renderMap();
    });

    el.map.addEventListener('click', function (e) {
      var b = e.target.closest('[data-adm-seat]');
      if (!b) return;
      attemptSeat(b.getAttribute('data-adm-seat'));
    });

    var t = null;
    el.handle.addEventListener('input', function () {
      // 앞의 @ 는 입력칸 왼쪽에 이미 붙어 있으므로 값에서 지운다 (@@ 중복 방지)
      if (el.handle.value.charAt(0) === '@') {
        el.handle.value = el.handle.value.replace(/^@+\s*/, '');
      }
      clearTimeout(t);
      var h = normalizeHandle(el.handle.value);
      t = setTimeout(function () {
        // 아이디가 이미 좌석을 가지고 있으면 그 호차로 이동
        var before = S.handle;
        updateHandleUI({ jump: (h && h !== before) });
      }, 260);
    });
    el.handle.addEventListener('blur', function () {
      clearTimeout(t);
      updateHandleUI({ jump: false });
    });

    el.directApply.addEventListener('click', applyDirect);
    el.seatInput.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') { e.preventDefault(); applyDirect(); }
    });
    el.randomBtn.addEventListener('click', function () { assignRandom('format', null); });
    el.reroll.addEventListener('click', function () {
      assignRandom(S.randomCause || 'format', S.requested ? S.requested.key : null);
    });

    el.confirm.addEventListener('click', onConfirm);

    el.commentTabs.addEventListener('click', function (e) {
      var b = e.target.closest('[data-adm-type]');
      if (!b || b.disabled) return;
      S.commentType = b.getAttribute('data-adm-type');
      updateComment();
    });
    el.commentCopy.addEventListener('click', copyComment);

    document.addEventListener('keydown', function (e) {
      if (e.key !== 'Escape') return;
      if (el.login && !el.login.hidden) { closeLogin(); return; }
      if (document.activeElement === el.pw) closeLogin();
    });

    window.addEventListener('hashchange', function () {
      if (location.hash === '#admin') {
        var authed = false;
        try { authed = sessionStorage.getItem(SS_AUTH) === '1'; } catch (e) {}
        if (authed) openAdmin(); else openLogin();
      }
    });
  }

  function applyDirect() {
    var raw = String(el.seatInput.value || '').trim().toUpperCase().replace(/\s+/g, '').replace(/번$/, '');
    var car = Number(el.carSel.value);
    var mCar = raw.match(/^(\d{1,2})호차/);
    if (mCar) {
      car = Number(mCar[1]);
      raw = raw.slice(mCar[0].length);
    }
    var m = raw.match(/^(\d{1,2})([A-D])$/);
    if (!m || !(car >= 1 && car <= 5)) {
      toast('좌석 형식이 아니에요 — 빈자리로 랜덤 배정할게요');
      assignRandom('format', null);
      return;
    }
    var row = Number(m[1]);
    if (row < 1 || row > ROWS) {
      toast('1~' + ROWS + '열까지만 있어요 — 빈자리로 랜덤 배정할게요');
      assignRandom('format', null);
      return;
    }
    if (el.carSel) el.carSel.value = String(car);
    attemptSeat(keyOf(car, row, m[2]));
  }

  /* =========================================================
     시작
     ========================================================= */
  function init() {
    grab();
    if (!el.adminBtn || !el.viewAdmin) return;

    S.pat = readPat();
    bind();
    updatePatUI();
    if (S.pat) testConnection(); else setConn('idle', 'PAT를 저장하면 연결을 확인해요');

    var authed = false;
    try { authed = sessionStorage.getItem(SS_AUTH) === '1'; } catch (e) {}
    if (location.hash === '#admin' || authed) {
      if (authed) openAdmin(); else openLogin();
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
