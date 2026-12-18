import os
"""Two real browser sessions: lobby → aircraft → both jump over the map → freefall → parachute → landing → live.
Checks the plane/jump/landing synchronisation between clients and the server-side gate (live only after everyone lands)."""
import subprocess, time, os, json
from playwright.sync_api import sync_playwright
from _paths import SERVER, FRONTEND, RESULTS
PORT=int(os.environ.get('PORT','8121')); HERE=os.path.dirname(os.path.abspath(__file__)); URL=f'http://127.0.0.1:{PORT}/'
env={**os.environ,'PORT':str(PORT),'MIN_PLAYERS':'2','COUNTDOWN_S':'2','ROUTE_T':'12','RECONNECT_MS':'120000','SERVE_STATIC':FRONTEND,'QUIET':'1'}
srv=subprocess.Popen(['node',SERVER],env=env,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL); time.sleep(0.9)
R=[]; ERR=[]
def ck(n,ok,info=''): R.append(('PASS' if ok else 'FAIL',n,str(info)[:150])); print(R[-1][0],n,'' if ok else info,flush=True)
def wait(pg,js,ms=30000,step=400):
    t0=time.time()
    while time.time()-t0<ms/1000:
        try:
            if pg.evaluate("()=>{try{return !!("+js+")}catch(e){return false}}"): return True
        except Exception as e: return False
        time.sleep(step/1000)
    return False
def page(ctx,tag):
    pg=ctx.new_page(); pg.set_default_timeout(90000)
    pg.add_init_script("Element.prototype.requestPointerLock=function(){};")
    pg.on('pageerror',lambda e: ERR.append(f'{tag} PAGEERROR {str(e)[:160]}'))
    pg.on('crash',lambda *_: ERR.append(f'{tag} CRASH'))
    pg.goto(URL,wait_until='domcontentloaded',timeout=90000); pg.wait_for_function('()=>typeof NET!=="undefined"',timeout=90000); pg.wait_for_timeout(400)
    pg.evaluate("()=>{renderer.render=()=>{}}"); return pg
try:
  with sync_playwright() as p:
    ARGS=["--use-gl=angle","--use-angle=swiftshader","--enable-unsafe-swiftshader","--ignore-gpu-blocklist","--no-sandbox","--disable-dev-shm-usage","--disable-renderer-backgrounding","--disable-background-timer-throttling","--disable-backgrounding-occluded-windows"]
    bA=p.chromium.launch(args=ARGS); bB=p.chromium.launch(args=ARGS)   # one browser process per session = one device each
    ca=bA.new_context(viewport={'width':640,'height':360}); cb=bB.new_context(viewport={'width':640,'height':360})
    A=page(ca,'A'); B=page(cb,'B')
    A.evaluate("()=>{netName('Alice');netConnect();netCreate()}"); wait(A,"NET.room&&NET.room.code"); code=A.evaluate("()=>NET.room.code")
    B.evaluate(f"()=>{{netName('Bruno');netConnect();netJoin('{code}')}}"); wait(B,"NET.room&&NET.room.code==='"+code+"'")
    B.evaluate("()=>netReady(true)"); wait(A,"NET.room.players.some(p=>p.name==='Bruno'&&p.ready)")
    A.evaluate("()=>netMapPick('park')"); wait(A,"NET.room&&NET.room.map==='park'",5000)
    A.evaluate("()=>netStart()")
    ck('both sessions enter the aircraft (drop phase)', wait(A,"DROP.on===true",20000) and wait(B,"DROP.on===true",20000), '')
    ck('aircraft model exists in both sessions', A.evaluate("()=>!!DROP.plane")==True and B.evaluate("()=>!!DROP.plane")==True, '')
    ck('plane flies the route (k increases)', (lambda k1: (time.sleep(1.5), A.evaluate("()=>dropPlaneNow().k")>k1)[1])(A.evaluate("()=>dropPlaneNow().k")), '')
    ck('plane is in the safe jump window (Park, k 0.60-0.72, x 60-132)', wait(A,"dropPlaneNow().k>=0.6&&dropPlaneNow().k<=0.72",30000,50), A.evaluate("()=>dropPlaneNow()"))
    # both jump (edge-triggered Space)
    # hold Space until the game registers the jump (frames are slow in software GL; a short tap can be missed)
    # a background page gets almost no animation frames, so each session is brought to the front before it jumps
    A.bring_to_front(); A.evaluate("()=>{keys.Space=true}"); wait(A,"DROP.jumped===true",8000,50); A.evaluate("()=>{keys.Space=false}")
    B.bring_to_front(); B.evaluate("()=>{keys.Space=true}"); wait(B,"DROP.jumped===true",8000,50); B.evaluate("()=>{keys.Space=false}")
    ck('A jumps (state airborne)', wait(A,"DROP.airborne===true",8000), '')
    ck('B sees A jump (remote anim Fall, descending)', wait(B,f"NET.remotes.get('{A.evaluate('()=>NET.id')}')&&NET.remotes.get('{A.evaluate('()=>NET.id')}').anim==='Fall'",8000), '')
    # wait in GAME time: until gravity has made vy at least 1 m/s more negative than when we started looking
    A.bring_to_front(); v0=A.evaluate("()=>DROP.vy"); y0=A.evaluate("()=>P.pos.y")
    wait(A,f"DROP.vy<{v0:.3f}-1",6000,150)
    y1=A.evaluate("()=>P.pos.y"); v1=A.evaluate("()=>DROP.vy")
    # frame-rate independent: gravity must make vy more negative and altitude must fall (game time may lag real time here)
    ck('freefall: gravity accelerates the fall (vy more negative, altitude falls)', v1<v0-1 and y1<y0, f'vy {v0:.2f}->{v1:.2f} y {y0:.1f}->{y1:.1f}')
    ck('freefall speed is capped (vy >= -55 m/s)', A.evaluate("()=>DROP.vy")>=-55.01, A.evaluate("()=>DROP.vy"))
    # parachute: manual deploy on A, automatic below 120 m on B
    A.bring_to_front(); A.evaluate("()=>{keys.KeyF=true}"); wait(A,"DROP.chute===true",8000,150); A.evaluate("()=>{keys.KeyF=false}")
    ck('A parachute opens (canopy visible)', wait(A,"DROP.chute===true&&DROP.canopy&&DROP.canopy.visible",5000), '')
    idA_=A.evaluate("()=>NET.id")
    ck('B sees A parachuting (remote anim Chute with a visible canopy)', wait(B,f"NET.remotes.get('{idA_}')&&NET.remotes.get('{idA_}').anim==='Chute'&&NET.remotes.get('{idA_}').canopy&&NET.remotes.get('{idA_}').canopy.visible",12000), B.evaluate(f"()=>[NET.remotes.get('{idA_}').anim, !!NET.remotes.get('{idA_}').canopy]"))
    ck('canopy slows descent to ~6.5 m/s', (lambda: (time.sleep(3), A.evaluate("()=>DROP.vy")>-9)[1])(), A.evaluate("()=>DROP.vy"))
    B.bring_to_front()
    ck('B auto-deploys its parachute below 120 m', wait(B,"DROP.chute===true",90000,800), B.evaluate("()=>[P.pos.y,DROP.chute]"))
    idB_=B.evaluate("()=>NET.id")
    ck('A sees B parachuting (remote Chute + canopy visible)', wait(A,f"NET.remotes.get('{idB_}')&&NET.remotes.get('{idB_}').anim==='Chute'&&NET.remotes.get('{idB_}').canopy&&NET.remotes.get('{idB_}').canopy.visible",12000), A.evaluate(f"()=>[NET.remotes.get('{idB_}')&&NET.remotes.get('{idB_}').anim, !!(NET.remotes.get('{idB_}')&&NET.remotes.get('{idB_}').canopy)]"))
    # both land (server holds live until everyone has landed)
    A.bring_to_front()
    ck('A lands on the ground (landed flag)', wait(A,"DROP.landed===true",90000,800), A.evaluate("()=>[P.pos.y,DROP.landed]"))
    ck('landing height is ground level', A.evaluate("()=>P.pos.y<=0.6"), A.evaluate("()=>P.pos.y"))
    b_air=B.evaluate("()=>DROP.airborne===true&&DROP.landed===false")
    a_active=A.evaluate("()=>DROP.active===true")
    if b_air: ck('server gate: A stays in the drop while B is still in the air', a_active, f'b_air={b_air} a_active={a_active}')
    else: print('NOTE gate not observable here: B had already landed when A landed (gate is covered by protocol test "drop phase")', flush=True)
    B.bring_to_front()
    ck('B lands', wait(B,"DROP.landed===true",90000,800), B.evaluate("()=>[P.pos.y,DROP.landed]"))
    landed=lambda pg,rid: f"NET.remotes.get('{rid}')&&NET.remotes.get('{rid}').pos.y<0.8&&NET.remotes.get('{rid}').anim!=='Chute'&&!(NET.remotes.get('{rid}').canopy&&NET.remotes.get('{rid}').canopy.visible)"
    ck('A sees B landed (remote on the ground, canopy hidden)', wait(A,landed(A,idB_),12000), A.evaluate(f"()=>[NET.remotes.get('{idB_}')&&NET.remotes.get('{idB_}').pos.y]"))
    ck('B sees A landed (remote on the ground, canopy hidden)', wait(B,landed(B,idA_),12000), B.evaluate(f"()=>[NET.remotes.get('{idA_}')&&NET.remotes.get('{idA_}').pos.y]"))
    ck('match goes live after everyone landed (both sessions)', wait(A,"DROP.active===false&&NET.inMatch===true",15000) and wait(B,"DROP.active===false&&NET.inMatch===true",15000), '')
    ck('no bots in the online match', A.evaluate("()=>enemies.filter(e=>!e.net).length")==0, '')
    ck('no JavaScript errors', len(ERR)==0, ERR[:3])
    bA.close(); bB.close()
finally:
    srv.kill()
ok=sum(1 for r in R if r[0]=='PASS'); print(f'\n{ok}/{len(R)} checks passed'); print('errors:',ERR[:5])
open(os.path.join(RESULTS,'drop_browser_results.json'),'w',encoding='utf-8').write(json.dumps({'results':R,'errors':ERR},ensure_ascii=False,indent=1))
