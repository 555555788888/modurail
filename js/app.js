/* =========================================================
   모두레일 MRT-1 · app.js
   데이터: ./data/seats.json (정기 배정 07:30 · 17:00 · 20:00 · 22:00, 그 사이에도 수시 반영)
   ========================================================= */
(function () {
  'use strict';

  var CARS = [1, 2, 3, 4, 5];
  var COLS = ['A', 'B', 'C', 'D'];
  var ROWS = 15;
  var TOTAL_SEATS = 300;
  var FAMILY_CAR = 4;
  // 가족석 안내용 미니 아이콘 — 마주 보는 4석 + 가운데 테이블 (이모지 대신 SVG로 어느 기기에서나 같게 보이게)
  var FAM_ICON = '<svg class="fam-icon" viewBox="0 0 18 14" aria-hidden="true">' +
    '<rect x="1" y="1" width="7" height="4.4" rx="1.2"/>' +
    '<rect x="10" y="1" width="7" height="4.4" rx="1.2"/>' +
    '<rect class="fam-icon-bar" x="1" y="6.3" width="16" height="1.5" rx="0.75"/>' +
    '<rect x="1" y="8.6" width="7" height="4.4" rx="1.2"/>' +
    '<rect x="10" y="8.6" width="7" height="4.4" rx="1.2"/></svg>';
  var DATA_URL = './data/seats.json';
  var HALL_URL = './data/hall-of-fame.json';
  var REFRESH_MS = 180000; // 3분마다 조용히 다시 읽기

  var state = {
    car: 1,
    mode: 'single',        // single | overview
    view: 'seats',         // seats | hall
    data: null,
    seats: new Map(),      // "1-1A" -> { id, at, note, reassigned }
    reserved: new Map(),   // "1-4D" -> id
    blocked: new Set(),    // "4-4D"
    hall: null,
    loadedAt: null,
    lastFocused: null
  };

  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var $$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };

  var el = {
    fameBtn: $('#fameBtn'),
    viewSeats: $('#viewSeats'),
    viewHall: $('#viewHall'),
    statAssigned: $('#statAssigned'),
    statTotal: $('#statTotal'),
    statRemain: $('#statRemain'),
    progressBar: $('#progressBar'),
    progressFill: $('#progressFill'),
    nextUpdate: $('#nextUpdate'),
    lastUpdated: $('#lastUpdated'),
    searchForm: $('#searchForm'),
    searchInput: $('#searchInput'),
    tabRow: $('#tabRow'),
    overviewBtn: $('#overviewBtn'),
    ovLabel: $('.ov-label'),
    seatPanel: $('#seatPanel'),
    seatEyebrow: $('#seatEyebrow'),
    seatTitle: $('#seatTitle'),
    seatSub: $('#seatSub'),
    seatBody: $('#seatBody'),
    hallSurvivors: $('#hallSurvivors'),
    modal: $('#modal'),
    ticket: $('.ticket'),
    ticketKind: $('#ticketKind'),
    ticketSeat: $('#ticketSeat'),
    ticketVipBadge: $('#ticketVipBadge'),
    ticketStaffBadge: $('#ticketStaffBadge'),
    ticketId: $('#ticketId'),
    ticketDetail: $('#ticketDetail'),
    ticketNote: $('#ticketNote'),
    ticketCopy: $('#ticketCopy'),
    toast: $('#toast')
  };

  /* ---------------- 유틸 ---------------- */
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function pad(n) { return (n < 10 ? '0' : '') + n; }

  // "2026-11-29T19:03+09:00" -> "2026.11.29 19:03" (원본 문자열의 시각을 그대로 사용)
  function fmtStamp(iso) {
    if (!iso) return '—';
    var m = String(iso).match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
    if (!m) return String(iso);
    return m[1] + '.' + m[2] + '.' + m[3] + ' ' + m[4] + ':' + m[5];
  }
  function parseSeatKey(k) {
    var m = String(k).match(/^(\d+)\s*(?:호차)?\s*-\s*(\d+)\s*([A-Da-d])$/);
    if (!m) return null;
    return { car: Number(m[1]), num: m[2], col: m[3].toUpperCase() };
  }
  function keyOf(car, num, col) { return car + '-' + num + col; }

  function kstNow() {
    return new Date(Date.now() + 9 * 3600 * 1000); // getUTC* 로 KST 벽시계를 읽는다
  }
  var UPDATE_SLOTS = [[7, 30], [17, 0], [20, 0], [22, 0]]; // 정기 배정: 오전 7시 30분 · 오후 5시 · 저녁 8시 · 밤 10시 (그 사이 수시 반영)
  function nextUpdateText() {
    var k = kstNow();
    var nowMin = k.getUTCHours() * 60 + k.getUTCMinutes();
    var slot = null;
    for (var i = 0; i < UPDATE_SLOTS.length; i++) {
      if (UPDATE_SLOTS[i][0] * 60 + UPDATE_SLOTS[i][1] > nowMin) { slot = UPDATE_SLOTS[i]; break; }
    }
    var day = '오늘';
    if (slot === null) { slot = UPDATE_SLOTS[0]; day = '내일'; }
    var slotMin = slot[0] * 60 + slot[1];
    var label = day + ' ' + pad(slot[0]) + ':' + pad(slot[1]);
    var minsLeft = (slotMin - nowMin + 1440) % 1440;
    var near = '';
    if (minsLeft <= 60) {
      near = ' · 약 ' + minsLeft + '분 뒤';
    } else {
      var lh = Math.floor(minsLeft / 60);
      var lm = minsLeft % 60;
      near = ' · 약 ' + (lm > 0 ? lh + '시간 ' + lm + '분 뒤' : lh + '시간 뒤');
    }
    return '다음 갱신 ' + label + near;
  }

  var toastTimer = null;
  function toast(msg) {
    el.toast.textContent = msg;
    el.toast.hidden = false;
    requestAnimationFrame(function () { el.toast.classList.add('is-on'); });
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      el.toast.classList.remove('is-on');
      setTimeout(function () { el.toast.hidden = true; }, 220);
    }, 2600);
  }

  /* ---------------- 데이터 ---------------- */
  function buildState(raw) {
    var seats = new Map();
    var reserved = new Map();
    var blocked = new Set();
    var times = new Map();
    var reassigned = new Map();
    var results = new Map();

    ((raw.processed_comments) || []).forEach(function (c) {
      if (c && c.seat) {
        times.set(c.seat, { at: c.replied_at || c.reply_at || null, author: c.author || null });
        results.set(c.seat, c.result || '');
        if (c.result && c.result.indexOf('reassigned') === 0) {
          reassigned.set(c.seat, c.requested || null);
        }
      }
      if (c && c.author && !c.seat) results.set('author:' + c.author, c.result || '');
    });

    var vipSet = new Map();
    (raw.vip_tickets || []).forEach(function (v) {
      if (v && v.seat) {
        var p = parseSeatKey(v.seat);
        if (p) vipSet.set(keyOf(p.car, p.num, p.col), v);
      }
    });

    var staffSet = new Map();
    (raw.staff_members || []).forEach(function (s) {
      if (s && s.seat) {
        var p = parseSeatKey(s.seat);
        if (p) staffSet.set(keyOf(p.car, p.num, p.col), s);
      }
    });

    Object.keys(raw.seats || {}).forEach(function (k) {
      var p = parseSeatKey(k);
      if (!p) return;
      var key = keyOf(p.car, p.num, p.col);
      var id = raw.seats[k];
      var t = times.get(k);
      if (t && t.author && String(t.author).toLowerCase() !== String(id).toLowerCase()) t = null;
      var vip = vipSet.get(key) || null;
      var staff = staffSet.get(key) || null;
      seats.set(key, {
        id: id,
        at: t ? t.at : null,
        requested: reassigned.get(k) || null,
        result: results.get(k) || '',
        vip: vip,
        staff: staff
      });
    });

    Object.keys(raw.reserved_seats || {}).forEach(function (k) {
      var p = parseSeatKey(k);
      if (!p) return;
      reserved.set(keyOf(p.car, p.num, p.col), raw.reserved_seats[k]);
    });

    (raw.blocked_seats || []).forEach(function (k) {
      var p = parseSeatKey(k);
      if (p) blocked.add(keyOf(p.car, p.num, p.col));
    });

    state.data = raw;
    state.seats = seats;
    state.reserved = reserved;
    state.blocked = blocked;
    state.loadedAt = new Date();
  }

  function usablePerCar(car) {
    var blocked = 0;
    state.blocked.forEach(function (k) { if (Number(k.split('-')[0]) === car) blocked++; });
    return ROWS * COLS.length - blocked;
  }
  function assignedPerCar(car) {
    var n = 0;
    state.seats.forEach(function (v, k) { if (Number(k.split('-')[0]) === car) n++; });
    return n;
  }

  function loadData(silent) {
    var bust = DATA_URL + '?t=' + Date.now();
    return fetch(bust, { cache: 'no-store' })
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        var lm = res.headers.get('Last-Modified');
        state.lastModified = lm ? new Date(lm) : null;
        return res.json();
      })
      .then(function (json) {
        buildState(json);
        renderAll();
        if (silent !== true) fetchHall();
        return true;
      })
      .catch(function (err) {
        if (silent === true) return false;
        renderError(err);
        return false;
      });
  }

  function fetchHall() {
    return fetch('./data/hall-of-fame.json?t=' + Date.now(), { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (j) { state.hall = j || null; })
      .catch(function () { state.hall = null; })
      .then(function () { if (state.view === 'hall') renderHall(); });
  }

  /* ---------------- 상단 요약 ---------------- */
  function renderSummary() {
    var assigned = state.seats.size;
    var total = TOTAL_SEATS - state.blocked.size; // 299 (4-4D 제외)
    var remain = Math.max(0, total - assigned);
    el.statAssigned.textContent = assigned;
    el.statTotal.textContent = total;
    el.statRemain.textContent = remain;

    var pct = total ? Math.round((assigned / total) * 100) : 0;
    el.progressFill.style.width = Math.max(1.5, pct) + '%';
    el.progressBar.setAttribute('aria-valuenow', String(pct));
    el.progressBar.setAttribute('aria-valuetext', assigned + '석 / ' + total + '석 배정');

    var stamp = state.lastModified
      ? fmtKstDate(state.lastModified)
      : (state.loadedAt ? fmtKstDate(state.loadedAt) + ' (불러온 시각)' : '—');
    el.lastUpdated.textContent = stamp;
    el.nextUpdate.textContent = nextUpdateText();
  }

  // Date 객체를 KST 벽시계로 "YYYY.MM.DD HH:mm"
  function fmtKstDate(d) {
    var k = new Date(d.getTime() + 9 * 3600 * 1000);
    return k.getUTCFullYear() + '.' + pad(k.getUTCMonth() + 1) + '.' + pad(k.getUTCDate()) +
      ' ' + pad(k.getUTCHours()) + ':' + pad(k.getUTCMinutes());
  }

  /* ---------------- 호차 탭 ---------------- */
  function renderTabs() {
    el.tabRow.innerHTML = CARS.map(function (car) {
      var sel = (car === state.car && state.mode === 'single') ? 'true' : 'false';
      var flag = car === FAMILY_CAR ? '<span class="tab-flag">가족석</span>' : '';
      return '<button class="tab" type="button" role="tab" data-car="' + car + '" aria-selected="' + sel + '"' +
        ' aria-label="' + car + '호차 좌석도">' + car + '호차' +
        '<small>' + assignedPerCar(car) + '/' + usablePerCar(car) + '</small>' + flag + '</button>';
    }).join('');
  }

  /* ---------------- 좌석 셀 ---------------- */
  function cellInfo(car, num, col) {
    var key = keyOf(car, num, col);
    if (state.blocked.has(key)) return { key: key, type: 'blocked' };
    if (state.seats.has(key)) return { key: key, type: 'taken', seat: state.seats.get(key) };
    if (state.reserved.has(key)) return { key: key, type: 'hold', id: state.reserved.get(key) };
    return { key: key, type: 'open' };
  }

  function seatHTML(car, num, col) {
    var info = cellInfo(car, num, col);
    var label = num + col;
    var cls = 'seat is-' + info.type;
    var title = '';
    var inner = '';

    if (info.type === 'taken') {
      var isVip = Boolean(info.seat.vip);
      var isStaff = Boolean(info.seat.staff);
      if (isVip) cls += ' is-vip';
      if (isStaff) cls += ' is-staff';
      title = car + '호차 ' + label + ' · ' + info.seat.id +
        (isVip ? ' · VIP 골든티켓' : '') +
        (isStaff ? ' · 1기 ' + info.seat.staff.role : '');
      var badgeHtml = '';
      if (isVip && isStaff) {
        badgeHtml = '<span class="seat-vip" aria-hidden="true">👑 VIP·🎖️</span>';
      } else if (isVip) {
        badgeHtml = '<span class="seat-vip" aria-hidden="true">👑 VIP</span>';
      } else if (isStaff) {
        badgeHtml = '<span class="seat-staff" aria-hidden="true">🎖️ 직원</span>';
      }
      inner = badgeHtml +
        '<span class="seat-num">' + label + '</span><span class="seat-id">' + esc(info.seat.id) + '</span>';
    } else if (info.type === 'hold') {
      title = car + '호차 ' + label + ' · 팔로우 확인 대기';
      inner = '<span class="seat-num">' + label + '</span><span class="seat-id">' + esc(info.id) + '</span>';
    } else if (info.type === 'blocked') {
      title = car + '호차 ' + label + ' · 배정 불가';
      inner = '<span class="seat-icon" aria-hidden="true">🔒</span><span class="seat-num">' + label + '</span>';
    } else {
      title = car + '호차 ' + label + ' · 선택 가능';
      inner = '<span class="seat-num">' + label + '</span>';
    }

    return '<button type="button" class="' + cls + '" data-seat="' + info.key + '" data-type="' + info.type + '"' +
      ' title="' + esc(title) + '" aria-label="' + esc(title) + '">' + inner + '</button>';
  }

  /* ---------------- 좌석도 렌더 ---------------- */
  // 한 줄(1열 = A·B·복도·C·D)을 그대로 만든다. facing 은 가족석에서 좌석 등받이 방향.
  function rowHTML(car, r, facing) {
    return '<div class="row' + (facing ? ' is-face-' + facing : '') + '">' +
      '<span class="row-no" aria-hidden="true">' + r + '</span>' +
      seatHTML(car, r, 'A') + seatHTML(car, r, 'B') +
      '<span class="aisle-cell" aria-hidden="true"></span>' +
      seatHTML(car, r, 'C') + seatHTML(car, r, 'D') +
    '</div>';
  }

  function plainRowsHTML(car) {
    var rows = [];
    for (var r = 1; r <= ROWS; r++) rows.push(rowHTML(car, r, ''));
    return rows.join('');
  }

  // 마주 보는 가족석: 홀수 열 + 바로 다음 짝수 열이 테이블을 사이에 두고 마주 본다.
  // (A·B 창가 쪽 / C·D 창가 쪽 각각 4인 1조 · 15열만 단독 줄)
  function familyRowsHTML(car) {
    var out = [];
    for (var r = 1; r <= ROWS; r += 2) {
      if (r + 1 <= ROWS) {
        out.push(
          '<div class="fam-block">' +
            rowHTML(car, r, 'up') +
            '<div class="fam-table" aria-hidden="true">' +
              '<span class="ft-bar is-left"></span><span class="ft-bar is-right"></span>' +
            '</div>' +
            rowHTML(car, r + 1, 'down') +
          '</div>'
        );
      } else {
        out.push('<div class="fam-block is-solo">' + rowHTML(car, r, '') + '</div>');
      }
    }
    return out.join('');
  }

  function renderSeatPanel() {
    var car = state.car;
    var family = car === FAMILY_CAR;

    if (state.mode === 'overview') {
      el.seatPanel.classList.remove('is-family');
      el.seatEyebrow.textContent = '전체 5호차 · 한눈에';
      el.seatTitle.textContent = '300석 전체 현황';
      el.seatSub.textContent = '색으로만 표시했어요 · 좌석을 누르면 탑승권이 열려요';
      renderOverview();
      return;
    }

    el.seatPanel.classList.toggle('is-family', family);
    el.seatEyebrow.innerHTML = family
      ? FAM_ICON + ' 제' + car + '호차 · 마주 보는 가족석'
      : '제' + car + '호차 · 좌석도';
    el.seatTitle.textContent = assignedPerCar(car) + '석 배정 · ' + (usablePerCar(car) - assignedPerCar(car)) + '석 남음';
    el.seatSub.textContent = family
      ? '1·2열처럼 두 줄이 테이블을 사이에 두고 마주 봐요'
      : '창가 A · D / 복도 B · C';

    el.seatBody.innerHTML =
      '<div class="map' + (family ? ' is-family' : '') + '" role="group" aria-label="제' + car + '호차' +
        (family ? ' 마주 보는 가족석' : '') + ' 좌석도">' +
        '<div class="map-head"><span>창가</span><span class="mh-center">복도</span><span>창가</span></div>' +
        '<div class="letters"><span class="lbl"></span><span>A</span><span>B</span>' +
          '<span class="aisle-cell" aria-hidden="true"></span><span>C</span><span>D</span></div>' +
        '<div class="rows">' + (family ? familyRowsHTML(car) : plainRowsHTML(car)) + '</div>' +
        (family
          ? '<p class="fam-note"><span>같은 블록은 테이블을 사이에 두고 마주 보는 4인 가족석이에요</span>' +
            '<span>15A~15D는 단독 줄이에요</span></p>'
          : '') +
      '</div>';
  }

  function ovCellHTML(car, r, col) {
    var info = cellInfo(car, r, col);
    var vipCls = (info.type === 'taken' && info.seat && info.seat.vip) ? ' is-vip' : '';
    return '<button type="button" class="ov-seat is-' + info.type + vipCls + '" data-seat="' + info.key +
      '" data-type="' + info.type + '" aria-label="' + esc(car + '호차 ' + r + col) + '"></button>';
  }
  function ovLineHTML(car, r) {
    return '<div class="ov-line">' + COLS.map(function (c) { return ovCellHTML(car, r, c); }).join('') + '</div>';
  }

  function renderOverview() {
    var cards = CARS.map(function (car) {
      var family = car === FAMILY_CAR;
      var cells = [];
      var grid;
      if (family) {
        // 마주 보는 가족석: 홀수 열 + 짝수 열을 테이블로 묶어 미니 좌석도에도 그대로 보여 준다
        var groups = [];
        for (var g = 1; g <= ROWS; g += 2) {
          if (g + 1 <= ROWS) {
            groups.push('<div class="ov-group">' + ovLineHTML(car, g) +
              '<div class="ov-table"></div>' + ovLineHTML(car, g + 1) + '</div>');
          } else {
            groups.push('<div class="ov-group is-solo">' + ovLineHTML(car, g) + '</div>');
          }
        }
        grid = '<div class="ov-grid is-family">' + groups.join('') + '</div>';
      } else {
        for (var r = 1; r <= ROWS; r++) {
          for (var i = 0; i < COLS.length; i++) cells.push(ovCellHTML(car, r, COLS[i]));
        }
        grid = '<div class="ov-grid">' + cells.join('') + '</div>';
      }
      return '<div class="ov-card' + (family ? ' is-family' : '') + '">' +
        '<button type="button" class="ov-head" data-ov-car="' + car + '" aria-label="' + car + '호차 자세히 보기">' +
          '<span class="ov-name">' + car + '호차</span>' +
          '<span class="ov-sum">' + assignedPerCar(car) + '/' + usablePerCar(car) + '</span>' +
        '</button>' +
        (family ? '<span class="ov-tag">마주 보는 가족석</span>' : '') +
        grid +
        '</div>';
    }).join('');

    el.seatBody.innerHTML =
      '<div class="overview">' + cards + '</div>' +
      '<div class="ov-legend">' +
        '<span><i class="ovk ovk-taken"></i>배정 완료</span><span><i class="ovk ovk-open"></i>선택 가능</span><span><i class="ovk ovk-blocked"></i>배정 불가</span>' +
      '</div>';
  }

  /* ---------------- 명예의 전당 ---------------- */
  function riderCardHTML(key, id, note, cta) {
    var p = key.split('-');
    var seatNo = p[1];
    return '<button type="button" class="rider" data-rider="' + esc(key) + '">' +
      '<span class="rider-seat">' + esc(seatNo) + '</span>' +
      '<span class="rider-main"><span class="rider-id">' + esc(id) + '</span>' +
        '<span class="rider-note">' + esc(note) + '</span></span>' +
      '<span class="rider-cta">' + esc(cta || '티켓') + ' ›</span>' +
      '</button>';
  }

  function renderHall() {
    var survivors = (state.hall && state.hall.survivors) || [];

    if (survivors.length) {
      el.hallSurvivors.innerHTML = survivors.map(function (s, i) {
        return riderCardHTML(s.seat || ('1-' + (s.seat_no || '')), s.id || s.handle,
          s.note || (s.arrived_at ? fmtStamp(s.arrived_at) + ' 부산 도착' : '부산 종착역 완주'),
          '생존 티켓');
      }).join('');
    } else {
      el.hallSurvivors.innerHTML =
        '<div class="hall-empty">' +
          '<div class="hall-empty-icon" aria-hidden="true">🚉</div>' +
          '<p class="hall-empty-title">아직 등재된 완주자가 없어요</p>' +
          '<p class="hall-empty-desc">시즌 1이 부산 종착역에 닿는 순간,<br>그때까지 자리를 지킨 탑승자가 이곳에 등재돼요.</p>' +
        '</div>';
    }
  }

  /* ---------------- 전체 렌더 ---------------- */
  function renderAll() {
    renderSummary();
    renderTabs();
    if (state.view === 'seats') renderSeatPanel();
    else renderHall();
  }

  function renderError(err) {
    el.seatBody.innerHTML =
      '<div class="error-box">' +
        '<p class="error-title">좌석 데이터를 불러오지 못했어요</p>' +
        '<p class="error-desc">' + (location.protocol === 'file:'
          ? '파일을 직접 열면 데이터를 읽을 수 없어요.<br>폴더에서 <b>python3 -m http.server</b> 로 열거나<br>GitHub Pages 주소로 접속해 주세요.'
          : '잠시 뒤 다시 시도해 주세요. 계속 안 되면 잠시 후 새로고침해 주세요.') + '</p>' +
        '<button type="button" class="retry-btn" id="retryBtn">다시 불러오기</button>' +
      '</div>';
    var btn = $('#retryBtn');
    if (btn) btn.addEventListener('click', function () { loadData(); });
    el.lastUpdated.textContent = '불러오기 실패';
    console.warn('[modurail] seats.json load failed:', err);
  }

  /* ---------------- 티켓 모달 ---------------- */
  function openTicket(opts) {
    var key = opts.key;
    var p = key.split('-');
    var car = p[0], seatNo = p[1];
    var seat = state.seats.get(key);

    if (opts.kind === 'survivor') {
      el.ticket.classList.add('is-survivor');
      el.ticketKind.textContent = 'MODURAIL SURVIVOR TICKET';
      el.ticketVipBadge.hidden = true;
      if (el.ticketStaffBadge) el.ticketStaffBadge.hidden = true;
      el.ticketSeat.textContent = seatNo;
      el.ticketId.textContent = opts.id || (seat && seat.id) || '';
      el.ticketDetail.innerHTML =
        row('열차 편성', 'MRT-1 · 제' + car + '호차') +
        row('운행 구간', '서울 → 부산') +
        row('도착 일자', opts.arrivedAt ? fmtStamp(opts.arrivedAt) : '—') +
        row('비고', opts.note || '무사 완주', true);
      el.ticketNote.hidden = !opts.footNote;
      if (opts.footNote) el.ticketNote.textContent = opts.footNote;
    } else {
      el.ticket.classList.remove('is-survivor');
      var isVip = Boolean(seat && seat.vip);
      var isStaff = Boolean(seat && seat.staff);
      el.ticketKind.textContent = isVip ? 'MODURAIL VIP GOLDEN TICKET #' + (seat.vip.no || 1) : (isStaff ? 'MODURAIL STAFF BOARDING TICKET' : 'MODURAIL BOARDING TICKET');
      el.ticketVipBadge.hidden = !isVip;
      if (el.ticketStaffBadge) {
        el.ticketStaffBadge.hidden = !isStaff;
        if (isStaff) el.ticketStaffBadge.textContent = '🎖️ ' + seat.staff.role;
      }
      el.ticketSeat.textContent = seatNo;
      el.ticketId.textContent = (seat && seat.id) || opts.id || '';
      el.ticketDetail.innerHTML =
        row('열차 편성', 'MRT-1 · 제' + car + '호차') +
        row('운행 구간', '서울 → 부산') +
        row('배정 일시', (seat && seat.at) ? fmtStamp(seat.at) : '—') +
        (isStaff ? row('직원 직무', '🎖️ 1기 ' + seat.staff.role, true) : '') +
        row('등급', isVip ? '👑 VIP 골든티켓 (추첨권 2배 · 만석 릴스 특별 소개)' : (isStaff ? '🎖️ 1기 공식 직원 (팔로우 유지)' : '일반 탑승 확정 (팔로우 유지)'), true);

      var notes = [];
      if (seat && seat.requested) {
        notes.push('희망하신 ' + seat.requested + ' 대신 빈자리로 배정됐어요.');
      }
      if (opts.note) notes.push(opts.note);
      if (!seat || !seat.at) notes.push('배정 시각은 좌석표 기록에 없어 표시하지 못했어요.');
      el.ticketNote.hidden = !notes.length;
      el.ticketNote.textContent = notes.join(' ');
    }

    el.modal.hidden = false;
    document.body.style.overflow = 'hidden';
    state.lastFocused = document.activeElement;
    state.openKey = key;
    el.ticket.focus();
    history.replaceState(null, '', '#seat=' + key);
  }

  function row(label, value, status) {
    return '<div class="dt-row"><dt>' + esc(label) + '</dt><dd' + (status ? ' class="is-status"' : '') + '>' + esc(value) + '</dd></div>';
  }

  function closeTicket() {
    el.modal.hidden = true;
    document.body.style.overflow = '';
    if (state.openKey && location.hash === '#seat=' + state.openKey) {
      history.replaceState(null, '', location.pathname + location.search);
    }
    state.openKey = null;
    if (state.lastFocused && state.lastFocused.focus) state.lastFocused.focus();
  }

  function copyTicketLink() {
    var key = state.openKey;
    if (!key) return;
    var url = location.origin + location.pathname + '#seat=' + key;
    var done = function () { toast('탑승권 링크를 복사했어요'); };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(done, function () { legacyCopy(url, done); });
    } else {
      legacyCopy(url, done);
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

  /* ---------------- 좌석 클릭 ---------------- */
  function onSeatClick(btn) {
    var key = btn.getAttribute('data-seat');
    var type = btn.getAttribute('data-type');
    var p = key.split('-');
    var label = p[1];

    if (type === 'taken') {
      openTicket({ key: key, kind: 'boarding' });
    } else if (type === 'hold') {
      toast(p[0] + '호차 ' + label + ' 자리는 팔로우 확인을 기다리는 중이에요');
    } else if (type === 'blocked') {
      toast('4호차 4D 자리는 이유를 모르겠지만 배정할 수 없어요');
    } else {
      toast(p[0] + '호차 ' + label + ' 자리는 비어 있어요 · 인스타 댓글로 신청해 주세요');
    }
  }

  /* ---------------- 검색 ---------------- */
  function searchId(raw) {
    var q = String(raw || '').trim().replace(/^@+/, '').toLowerCase();
    if (!q) { toast('아이디를 입력해 주세요'); return; }
    var found = null;
    state.seats.forEach(function (v, k) {
      if (!found && String(v.id).replace(/^@+/, '').toLowerCase() === q) found = { key: k, id: v.id };
    });
    if (!found) {
      var partial = null;
      state.seats.forEach(function (v, k) {
        if (!partial && String(v.id).toLowerCase().indexOf(q) !== -1) partial = { key: k, id: v.id };
      });
      if (partial) found = partial;
    }
    if (!found) {
      toast('@' + q + ' 님의 좌석은 아직 없어요 · 댓글로 신청해 주세요');
      return;
    }
    var p = found.key.split('-');
    state.car = Number(p[0]);
    state.mode = 'single';
    state.view = 'seats';
    syncView();
    renderTabs();
    renderSeatPanel();

    var cell = el.seatBody.querySelector('[data-seat="' + found.key + '"]');
    if (cell) {
      cell.classList.add('is-hit');
      cell.scrollIntoView({ block: 'center', behavior: 'smooth' });
      setTimeout(function () { cell.classList.remove('is-hit'); }, 5200);
    }
    toast(found.id + ' 님은 ' + p[0] + '호차 ' + p[1] + ' 자리에 앉아 계세요');
    setTimeout(function () { openTicket({ key: found.key, kind: 'boarding' }); }, 520);
  }

  /* ---------------- 뷰 전환 ---------------- */
  function syncView() {
    // 관리자 모드가 열려 있으면 일반 뷰를 건드리지 않는다 (js/admin.js 가 body.is-admin 을 토글)
    if (document.body.classList.contains('is-admin')) {
      el.viewSeats.hidden = true;
      el.viewHall.hidden = true;
      return;
    }
    var seats = state.view === 'seats';
    el.viewSeats.hidden = !seats;
    el.viewHall.hidden = seats;
    el.fameBtn.setAttribute('aria-pressed', seats ? 'false' : 'true');
  }

  function showHall(force) {
    var next = (typeof force === 'boolean') ? (force ? 'hall' : 'seats') : (state.view === 'hall' ? 'seats' : 'hall');
    state.view = next;
    syncView();
    if (next === 'hall') {
      renderHall();
      if (!state.hall) fetchHall();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } else {
      renderSeatPanel();
    }
  }

  /* ---------------- 이벤트 ---------------- */
  function bind() {
    el.fameBtn.addEventListener('click', function () { showHall(); });

    el.tabRow.addEventListener('click', function (e) {
      var btn = e.target.closest('.tab');
      if (!btn) return;
      state.car = Number(btn.getAttribute('data-car'));
      state.mode = 'single';
      el.overviewBtn.setAttribute('aria-pressed', 'false');
      el.ovLabel.textContent = '전체 5호차 한눈에 보기';
      renderTabs();
      renderSeatPanel();
    });

    el.overviewBtn.addEventListener('click', function () {
      state.mode = state.mode === 'overview' ? 'single' : 'overview';
      var on = state.mode === 'overview';
      el.overviewBtn.setAttribute('aria-pressed', on ? 'true' : 'false');
      el.ovLabel.textContent = on ? '호차별로 자세히 보기' : '전체 5호차 한눈에 보기';
      if (!on) {
        // 전체 보기에서 빠져나오면, 마지막으로 누른 호차 탭을 다시 선택 상태로
        $$('.tab', el.tabRow).forEach(function (t) {
          t.setAttribute('aria-selected', Number(t.getAttribute('data-car')) === state.car ? 'true' : 'false');
        });
      } else {
        $$('.tab', el.tabRow).forEach(function (t) { t.setAttribute('aria-selected', 'false'); });
      }
      renderSeatPanel();
    });

    el.seatBody.addEventListener('click', function (e) {
      var ovHead = e.target.closest('[data-ov-car]');
      if (ovHead) {
        state.car = Number(ovHead.getAttribute('data-ov-car'));
        state.mode = 'single';
        el.overviewBtn.setAttribute('aria-pressed', 'false');
        el.ovLabel.textContent = '전체 5호차 한눈에 보기';
        renderTabs();
        renderSeatPanel();
        el.seatPanel.scrollIntoView({ block: 'start', behavior: 'smooth' });
        return;
      }
      var btn = e.target.closest('[data-seat]');
      if (btn) onSeatClick(btn);
    });

    el.searchForm.addEventListener('submit', function (e) {
      e.preventDefault();
      searchId(el.searchInput.value);
      el.searchInput.blur();
    });

    el.hallSurvivors.addEventListener('click', function (e) {
      var btn = e.target.closest('[data-rider]');
      if (!btn) return;
      var key = btn.getAttribute('data-rider');
      var s = null;
      ((state.hall && state.hall.survivors) || []).forEach(function (x) {
        if ((x.seat || ('1-' + x.seat_no)) === key) s = x;
      });
      openTicket({
        key: key,
        kind: 'survivor',
        id: s && (s.id || s.handle),
        arrivedAt: s && s.arrived_at,
        note: (s && s.note) || '무사 완주'
      });
    });

    el.modal.addEventListener('click', function (e) {
      if (e.target.closest('[data-close]')) closeTicket();
    });
    el.ticketCopy.addEventListener('click', copyTicketLink);

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') {
        if (!el.modal.hidden) closeTicket();
        else if (state.view === 'hall') showHall(false);
      }
    });

    window.addEventListener('hashchange', handleHash);
  }

  function handleHash() {
    var m = String(location.hash || '').match(/^#seat=(\d+-\d+[A-Da-d])$/);
    if (m) {
      var key = m[1].toUpperCase();
      if (state.seats.has(key)) {
        var p = key.split('-');
        state.car = Number(p[0]);
        state.mode = 'single';
        state.view = 'seats';
        syncView();
        renderTabs();
        renderSeatPanel();
        openTicket({ key: key, kind: 'boarding' });
      }
    }
  }

  /* ---------------- 시작 ---------------- */
  function init() {
    bind();
    renderTabs();
    syncView();
    loadData().then(function (ok) {
      if (ok) handleHash();
      setInterval(function () { if (!document.hidden) loadData(true); }, REFRESH_MS);
    });
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden) loadData(true);
    });
  }

  // 관리자 모드(js/admin.js)가 공홈 화면을 다시 읽을 수 있게 작은 훅만 노출한다.
  window.MODURAIL = {
    reload: function () { return loadData(true); },
    applyLocal: function (json) { buildState(json); renderAll(); },
    showSeats: function () { state.view = 'seats'; syncView(); renderSeatPanel(); }
  };

  init();
})();
