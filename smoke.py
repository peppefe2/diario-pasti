"""Headless smoke test of the PWA with mocked Gemini and Open Food Facts."""
import json, sys, threading, http.server, functools, socketserver
from playwright.sync_api import sync_playwright

APP = sys.argv[1]
OUT = sys.argv[2]

class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a): pass

httpd = socketserver.TCPServer(('127.0.0.1', 0), functools.partial(Quiet, directory=APP))
port = httpd.server_address[1]
threading.Thread(target=httpd.serve_forever, daemon=True).start()

PARSE = {"meal": "pranzo", "day_offset": 0, "items": [
    {"text": "80 g di spaghetti", "kind": "generic", "product": "spaghetti", "generic_en": "Dried pasta, raw", "fallback_en": "Dried pasta, raw", "quantity": 80, "unit": "g", "grams": 80, "state": "crudo"},
    {"text": "uno yogurt Fage 0%", "kind": "brand", "brand": "Fage", "product": "yogurt greco 0%", "generic_en": "Greek yogurt, fat free", "fallback_en": "Yogurt, Greek-style, plain", "quantity": 1, "unit": "confezione", "grams": 150, "state": "non_detto"},
    {"text": "una carbonara al ristorante", "kind": "dish", "product": "Carbonara", "generic_en": "Carbonara pasta", "fallback_en": "Carbonara pasta", "quantity": 1, "unit": "porzione", "grams": 230, "state": "non_detto",
     "components": [{"generic_en": "Dried pasta, raw", "fallback_en": "Dried pasta, raw", "name_it": "spaghetti", "grams": 120},
                    {"generic_en": "Egg yolk, raw", "fallback_en": "Egg yolk, raw", "name_it": "tuorlo", "grams": 40},
                    {"generic_en": "Pecorino cheese", "fallback_en": "Parmesan cheese", "name_it": "pecorino", "grams": 25},
                    {"generic_en": "Pork, jowl, raw", "fallback_en": "Pork, jowl, raw", "name_it": "guanciale", "grams": 40}]}]}

def gemini(route):
    url = route.request.url
    if url.split('?')[0].endswith('/models'):
        return route.fulfill(json={"models": [
            {"name": "models/gemini-9.9-flash", "supportedGenerationMethods": ["generateContent"]},
            {"name": "models/gemini-9.9-flash-lite", "supportedGenerationMethods": ["generateContent"]},
            {"name": "models/text-embedding-9", "supportedGenerationMethods": ["embedContent"]}]},
            headers={"Access-Control-Allow-Origin": "*"})
    if route.request.method == 'OPTIONS':
        return route.fulfill(status=204, headers={"Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Methods": "*"})
    body = json.loads(route.request.post_data)
    sys_text = body['systemInstruction']['parts'][0]['text']
    if sys_text.startswith('Sei il parser'):
        out = PARSE
    else:
        import re
        keys = re.findall(r'key=(\S+)', body['contents'][0]['parts'][0]['text'])
        out = {"choices": [{"key": k, "choice": 0} for k in keys]}
    route.fulfill(json={"candidates": [{"content": {"parts": [{"text": json.dumps(out)}]}}]}, headers={"Access-Control-Allow-Origin": "*"})

def off(route):
    url = route.request.url
    if '/api/v2/product/' in url:
        return route.fulfill(json={"status": 1, "product": {"code": "8076809513753", "product_name": "Pesto alla genovese", "brands": "Barilla", "quantity": "190 g", "product_quantity": 190, "serving_quantity": 47.5,
             "nutriments": {"energy-kcal_100g": 521, "proteins_100g": 5.1, "carbohydrates_100g": 6.0, "fat_100g": 52, "salt_100g": 2.9}}},
            headers={"Access-Control-Allow-Origin": "*"})
    if 'api/v2/search' in url:
        return route.fulfill(json={"count": 1, "products": [
            {"code": "5201054017616", "product_name": "Yogurt greco Total 0%", "brands": "Fage", "quantity": "170 g", "product_quantity": 170,
             "nutriments": {"energy-kcal_100g": 54, "proteins_100g": 10.3, "carbohydrates_100g": 3, "fat_100g": 0, "salt_100g": 0.1}, "unique_scans_n": 40}]},
            headers={"Access-Control-Allow-Origin": "*"})
    route.fulfill(json={"hits": []}, headers={"Access-Control-Allow-Origin": "*"})

errors = []
with sync_playwright() as p:
    b = p.chromium.launch()
    ctx = b.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, is_mobile=True, has_touch=True)
    page = ctx.new_page()
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.on('console', lambda m: errors.append(m.text) if m.type in ('error', 'warning') and ('Content Security' in m.text or m.type == 'error') else None)
    page.route('https://generativelanguage.googleapis.com/**', gemini)
    page.route('https://world.openfoodfacts.org/**', off)
    page.route('https://search.openfoodfacts.org/**', off)
    page.goto(f'http://127.0.0.1:{port}/#diario')
    page.wait_for_selector('.totals')
    page.screenshot(path=f'{OUT}/1-diary-empty.png')

    page.goto(f'http://127.0.0.1:{port}/#impostazioni')
    page.fill('input[type=password]', 'AIzaTEST')
    page.click('text=Salva e verifica')
    page.wait_for_selector('text=Chiave valida')
    print('settings:', page.inner_text('.status.ok'))

    page.goto(f'http://127.0.0.1:{port}/#aggiungi')
    page.fill('textarea', 'a pranzo 80 g di spaghetti, uno yogurt Fage 0% e una carbonara al ristorante')
    page.click('button:has-text("Interpreta")')
    page.wait_for_selector('.item', timeout=15000)
    page.wait_for_timeout(300)
    page.screenshot(path=f'{OUT}/2-confirm.png', full_page=True)
    print('items:', page.locator('.item h3').all_inner_texts())
    print('bar:', page.inner_text('.confirm-bar'))
    page.click('text=Cambia voce')
    page.wait_for_selector('.sheet.open')
    page.screenshot(path=f'{OUT}/3-candidates.png')
    page.click('.sheet .icon-btn')
    page.click('button:has-text("Salva nel diario")')
    page.wait_for_selector('.entry')
    page.wait_for_timeout(300)
    page.screenshot(path=f'{OUT}/4-diary.png', full_page=True)
    print('diary kcal:', page.inner_text('.kcal-big'))
    page.goto(f'http://127.0.0.1:{port}/#catalogo')
    page.wait_for_selector('.cat-list')
    print('catalog:', page.locator('.cat-list .entry-name').all_inner_texts())
    page.goto(f'http://127.0.0.1:{port}/#aggiungi')
    page.click('.tool:has-text("Barcode")')
    page.fill('input[aria-label="Codice a barre"]', '8076809513753')
    page.click('.sheet button:has-text("Cerca")')
    page.wait_for_selector('.item h3:has-text("Pesto")')
    print('barcode item:', page.locator('.item').first.inner_text().replace(chr(10), ' | ')[:160])
    page.click('.tool:has-text("Cerca")')
    page.fill('input[aria-label="Cerca alimento"]', 'mela')
    page.wait_for_selector('.sheet .cand')
    print('search mela:', page.locator('.sheet .cand-name').all_inner_texts()[:4])
    page.locator('.sheet .cand').first.click()
    page.wait_for_timeout(300)
    print('pending items:', page.locator('.item h3').all_inner_texts())
    page.click('button:has-text("Svuota")')
    page.goto(f'http://127.0.0.1:{port}/#andamento')
    page.wait_for_selector('text=Obiettivi giornalieri')
    goal_inputs = page.locator('.card:has-text("Obiettivi") input')
    for i, v in enumerate(['2000', '130', '220', '65']):
        goal_inputs.nth(i).fill(v)
    page.click('text=Salva obiettivi')
    page.wait_for_timeout(300)
    import datetime
    for back, kg in [(20, 74.2), (9, 73.6), (2, 73.1), (0, 72.8)]:
        d = (datetime.date.today() - datetime.timedelta(days=back)).isoformat()
        page.fill('input[aria-label="Peso in kg"]', str(kg))
        page.fill('input[aria-label="Data della pesata"]', d)
        page.click('text=Salva peso')
        page.wait_for_timeout(250)
    page.screenshot(path=f'{OUT}/6-progress.png', full_page=True)
    print('weight stats:', page.locator('.card:has-text("Peso") .stats').inner_text().replace(chr(10), ' | '))
    page.goto(f'http://127.0.0.1:{port}/#diario')
    page.wait_for_selector('.kcal-left')
    print('goal line:', page.inner_text('.kcal-left'))
    page.emulate_media(color_scheme='dark')
    page.goto(f'http://127.0.0.1:{port}/#diario')
    page.wait_for_selector('.entry')
    page.screenshot(path=f'{OUT}/5-diary-dark.png')
    b.close()
print('errors:', errors)
