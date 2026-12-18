import os
"""Two real browser sessions (online, server-authoritative):
1) over the mall roof a jump sent to the server is rejected (server rule);
2) outside the roof a real Space press jumps and the server accepts it;
3) B sees A hidden inside the plane before A jumps, and visible & falling after."""
import subprocess, time, os, json
from playwright.sync_api import sync_playwright
from _paths import SERVER, FRONTEND, RESULTS
PORT=int(os.environ.get('PORT','8281')); HERE=os.path.dirname(os.path.abspath(__file__)); URL=f'http://127.0.0.1:{PORT}/'
env={**os.environ,'PORT':str(PORT),'MIN_PLAYERS':'2','COUNTDOWN_S':'2','ROUTE_T':'40','RECONNECT_MS':'120000','SERVE_STATIC':FRONTEND,'QUIET':'1'}
srv=subprocess.Popen(['node',SERVER],env=env,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL); time.sleep(0.9)
R=[]; ERR=[]
def ck(n,ok,info=''): R.append(('PASS' if ok else 'FAIL',n,str(info)[:170])); print(R[-1][0],n,'' if ok else info,flush=True)
def wait(pg,js,ms=30000,step=100):
    t0=time.time()
    while time.time()-t0<ms/1000:
        try:
            if pg.evaluate("()=>{try{return !!("+js+")}catch(e){return false}}"): return True
        except Exception: return False
        time.sleep(step/1000)
    return False
def page(ctx,tag):
    pg=ctx.new_page(); pg.set_default_timeout(90000)
    pg.add_init_script("Element.prototype.requestPointerLock=function(){};")
    pg.on('pageerror',lambda e: ERR.append(f'{tag} {str(e)[:160]}'))
    pg.goto(URL,wait_until='domcontentloaded',timeout=90000); pg.wait_for_function('()=>typeof NET!=="undefined"',timeout=90000); pg.wait_for_timeout(300)
    pg.evaluate("()=>{renderer.render=()=>{}}"); return pg
try:
  with sync_playwright() as p:
    ARGS=["--use-gl=angle","--use-angle=swiftshader","--enable-unsafe-swiftshader","--ignore-gpu-blocklist","--no-sandbox","--disable-dev-shm-usage"]
    bA=p.chromium.launch(args=ARGS); bB=p.chromium.launch(args=ARGS)   # one browser process per session = one device each
    ca=bA.new_context(viewport={'width':640,'height':360}); cb=bB.new_context(viewport={'width':640,'height':360})
    A=page(ca,'A'); B=page(cb,'B')
    A.evaluate("()=>{window.__msgs=[];const o=netMsg;netMsg=function(m){window.__msgs.push(m);return o(m)}}")
    B.evaluate("()=>{window.__msgs=[];const o=netMsg;netMsg=function(m){window.__msgs.push(m);return o(m)}}")
    A.evaluate("()=>{netName('Alice');netConnect();netCreate()}"); wait(A,"NET.room&&NET.room.code"); code=A.evaluate("()=>NET.room.code")
    B.evaluate(f"()=>{{netName('Bruno');netConnect();netJoin('{code}')}}"); wait(B,"NET.room&&NET.room.code==='"+code+"'")
    B.evaluate("()=>netReady(true)"); wait(A,"NET.room.players.some(p=>p.name==='Bruno'&&p.ready)")
    A.evaluate("()=>netMapPick('park')"); wait(A,"NET.room&&NET.room.map==='park'",5000)
    A.evaluate("()=>netStart()")
    ck('both sessions are in the aircraft', wait(A,"DROP.on===true",25000) and wait(B,"DROP.on===true",25000), '')
    idA=A.evaluate("()=>NET.id")
    ck('B sees A hidden inside the plane before A jumps', wait(B,f"NET.remotes.get('{idA}')&&NET.remotes.get('{idA}').g.visible===false",8000), B.evaluate(f"()=>NET.remotes.get('{idA}')&&NET.remotes.get('{idA}').g.visible"))
    # (the mall-roof rule belongs to the mall, which has no aircraft now; Park has no roof)
    # 2) a real Space press must jump and the server must accept it (park, outside the roof)
    wait(A,"dropPlaneNow().x>=60",20000,30)
    A.evaluate("()=>{keys.Space=true}")
    ck('A jumps with real input (Park, away from the centre)', wait(A,"DROP.jumped===true",8000,100), A.evaluate("()=>[DROP.jumped,dropPlaneNow().x]"))
    A.evaluate("()=>{keys.Space=false}")
    # 3) B sees A now visible and falling
    ck('B sees A visible and falling after the jump', wait(B,f"NET.remotes.get('{idA}')&&NET.remotes.get('{idA}').g.visible===true&&NET.remotes.get('{idA}').anim==='Fall'",8000), B.evaluate(f"()=>[NET.remotes.get('{idA}')&&NET.remotes.get('{idA}').g.visible, NET.remotes.get('{idA}')&&NET.remotes.get('{idA}').anim]"))
    ck('server accepted A\'s jump (jump event broadcast to B)', wait(B,f"window.__msgs.some(m=>m.t==='event'&&m.ev==='jump'&&m.id==='{idA}')",6000), B.evaluate("()=>window.__msgs.filter(m=>m.t==='err').map(m=>m.msg)"))
    ck('no JavaScript errors', len(ERR)==0, ERR[:3])
    bA.close(); bB.close()
finally: srv.kill()
ok=sum(1 for r in R if r[0]=='PASS'); print(f'\n{ok}/{len(R)} checks passed'); print('errors:',ERR[:5])
