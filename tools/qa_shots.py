"""모두레일 사이트 390x844 검수 + 스크린샷

  python3 tools/qa_shots.py local   # downloads/modurail-site 를 그대로 서빙해서 검수
  python3 tools/qa_shots.py live    # 라이브(Pages) 사이트 검수 + shots_v2 캡처
"""
import sys, os, json, mimetypes
from playwright.sync_api import sync_playwright

MODE = sys.argv[1] if len(sys.argv) > 1 else 'local'
SITE = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
SHOTS = os.path.abspath(os.path.join(SITE, '..', 'modurail-site-guide', 'shots_v2'))
LOCAL = 'http://modurail.local/'
LIVE = 'https://555555788888.github.io/modurail/'
BASE = LOCAL if MODE == 'local' else LIVE
VP = {'width': 390, 'height': 844}
os.makedirs(SHOTS, exist_ok=True)

def log(*a): print(*a, flush=True)

def overflow(page, label):
    return page.evaluate("""(label) => {
      const de = document.documentElement;
      const bad = [];
      document.querySelectorAll('body *').forEach(el => {
        const r = el.getBoundingClientRect();
        if (r.width > 0 && (r.right > 391.5 || r.left < -1.5)) {
          bad.push([el.tagName + '.' + (el.className||'').toString().slice(0,40), Math.round(r.left), Math.round(r.right)]);
        }
      });
      return {label, scrollW: de.scrollWidth, clientW: de.clientWidth, docScroll: de.scrollWidth - de.clientWidth, offenders: bad.slice(0,8)};
    }""", label)

def main():
    out = {'mode': MODE, 'base': BASE, 'shots': []}
    with sync_playwright() as p:
        browser = p.chromium.launch(args=['--force-color-profile=srgb', '--font-render-hinting=none'])
        ctx = browser.new_context(viewport=VP, device_scale_factor=2, locale='ko-KR', timezone_id='Asia/Seoul',
                                  is_mobile=True, has_touch=True)
        if MODE == 'local':
            def route(r):
                url = r.request.url
                if url.startswith(LOCAL):
                    rel = url[len(LOCAL):].split('?')[0]
                    if rel in ('', '/'): rel = 'index.html'
                    path = os.path.join(SITE, rel)
                    if not os.path.isfile(path):
                        return r.fulfill(status=404, body='not found')
                    ctype = mimetypes.guess_type(path)[0] or 'application/octet-stream'
                    with open(path, 'rb') as f:
                        return r.fulfill(status=200, body=f.read(), headers={'content-type': ctype, 'cache-control': 'no-store'})
                return r.continue_()
            ctx.route('**/*', route)
        page = ctx.new_page()
        errors = []
        page.on('console', lambda m: errors.append(('console.' + m.type, m.text)) if m.type in ('error', 'warning') else None)
        page.on('pageerror', lambda e: errors.append(('pageerror', str(e))))
        page.goto(BASE, wait_until='networkidle')
        page.wait_for_function("() => document.querySelector('.stat-num') && document.querySelector('.stat-num').textContent !== '—'", timeout=20000)
        page.evaluate("() => document.fonts.ready")
        page.wait_for_timeout(700)

        out['title'] = page.title()
        out['summary'] = page.evaluate("""() => ({
          assigned: document.querySelector('#statAssigned').textContent,
          total: document.querySelector('#statTotal').textContent,
          remain: document.querySelector('#statRemain').textContent,
          notice: document.querySelector('.hero-notice').textContent.trim(),
          updated: document.querySelector('#lastUpdated').textContent,
          hallEarlyExists: !!document.querySelector('#hallEarly'),
          legendNote: document.querySelector('.legend-note').textContent.trim()
        })""")
        out['overflow_main'] = overflow(page, 'main')
        page.screenshot(path=os.path.join(SHOTS, '01_main.png'))
        out['shots'].append('01_main.png')

        # 색 검증: 배정 좌석 / 빈자리 / 잠금
        out['colors'] = page.evaluate("""() => {
          const pick = sel => { const e = document.querySelector(sel); if (!e) return null;
            const cs = getComputedStyle(e); return {border: cs.borderColor, bg: cs.backgroundImage, color: cs.color}; };
          return {taken: pick('.seat.is-taken'), open: pick('.seat.is-open'), tab: pick('.tab[aria-selected="true"]')};
        }""")

        # 02 전체 현황
        page.click('#overviewBtn')
        page.wait_for_timeout(500)
        page.evaluate("() => { document.querySelector('#seatPanel').scrollIntoView({block:'start'}); window.scrollBy(0, 12); }")
        page.wait_for_timeout(400)
        out['overview_fit'] = page.evaluate("""() => {
          const p = document.querySelector('#seatPanel').getBoundingClientRect();
          const lg = document.querySelector('.ov-legend').getBoundingClientRect();
          return {panelTop: Math.round(p.top), panelBottom: Math.round(p.bottom), legendBottom: Math.round(lg.bottom), vh: innerHeight};
        }""")
        out['overflow_overview'] = overflow(page, 'overview')
        out['overview'] = page.evaluate("""() => ({
          title: document.querySelector('#seatTitle').textContent,
          legend: document.querySelector('.ov-legend').textContent.trim(),
          cards: [...document.querySelectorAll('.ov-card')].map(c => c.querySelector('.ov-name').textContent + ' ' + c.querySelector('.ov-sum').textContent),
          takenCells: document.querySelectorAll('.ov-seat.is-taken').length,
          openCells: document.querySelectorAll('.ov-seat.is-open').length,
          blockedCells: document.querySelectorAll('.ov-seat.is-blocked').length,
          blockedLabel: (document.querySelector('.ov-seat.is-blocked')||{}).ariaLabel
        })""")
        page.screenshot(path=os.path.join(SHOTS, '02_overview.png'))
        out['shots'].append('02_overview.png')

        # 03 1호차
        page.click('.tab[data-car="1"]')
        page.wait_for_timeout(350)
        page.evaluate("() => { document.querySelector('#seatPanel').scrollIntoView({block:'start'}); window.scrollBy(0, 12); }")
        page.wait_for_timeout(350)
        out['overflow_car1'] = overflow(page, 'car1')
        out['car1'] = page.evaluate("""() => ({
          title: document.querySelector('#seatTitle').textContent,
          eyebrow: document.querySelector('#seatEyebrow').textContent.trim(),
          rows: document.querySelectorAll('.row').length,
          taken: document.querySelectorAll('.seat.is-taken').length,
          open: document.querySelectorAll('.seat.is-open').length
        })""")
        page.screenshot(path=os.path.join(SHOTS, '03_car1.png'))
        out['shots'].append('03_car1.png')

        # 04 티켓 — 5호차 5B (@rrryunnn)
        page.click('.tab[data-car="5"]')
        page.wait_for_timeout(400)
        seat = page.evaluate("""() => {
          for (const k of ['5-5B', '5-5A']) { const el = document.querySelector(`.seat[data-seat="${k}"][data-type="taken"]`); if (el) return k; }
          const any = document.querySelector('.seat.is-taken'); return any ? any.getAttribute('data-seat') : null;
        }""")
        page.evaluate("() => { document.querySelector('#seatPanel').scrollIntoView({block:'start'}); window.scrollBy(0, 12); }")
        page.wait_for_timeout(250)
        page.evaluate("(k) => document.querySelector('.seat[data-seat=\"' + k + '\"]').click()", seat or '5-5B')
        page.wait_for_timeout(700)
        out['ticket'] = page.evaluate("""() => {
          const t = document.querySelector('.ticket'); const cs = getComputedStyle(t);
          return {seatKey: %r,
            kind: document.querySelector('#ticketKind').textContent,
            seat: document.querySelector('#ticketSeat').textContent,
            id: document.querySelector('#ticketId').textContent,
            rows: [...document.querySelectorAll('.ticket-detail .dt-row')].map(r => r.textContent),
            note: document.querySelector('#ticketNote').hidden ? null : document.querySelector('#ticketNote').textContent,
            survivorClass: t.classList.contains('is-survivor'),
            border: cs.borderColor, seatColor: getComputedStyle(document.querySelector('.ticket-seat')).color,
            kindColor: getComputedStyle(document.querySelector('.ticket-kind')).color};
        }""" % (seat or '5-5B'))
        out['overflow_ticket'] = overflow(page, 'ticket')
        page.screenshot(path=os.path.join(SHOTS, '04_ticket.png'))
        out['shots'].append('04_ticket.png')
        page.click('.ticket-close')
        page.wait_for_timeout(300)

        # 05 명예의 전당
        page.click('#fameBtn')
        page.wait_for_timeout(700)
        out['overflow_hall'] = overflow(page, 'hall')
        out['hall'] = page.evaluate("""() => ({
          earlyTitle: !!document.querySelector('#earlyTitle'),
          earlyList: !!document.querySelector('#hallEarly'),
          text: document.querySelector('#viewHall').innerText.replace(/\\n+/g, ' | ').slice(0, 400),
          survivors: document.querySelectorAll('#hallSurvivors .rider').length
        })""")
        page.screenshot(path=os.path.join(SHOTS, '05_hall.png'))
        out['shots'].append('05_hall.png')

        out['errors'] = errors[:12]
        browser.close()
    print(json.dumps(out, ensure_ascii=False, indent=1))

main()
