"""Drive the app in Edge.  python tools/browser.py --check   (--setup: changes part-way through a game; --sizes: nothing scrolls on any device; --icons redraws the icons)"""
import functools, http.server, math, pathlib, re, shutil, sys, tempfile, threading
from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
SHOTS = ROOT / "tools" / "shots"


class Quiet(http.server.SimpleHTTPRequestHandler):
    extensions_map = {**http.server.SimpleHTTPRequestHandler.extensions_map,
                      ".webmanifest": "application/manifest+json", ".js": "text/javascript"}

    def log_message(self, *args):
        pass


def icon_svg():
    """A dartboard in its real colours with a dart in it, inside the circle Android may crop to."""
    def point(r, deg):
        a = math.radians(deg - 90)
        return f"{r * math.cos(a):.2f} {r * math.sin(a):.2f}"

    def wedge(r, deg, fill):
        return f"<path fill='{fill}' d='M0 0L{point(r, deg - 9)}A{r} {r} 0 0 1 {point(r, deg + 9)}Z'/>"

    s = "<circle r='78' fill='#0b0d10' stroke='#d9dde3' stroke-width='2'/>"
    for i in range(20):
        band, single = ("#e0362c", "#17181c") if i % 2 == 0 else ("#1f9d55", "#f1e6c8")
        # outermost first: double, single, treble, single
        s += "".join(wedge(r, i * 18, c) for r, c in ((72, band), (61, single), (44, band), (33, single)))
    s += "<circle r='13' fill='#1f9d55'/><circle r='6' fill='#e0362c'/>"
    dart = ("<path d='M0 0L17 -2.4V2.4Z' fill='#e8edf2'/>"                       # point
            "<rect x='16' y='-5.5' width='27' height='11' rx='4' fill='#b9c2cc'/>"  # barrel
            "<path d='M22 -5.5v11M28 -5.5v11M34 -5.5v11' stroke='#6c7681' stroke-width='2'/>"
            "<rect x='42' y='-2.5' width='20' height='5' fill='#39414c'/>"            # shaft
            "<path d='M56 0L70 -19H92L82 0L92 19H70Z' fill='#ffc933' stroke='#10151c' stroke-width='2.5'/>"
            "<path d='M58 0H82' stroke='#10151c' stroke-width='2.5'/>")               # flight
    s += f"<g transform='rotate(-45) scale(.82)'><g transform='translate(3 5)' opacity='.45' style='filter:brightness(0)'>{dart}</g>{dart}</g>"
    return f"<svg xmlns='http://www.w3.org/2000/svg' viewBox='-100 -100 200 200' width='100%' height='100%'>{s}</svg>"


def icons(pw):
    browser = pw.chromium.launch(channel="msedge")
    page = browser.new_page()
    for size in (192, 512):
        page.set_viewport_size({"width": size, "height": size})
        page.set_content(f"<body style='margin:0;background:#10151c;width:{size}px;height:{size}px'>{icon_svg()}</body>")
        page.screenshot(path=str(ROOT / "icons" / f"icon-{size}.png"))
    browser.close()


OVERFLOW = """() => { const d = document.scrollingElement, out = [];
  if (d.scrollHeight > innerHeight || d.scrollWidth > innerWidth) out.push('page');
  for (const e of document.querySelectorAll('main, dialog, #drawer'))
    if (e.getClientRects().length && (e.scrollHeight > e.clientHeight + 1 || e.scrollWidth > e.clientWidth + 1))
      out.push(`${e.id} ${e.scrollWidth}x${e.scrollHeight} in ${e.clientWidth}x${e.clientHeight}`);
  return out.join(', '); }"""


def no_scrolling(pw):
    SHOTS.mkdir(exist_ok=True)
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=str(ROOT)))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    url, failed = f"http://127.0.0.1:{server.server_port}/", []
    browser = pw.chromium.launch(channel="msedge")

    def expect(ok, what):
        print(("PASS " if ok else "FAIL ") + what)
        if not ok:
            failed.append(what)

    notch = {"left": 47, "right": 47, "bottom": 21, "top": 0}
    for name, w, h, *insets in (("Fold7 open", 832, 750), ("Fold7 open, bars showing", 832, 640), ("Fold7 folded", 960, 411),
                       ("Fold7 folded, bars showing", 960, 340), ("Fold5 open", 841, 673),
                       ("Fold5 open, bars showing", 841, 560), ("Fold5 folded", 882, 344),
                       ("iPad 8", 1080, 810), ("iPad 8 in Safari", 1080, 720), ("iPad 8 upright", 810, 1080),
                       ("iPhone 13", 844, 390, notch), ("iPhone 13 in Safari", 844, 340, notch),
                       ("iPhone 13 upright", 390, 844, {"top": 47, "bottom": 34, "left": 0, "right": 0}),
                       ("iPhone 13 upright in Safari", 390, 664)):
        ctx = browser.new_context(viewport={"width": w, "height": h}, has_touch=True, is_mobile=True, service_workers="block")
        page = ctx.new_page()
        page.set_default_timeout(5000)
        if insets:
            ctx.new_cdp_session(page).send("Emulation.setSafeAreaInsetsOverride", {"insets": insets[0]})
        page.goto(url)
        found = []
        look = lambda what: found.extend([f"{what}: {o}"] if (o := page.evaluate(OVERFLOW)) else [])
        shot = lambda what: page.screenshot(path=str(SHOTS / f"wide-{w}x{h}-{what}.png"))
        for n in (2, 3, 4):
            page.click(f"#count button[value='{n}']")
            look(f"start page, {n} players")
        shot("setup")
        page.click("#burger")
        look("menu")
        page.evaluate("$('unlinked').hidden = true; $('linked').hidden = false; $('code').textContent = 'ABC234';"
                      "$('linkstate').textContent = 'Connected'; $('status').textContent = \"Jop's turns will be spoken here.\"")
        look("menu, linked")
        shot("menu")
        page.evaluate("drawer(false)")
        page.click("text=Start game")
        look("game")
        shot("game")
        page.evaluate("game.places = [0, 1, 2, 3]; game.popup = true; showGame()")
        look("winner")
        shot("win")
        expect(not found, f"no scrolling, {name} {w}x{h} {found or ''}")
        ctx.close()
    # Pinch to zoom: must do nothing here, but must work on a plain page (or the test proves nothing)
    def pinch(address):
        ctx = browser.new_context(viewport={"width": 841, "height": 673}, has_touch=True, is_mobile=True, service_workers="block")
        page = ctx.new_page()
        page.goto(address)
        scales = []
        for start in (None, "text=Start game"):
            if start and page.locator(start).count():
                page.click(start)
            cdp = ctx.new_cdp_session(page)
            fingers = lambda d: [{"x": 400 - d, "y": 300, "id": 0}, {"x": 400 + d, "y": 300, "id": 1}]
            cdp.send("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": fingers(40)})
            for d in range(50, 200, 10):
                cdp.send("Input.dispatchTouchEvent", {"type": "touchMove", "touchPoints": fingers(d)})
                page.wait_for_timeout(16)
            cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
            page.wait_for_timeout(300)
            scales.append(round(page.evaluate("visualViewport.scale"), 2))
        ctx.close()
        return scales

    plain = pinch("data:text/html,<meta name=viewport content='width=device-width'><p>plain")
    ours = pinch(url)
    expect(plain[0] > 1 and ours == [1, 1], f"no pinch zoom, start page or game {ours} (plain page {plain[0]})")
    browser.close()
    server.shutdown()
    print(f"{len(failed)} failed")
    return 1 if failed else 0


def mid_game(pw):
    """Changing the start page part-way through a game."""
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=str(ROOT)))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    failed, problems = [], []
    browser = pw.chromium.launch(channel="msedge")
    page = browser.new_context(viewport={"width": 841, "height": 673}, service_workers="block").new_page()
    page.set_default_timeout(5000)
    page.on("console", lambda m: m.type in ("error", "warning") and "blocked by Playwright" not in m.text and problems.append(m.text))
    page.on("pageerror", lambda e: problems.append(str(e)))
    page.goto(f"http://127.0.0.1:{server.server_port}/")

    def expect(ok, what):
        print(("PASS " if ok else "FAIL ") + what)
        if not ok:
            failed.append(what)

    count = lambda n: page.click(f"#count button[value='{n}']")
    back = lambda: page.is_visible("#resume")
    chips = lambda: page.locator(".chip span").all_inner_texts()
    number = lambda: page.inner_text("#number")
    finish = lambda row, n: page.locator("#rows select").nth(row).select_option(str(n))
    hits = lambda n: [page.click("#hit") for _ in range(n)]
    setup = lambda: page.click("#menu")

    def start(order="0.999999"):  # 0.999999 keeps the order as typed, 0 reverses two players
        page.evaluate(f"Math.random = () => {order}")
        page.click("text=Start game")

    # As found: 2 players, undo to the start, 3 players, play, back to 2
    start()
    hits(2)
    page.click("#undo")
    page.click("#undo")
    setup()
    expect(back(), "nothing changed: Back to game offered")
    count(3)
    expect(not back(), "2 to 3 players: no Back to game")
    page.locator("#rows input:not([type=checkbox])").nth(2).fill("Friend")
    start()
    expect("Friend" in chips(), "friend is in the new game")
    hits(3)
    setup()
    count(2)
    expect(not back(), "3 to 2 players: no Back to game")
    page.reload()
    expect(page.is_visible("#setup") and not back(), "nor by closing and reopening")
    count(3)
    expect(back(), "count put back: the game is still there")
    page.click("#resume")
    expect(number() == "4", "  with its scores")
    setup()
    count(2)

    # Finishes and names change in the current game, in the right rows although the order is shuffled
    start("0")
    expect(chips() == ["Jop", "Nigel"], "Jop throws first")
    hits(7)
    setup()
    finish(1, 15)
    page.locator("#rows input:not([type=checkbox])").nth(0).fill("Nige")
    page.click("#resume")
    expect(chips() == ["Jop", "Nige"] and number() == "8" and "finishes on 15" in page.inner_text("#info"),
           "new finish and name used; score and order kept")
    setup()
    finish(1, 5)
    page.click("#resume")
    expect(number() == "BULL", "finish lowered below their number: on the bull")
    setup()
    finish(1, 12)
    page.click("#resume")
    expect(number() == "8", "raised again: back on their number")
    setup()
    finish(1, 5)
    page.locator("#rows [type=checkbox]").nth(1).uncheck()
    page.click("#resume")
    expect(number() == "5", "the same without Bull: on the last number")
    hits(1)
    expect(page.inner_text("#winner") == "Jop wins!", "  and the next hit wins")
    page.click("#unwin")
    page.click("#undo")
    expect(number() == "5", "undo never goes past the last number")
    expect(not problems, f"no console errors or warnings {problems or ''}")
    browser.close()
    server.shutdown()
    print(f"{len(failed)} failed")
    return 1 if failed else 0


def check(pw):
    SHOTS.mkdir(exist_ok=True)
    build = int(re.search(r"const VERSION = (\d+);", (ROOT / "sw.js").read_text(encoding="utf-8")).group(1))
    site = pathlib.Path(tempfile.mkdtemp()) / "site"
    shutil.copytree(ROOT, site, ignore=shutil.ignore_patterns("tools", ".vscode", ".git"))
    handler = functools.partial(Quiet, directory=str(site))
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    url = f"http://127.0.0.1:{server.server_port}/"
    problems, failed = [], []

    def expect(ok, what):
        print(("PASS " if ok else "FAIL ") + what)
        if not ok:
            failed.append(what)

    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as profile:
        ctx = pw.chromium.launch_persistent_context(profile, channel="msedge", viewport={"width": 841, "height": 673},
                                                    has_touch=True)
        page = ctx.pages[0]
        page.on("console", lambda m: m.type in ("error", "warning") and problems.append(m.text))
        page.on("pageerror", lambda e: problems.append(str(e)))
        cdp = ctx.new_cdp_session(page)
        cdp.on("Log.entryAdded", lambda e: e["entry"]["level"] in ("error", "warning") and problems.append(e["entry"]["text"]))
        cdp.on("Audits.issueAdded", lambda e: problems.append(e["issue"]["code"]))
        cdp.send("Log.enable")
        cdp.send("Audits.enable")
        # Keep the throwing order as typed, and note what would be spoken.
        page.add_init_script("window.realRandom = Math.random; Math.random = () => 0.999999; window.said = [];"
                             "speechSynthesis.speak = u => said.push(u.text); window.confirm = () => true;")
        page.goto(url)
        page.evaluate("navigator.serviceWorker.ready.then(() => 1)")

        names = lambda: [i.input_value() for i in page.locator("#rows input:not([type=checkbox])").all()]
        ends = lambda: [s.input_value() for s in page.locator("#rows select").all()]
        expect(names() == ["Nigel", "Jop"] and ends() == ["20", "10"], "defaults: 2 players, Nigel 20, Jop 10")
        expect(all(b.is_checked() for b in page.locator("#rows [type=checkbox]").all()), "Bull ticked by default")
        page.click("#count button[value='3']")
        expect(names()[2] == "Guest" and ends()[2] == "20", "3rd player: Guest 20")
        page.screenshot(path=str(SHOTS / "setup.png"))
        page.click("#count button[value='2']")
        page.click("text=Start game")

        number = lambda: page.inner_text("#number")
        page.click("#hit")
        page.click("#hit")
        expect(number() == "3", "HIT adds one")
        page.click("#undo")
        expect(number() == "2", "Undo takes it back")
        for w, h, name in ((841, 673, "fold5-open"), (841, 600, "fold5-open-browser"), (673, 841, "fold5-upright"),
                           (750, 832, "fold7-inner"), (960, 411, "phone-wide"), (344, 882, "fold5-cover")):
            page.set_viewport_size({"width": w, "height": h})
            page.screenshot(path=str(SHOTS / f"game-{name}.png"))
            fits = page.evaluate("document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll('#game button')]"
                                 ".every(b => { const r = b.getBoundingClientRect(); return r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1; })")
            expect(fits, f"buttons on screen at {w}x{h}")
        page.set_viewport_size({"width": 841, "height": 673})

        page.click("#next")
        expect(page.inner_text("#name") == "Jop" and number() == "1", "Next player goes to Jop")
        for _ in range(10):
            page.click("#hit")
        expect(number() == "BULL", "Jop is on the bull after 10")
        page.screenshot(path=str(SHOTS / "game-bull.png"))
        page.reload()
        expect(number() == "BULL", "game survives a reload")
        page.evaluate("Math.random = realRandom")
        page.click("#hit")
        expect(page.is_visible("#win") and "Jop wins" in page.inner_text("#winner"), "bull hit wins; 2 players, game over")
        expect(page.locator("#places li").all_inner_texts() == ["Jop", "Nigel"], "placings listed")
        expect(page.evaluate("said.at(-1)") == "Jop wins!", "winner spoken")
        page.wait_for_timeout(1500)
        painted = ("(() => { const c = document.querySelector('#party'), blank = document.createElement('canvas');"
                   " blank.width = c.width; blank.height = c.height; return c.toDataURL() !== blank.toDataURL(); })()")
        expect(page.evaluate(painted), "party scene plays when someone finishes")
        page.screenshot(path=str(SHOTS / "win.png"))
        page.evaluate("Math.random = () => 0.999999")
        page.click("#unwin")
        expect(not page.is_visible("#win") and number() == "BULL", "winning hit can be undone")
        results = lambda: page.evaluate("JSON.parse(localStorage.getItem('darts-clock-v1')).results")
        expect(results() == [], "undone win is not in the history")
        expect(not page.evaluate(painted), "party stops on undo")

        # three players: play on for second place
        page.click("#menu")
        page.click("#count button[value='3']")
        page.locator("#rows select").nth(0).select_option("1")
        page.click("text=Start game")
        page.click("#hit")
        expect(page.evaluate("said.at(-1)") == "Now on the bull", "new number spoken")
        page.click("#hit")
        expect(page.is_visible("#on") and not page.is_visible("#again"), "winner of 3: play on offered")
        page.screenshot(path=str(SHOTS / "play-on.png"))
        page.click("#on")
        expect(page.inner_text("#name") == "Jop" and page.evaluate("said.at(-1)") == "Jop, you're on 1", "play on, turn spoken")
        page.click("#next")
        page.click("#next")
        expect(page.inner_text("#name") == "Jop", "finished player is skipped")
        for _ in range(11):
            page.click("#hit")
        expect(page.locator("#places li").all_inner_texts() == ["Nigel", "Jop", "Guest"], "second place ends the game")
        page.click("#change")
        page.click("#past")
        expect("1 won of 1" in page.inner_text("#tally") and "2nd Jop" in page.inner_text("#games"), "history and tally")
        page.screenshot(path=str(SHOTS / "history.png"))
        page.click("#games button")
        expect(results() == [], "a game can be deleted")
        page.click("#back")
        page.click("#count button[value='2']")
        page.locator("#rows select").nth(0).select_option("2")
        page.locator("#rows [type=checkbox]").nth(0).uncheck()
        page.click("text=Start game")
        page.click("#hit")
        page.click("#hit")
        expect("Nigel wins" in page.inner_text("#winner"), "without Bull, the last number wins")
        page.click("#change")
        page.locator("#rows select").nth(0).select_option("20")
        page.locator("#rows [type=checkbox]").nth(0).check()
        page.locator("#rows select").nth(0).select_option("20")
        page.evaluate("Math.random = () => 0")
        page.click("text=Start game")
        expect(page.inner_text("#name") == "Jop", "throwing order is shuffled")
        page.click("#voice")
        page.evaluate("said.length = 0")
        page.click("#hit")
        expect(page.evaluate("said.length") == 0, "voice can be turned off")
        for _ in range(10):
            if number() != "BULL":
                page.click("#hit")

        cached = page.evaluate("caches.open('darts-%d').then(c => c.keys()).then(k => k.map(r => new URL(r.url).pathname))" % build)
        wanted = ["/", "/index.html", "/style.css", "/app.js", "/sync.js", "/manifest.webmanifest", "/icons/icon-192.png", "/icons/icon-512.png", "/icons/nova.png"]
        expect(all(f in cached for f in wanted), "all app files cached")
        page.reload()
        if page.is_visible("#menu"):
            page.click("#menu")
        page.click("#burger")
        page.wait_for_function("document.querySelector('#build').textContent === '%d'" % build)
        page.screenshot(path=str(SHOTS / "burger.png"))
        page.click("#update")
        page.wait_for_selector("text=You have the latest build.")
        expect(True, f"menu shows build {build}, update says it is the latest")
        for name, old, new in (("sw.js", f"const VERSION = {build};", f"const VERSION = {build + 1};"),
                               ("index.html", "<h1>Around the Clock</h1>", "<h1>Around the Clock!</h1>")):
            f = site / name
            f.write_text(f.read_text(encoding="utf-8").replace(old, new), encoding="utf-8")
        with page.expect_navigation():
            page.click("#update")
        if page.is_visible("#menu"):
            page.click("#menu")
        page.click("#burger")
        page.wait_for_function("document.querySelector('#build').textContent === '%d'" % (build + 1))
        expect(page.inner_text("h1") == "Around the Clock!", f"Update button brings in build {build + 1}")
        if page.is_visible("#resume"):
            page.click("#resume")
        errors = cdp.send("Page.getInstallabilityErrors")["installabilityErrors"]
        expect(not errors, f"installable {errors or ''}")
        expect(not problems, f"no console errors, warnings or issues {problems or ''}")
        ctx.set_offline(True)
        server.shutdown()
        server.server_close()
        page.reload()
        expect(number() == "BULL", "works offline")
        ctx.close()
    print(f"{len(failed)} failed")
    return 1 if failed else 0


with sync_playwright() as p:
    if "--icons" in sys.argv:
        icons(p)
    if "--sizes" in sys.argv:
        sys.exit(no_scrolling(p))
    if "--setup" in sys.argv:
        sys.exit(mid_game(p))
    if "--check" in sys.argv:
        sys.exit(check(p))
