"""Reconnect during the aircraft phase (two real browser sessions, same page):
B drops its socket, reconnects by itself, and we count planes and remote players in B.
Expected: exactly one plane and one remote per remote player (no duplicated objects)."""
import os, time, json
from playwright.sync_api import sync_playwright
from _paths import SERVER, FRONTEND, RESULTS
import subprocess
PORT=int(os.environ.get('PORT','8311')); URL=f'http://127.0.0.1:{PORT}/'
env={**os.environ,'PORT':str(PORT),'MIN_PLAYERS':'2','COUNTDOWN_S':'2','ROUTE_T':'40','RECONNECT_MS':'120000','SERVE_STATIC':FRONTEND,'QUIET':'1'}
srv=subprocess.Popen(['node',SERVER],env=env,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL); time.sleep(0.9)
R=[]; ERR=[]
def ck(n,ok,info=''): R.append(('PASS' if ok else 'FAIL',n,str(info)[:170])); print(R[-1][0],n,'' if ok else info,flush=True)
def wait(pg,js,ms=30000,step=150):
    t0=time.time()
    while time.time()-t0<ms/1000:
        try:
            if pg.evaluate("()=>{try{return !!("+js+")}catch(e){return false}}"): return True
        except Exception: return False
        time.sleep(step/1000)
    return False
COUNT="""()=>{let planes=0;scene.traverse(o=>{if(o.userData&&o.userData.lights&&o.userData.lights.length===3&&o.parent===scene)planes++});return planes}"""
try:
  with sync_playwright() as p:
    ARGS=["--use-gl=angle","--use-angle=swiftshader","--enable-unsafe-swiftshader","--ignore-gpu-blocklist","--no-sandbox","--disable-dev-shm-usage"]
    bA=p.chromium.launch(args=ARGS); bB=p.chromium.launch(args=ARGS)   # one browser process per session = one device each
    ca=bA.new_context(viewport={'width':480,'height':270}); cb=bB.new_context(viewport={'width':480,'height':270})
    def page(ctx,tag):
        pg=ctx.new_page(); pg.set_default_timeout(90000)
        pg.add_init_script("Element.prototype.requestPointerLock=function(){};")
        pg.on('pageerror',lambda e: ERR.append(f'{tag} {str(e)[:160]}'))
        pg.goto(URL,wait_until='domcontentloaded',timeout=90000); pg.wait_for_function('()=>typeof NET!=="undefined"',timeout=90000)
        pg.evaluate("()=>{renderer.render=()=>{}}"); return pg
    A=page(ca,'A'); B=page(cb,'B')
    A.evaluate("()=>{netName('Alice');netConnect();netCreate()}"); wait(A,"NET.room&&NET.room.code"); code=A.evaluate("()=>NET.room.code")
    B.evaluate(f"()=>{{netName('Bruno');netConnect();netJoin('{code}')}}"); wait(B,"NET.room&&NET.room.code==='"+code+"'")
    B.evaluate("()=>netReady(true)"); wait(A,"NET.room.players.some(p=>p.name==='Bruno'&&p.ready)")
    A.evaluate("()=>netMapPick('park')"); wait(A,"NET.room.map==='park'",5000)
    A.evaluate("()=>netStart()")
    ck('both in the aircraft', wait(A,"DROP.on===true",25000) and wait(B,"DROP.on===true",25000), '')
    ck('before the drop: one plane in B', B.evaluate(COUNT)==1, B.evaluate(COUNT))
    B.evaluate("()=>{NET.ws&&NET.ws.close()}")                     # network drop inside the aircraft phase
    ck('B reconnects by itself (welcome, same identity)', wait(B,"NET.connected===true&&NET.id",15000), B.evaluate("()=>[NET.connected,NET.id]"))
    time.sleep(2.5)
    planes=B.evaluate(COUNT); remotes=B.evaluate("()=>enemies.filter(e=>e.net).length")
    ck('after reconnect: exactly ONE plane object in B (no duplicate)', planes==1, f'planes={planes}')
    ck('after reconnect: remote players are not duplicated in B', remotes==1, f'remotes={remotes}')
    ck('after reconnect: B is still in the aircraft phase (not restarted)', B.evaluate("()=>DROP.active===true&&NET.inMatch===true"), B.evaluate("()=>[DROP.active,NET.inMatch]"))
    ck('no JavaScript errors', len(ERR)==0, ERR[:3])
    bA.close(); bB.close()
finally: srv.kill()
ok=sum(1 for r in R if r[0]=='PASS'); print(f'\n{ok}/{len(R)} checks passed'); print('errors:',ERR[:5])
open(os.path.join(RESULTS,'reconnect_drop_results.json'),'w',encoding='utf-8').write(json.dumps({'results':R,'errors':ERR},ensure_ascii=False,indent=1))
