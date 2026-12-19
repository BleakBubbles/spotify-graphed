# End-to-end check of the real "Build graph" flow with MusicBrainz/ListenBrainz mocked
# (response shapes follow their docs). Run from the project root:
#   npm install && pip install playwright && playwright install chromium
#   python test/e2e_mocked.py
import asyncio, subprocess, sys, time, json, urllib.parse, pathlib, os
from playwright.async_api import async_playwright
ROOT = pathlib.Path(__file__).resolve().parent.parent
FIXTURE = ROOT / 'test' / 'fixtures' / 'Streaming_History_Audio_2020.json'
VITE = ['node', str(ROOT / 'node_modules' / 'vite' / 'bin' / 'vite.js')]  # needs `npm install` first
subprocess.run(VITE + ['build'], cwd=str(ROOT), check=True, stdout=subprocess.DEVNULL, env={**os.environ, 'VITE_FANART_KEY': 'test-key'})  # overrides any .env.local
srv = subprocess.Popen(VITE + ['preview','--port','8766','--strictPort'], cwd=str(ROOT), stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
time.sleep(2)
MBID={'Radiohead':'a74b1b7f-0000-0000-0000-000000000001','Portishead':'8f6bd1e4-0000-0000-0000-000000000002','Massive Attack':'10adbe5e-0000-0000-0000-000000000003'}
TAGS={'Radiohead':['alternative rock','rock','seen live'],'Portishead':['trip hop','electronic'],'Massive Attack':['trip hop','electronic','british']}
SIM={'8f6bd1e4-0000-0000-0000-000000000002':[('10adbe5e-0000-0000-0000-000000000003','Massive Attack',7781),('a74b1b7f-0000-0000-0000-000000000001','Radiohead',7045)],
     'a74b1b7f-0000-0000-0000-000000000001':[('8f6bd1e4-0000-0000-0000-000000000002','Portishead',3000)],'10adbe5e-0000-0000-0000-000000000003':[('8f6bd1e4-0000-0000-0000-000000000002','Portishead',9000)]}
calls={'mb':0,'lb':0,'pop':0,'wd':0,'fa':0}
async def mb(route):
    calls['mb']+=1
    q=urllib.parse.parse_qs(urllib.parse.urlparse(route.request.url).query)['query'][0]
    names=q.split('"')[1::2]  # one search can name several artists
    arts=[{'id':MBID[n],'name':n,'score':100,'tags':[{'name':t,'count':5-i} for i,t in enumerate(TAGS[n])]} for n in names if n in MBID]
    await route.fulfill(json={'count':len(arts),'artists':arts}, headers={'Access-Control-Allow-Origin':'*'})
async def lb(route):
    calls['lb']+=1
    m=urllib.parse.parse_qs(urllib.parse.urlparse(route.request.url).query)['artist_mbids'][0]
    await route.fulfill(json=[{'artist_mbid':a,'name':n,'score':s,'reference_mbid':m} for a,n,s in SIM.get(m,[])], headers={'Access-Control-Allow-Origin':'*'})
async def pop(route):
    calls['pop']+=1
    ids=json.loads(route.request.post_data)['artist_mbids']
    await route.fulfill(json=[{'artist_mbid':i,'total_listen_count':1,'total_user_count':12345} for i in ids], headers={'Access-Control-Allow-Origin':'*'})
async def wd(route):
    calls['wd']+=1
    rows=[{'mbid':{'value':MBID['Radiohead']},'image':{'value':'http://commons.wikimedia.org/wiki/Special:FilePath/Test.jpg'}}]
    await route.fulfill(json={'results':{'bindings':rows}}, headers={'Access-Control-Allow-Origin':'*'})
async def fa(route):
    calls['fa']+=1
    mbid=urllib.parse.urlparse(route.request.url).path.rsplit('/',1)[-1]
    if mbid==MBID['Portishead']:
        thumbs=[{'id':'1','url':f'https://assets.fanart.tv/fanart/music/{mbid}/artistthumb/a.jpg','likes':'1'},
                {'id':'2','url':f'https://assets.fanart.tv/fanart/music/{mbid}/artistthumb/b.jpg','likes':'5'}]
        await route.fulfill(json={'artistthumb':thumbs}, headers={'Access-Control-Allow-Origin':'*'})
    else:
        await route.fulfill(status=404, json={'status':'error'}, headers={'Access-Control-Allow-Origin':'*'})
async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(); pg = await b.new_page(viewport={'width':1300,'height':760})
        errs=[]; pg.on('pageerror', lambda e: errs.append(str(e))); pg.on('console', lambda m: errs.append(m.text) if m.type=='error' else None)
        await pg.route('https://fonts.googleapis.com/**', lambda r: r.fulfill(body='', content_type='text/css'))
        await pg.route('https://musicbrainz.org/**', mb)
        await pg.route('https://labs.api.listenbrainz.org/**', lb)
        await pg.route('https://api.listenbrainz.org/**', pop)
        await pg.route('https://query.wikidata.org/**', wd)
        await pg.route('https://webservice.fanart.tv/**', fa)
        await pg.route('https://open.spotify.com/oembed**', lambda r: r.fulfill(status=404, json={}, headers={'Access-Control-Allow-Origin':'*'}))  # fixture has no track URIs; never call Spotify
        await pg.route('https://assets.fanart.tv/**', lambda r: r.fulfill(body='<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"/>', content_type='image/svg+xml'))
        await pg.route('https://commons.wikimedia.org/**', lambda r: r.fulfill(body='<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"/>', content_type='image/svg+xml'))
        await pg.goto('http://localhost:8766/'); await pg.wait_for_timeout(400)
        print('build hidden before files:', await pg.is_hidden('#build'))
        await pg.set_input_files('#files', str(FIXTURE)); await pg.wait_for_timeout(300)
        print('file note:', await pg.inner_text('#file-note'), '| build shown:', await pg.is_visible('#build'))
        await pg.click('#build')
        await pg.wait_for_function("document.querySelector('#status').dataset.kind==='ok' || document.querySelector('#status').dataset.kind==='error'", timeout=30000)
        print('status:', await pg.inner_text('#status'), '|', await pg.inner_text('#edge-count'))
        await pg.fill('#threshold','0'); await pg.dispatch_event('#threshold','input'); await pg.wait_for_timeout(200)
        print('at 0:', await pg.inner_text('#edge-count'))
        print('calls (1st build):', dict(calls))
        print('portraits:', await pg.eval_on_selector_all('.node image', 'es=>es.map(e=>e.getAttribute("href"))'))
        hit = await pg.eval_on_selector_all('.edge .hit', 'es=>es.map(e=>{const l=e.getTotalLength();const p=e.getPointAtLength(l/2);const m=e.getScreenCTM();return [p.x*m.a+m.e,p.y*m.d+m.f]})')
        await pg.mouse.click(*hit[-1]); await pg.wait_for_timeout(300)  # links open their card on click
        print('edge card:', (await pg.inner_text('#details')).replace('\n',' | ')[:260])
        await pg.screenshot(path=str(ROOT / 'test' / 'e2e.png'))
        await pg.keyboard.press('Escape'); await pg.click('#new-graph')  # the landing holds the build controls
        await pg.set_input_files('#files', str(FIXTURE)); await pg.wait_for_selector('#build')
        before=dict(calls); await pg.click('#build')
        await pg.wait_for_timeout(4000)
        print('extra calls on rebuild (cached):', {k:calls[k]-before[k] for k in calls})
        print('errors:', errs)
        await b.close()
try:
    asyncio.run(main())
finally:
    srv.terminate()
