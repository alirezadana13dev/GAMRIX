"""Two real browser sessions (separate contexts = separate identities) join one room via code,
ready up, start, sync positions, claim the same loot, shoot each other (server-validated), reconnect
mid-match, finish the match and return to the lobby. Runs against a real server process."""
import subprocess, sys, time, os, json
from playwright.sync_api import sync_playwright
PORT=int(os.environ.get('PORT','8099')); HERE=os.path.dirname(os.path.abspath(__file__))
env={**os.environ,'PORT':str(PORT),'MIN_PLAYERS':'2','COUNTDOWN_S':'3','LOBBY_AUTOSTART_S':'2','RECONNECT_MS':'120000','ENDRETURN_MS':'4000','SERVE_STATIC':os.path.join(HERE,'public'),'QUIET':'1'}
srv=subprocess.Popen(['node',os.path.join(HERE,'server.js')],env=env,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
time.sleep(0.8)
URL=f'http://127.0.0.1:{PORT}/'
R=[]; ERR=[]
def ck(n,ok,info=''):
    R.append(('PASS' if ok else 'FAIL',n,str(info)[:160])); print(R[-1][0],n,info if not ok else '', flush=True)
def wait(pg,js,ms=15000,step=500):          # 500 ms polling: dense evaluate() loops crashed the software-GL renderer
    t0=time.time()
    while time.time()-t0<ms/1000:
        try:
            v=pg.evaluate("()=>{try{return !!("+js+")}catch(e){return false}}")
            if v: return True
        except Exception: pass
        time.sleep(step/1000)
    return False
def new_player(b,name):
    ctx=b.new_context(viewport={'width':640,'height':360}); pg=ctx.new_page()
    pg.set_default_timeout(60000)
    pg.add_init_script("Element.prototype.requestPointerLock=function(){};Document.prototype.exitPointerLock=function(){};")
    pg.on('crash',lambda *_: ERR.append(f'{name} RENDERER CRASH'))
    pg.on('pageerror',lambda e: ERR.append(f'{name} PAGEERROR {str(e)[:200]}'))
    pg.on('console',lambda m: ERR.append(f'{name} CONSOLE {m.text[:160]}') if m.type=='error' and 'ERR_NAME' not in m.text and 'Failed to load resource' not in m.text else None)
    pg.goto(URL,wait_until='domcontentloaded',timeout=90000); pg.wait_for_function('()=>typeof NET!=="undefined"',timeout=90000); pg.wait_for_timeout(600)
    pg.evaluate("()=>{window.__r=renderer.render.bind(renderer);renderer.render=()=>{}}")   # logic/network at full frame rate; software GL is too slow to render
    return ctx,pg
try:
  with sync_playwright() as p:
    b=p.chromium.launch(args=["--use-gl=angle","--use-angle=swiftshader","--enable-unsafe-swiftshader","--ignore-gpu-blocklist","--no-sandbox","--disable-dev-shm-usage","--js-flags=--max-old-space-size=4096"])
    ca,A=new_player(b,'A'); cb,B=new_player(b,'B')
    # ---- 1. create / join by code ----
    A.evaluate("()=>{$('menu').classList.remove('off');$('onlineBtn').click();$('onName').value='Alice';$('onName').dispatchEvent(new Event('change'))}")
    ck('A: online panel opens and connects', wait(A,"NET.connected===true"), '')
    A.evaluate("()=>{$('onCreate').click()}")
    ck('A: room created with a code', wait(A,"NET.room&&/^[A-Z0-9]{5}$/.test(NET.room.code)"), '')
    code=A.evaluate("()=>NET.room&&NET.room.code")
    B.evaluate("()=>{$('menu').classList.remove('off');$('onlineBtn').click();$('onName').value='Bruno';$('onName').dispatchEvent(new Event('change'));$('onJoinCode').value='"+code+"';$('onJoin').click()}")
    ck('B: joins by room code', wait(B,"NET.room&&NET.room.code==='"+code+"'"), '')
    ck('A sees 2 players in the lobby', wait(A,"NET.room&&NET.room.players.length===2"), A.evaluate("()=>NET.room&&NET.room.players.length"))
    ck('A sees B name in the player list', wait(A,"NET.room.players.some(p=>p.name==='Bruno')"), '')
    ck('room view shows connection count', A.evaluate("()=>$('onStatus').textContent.includes('2 بازیکن')"), A.evaluate("()=>$('onStatus').textContent"))
    # ---- 2. ready + host start ----
    B.evaluate("()=>{$('onReady').click()}")
    ck('B ready flag reaches the host', wait(A,"NET.room.players.find(p=>p.name==='Bruno').ready===true"), '')
    A.evaluate("()=>{$('onStart').click()}")
    ck('countdown is shown to both', wait(A,"$('loadov').classList.contains('on')") and wait(B,"$('loadov').classList.contains('on')"), '')
    ck('both sessions go live', wait(A,"NET.inMatch===true&&state==='play'",20000) and wait(B,"NET.inMatch===true&&state==='play'",20000), '')
    ck('each client sees exactly one remote human (no bots)', A.evaluate("()=>enemies.filter(e=>e.net).length")==1 and B.evaluate("()=>enemies.filter(e=>e.net).length")==1 and A.evaluate("()=>enemies.filter(e=>!e.net).length")==0, '')
    idA=A.evaluate("()=>NET.id"); idB=B.evaluate("()=>NET.id")
    ck('username label on the remote character', B.evaluate(f"()=>NET.remotes.get('{idA}').name")=='Alice', B.evaluate(f"()=>NET.remotes.get('{idA}').name"))
    ck('A and B have distinct identities', idA!=idB, (idA,idB))
    # ---- 3. position sync (real clients, server relay) ----
    for _ in range(12):                                   # legal, gradual movement (~4 m/s), not a teleport
        A.evaluate("()=>{P.pos.x+=.4;P.pos.z+=.2}"); time.sleep(.1)
    time.sleep(0.6)
    pa=A.evaluate("()=>[P.pos.x,P.pos.z]")
    pr=B.evaluate(f"()=>{{const e=NET.remotes.get('{idA}');return [e.pos.x,e.pos.z]}}")
    dist=((pa[0]-pr[0])**2+(pa[1]-pr[1])**2)**.5
    ck('B sees A at the position A moved to (<1.5 m after 1.2 s)', dist<1.5, f'dist={dist:.2f}')
    # ---- 4. loot: both claim the same item at the same time (server must grant exactly one) ----
    A.evaluate("()=>{window.__c=loot.find(l=>l.nid==='a0');NET.claim(window.__c)}")
    B.evaluate("()=>{const q=loot.find(l=>l.nid==='a0');if(q)NET.claim(q)}")
    time.sleep(1.2)
    winA=A.evaluate("()=>{const q=loot.find(l=>l.nid==='a0');return q?!!q.won:'removed'}")
    winB=B.evaluate("()=>{const q=loot.find(l=>l.nid==='a0');return q?!!q.won:'removed'}")
    ck('loot race: exactly one session wins the item', (winA is True)+(winB is True)==1, f'A={winA} B={winB}')
    # ---- 5. combat through the validated path (NET.hit → server → hp broadcast) ----
    hp0=A.evaluate("()=>P.hp")
    B.evaluate(f"()=>NET.hit(NET.remotes.get('{idA}'),36)")
    ck('A loses HP from B\'s validated hit (server authority)', wait(A,f"P.hp<{hp0}-30",5000), A.evaluate("()=>P.hp"))
    ck('B sees A\'s HP dropping (broadcast)', wait(B,f"NET.remotes.get('{idA}').hp<90",5000), '')
    # ---- 6. disconnect → B's remote shown as offline → reconnect mid-match ----
    tokenB=B.evaluate("()=>localStorage.getItem('gamrix.token')")
    B.close(); cb.close()                                  # fresh context for the reconnect (avoids stale GPU state)
    ck('A sees B disconnected', wait(A,f"NET.remotes.get('{idB}')&&NET.remotes.get('{idB}').label.material.color.getHex()===0x888888",6000), '')
    cb2=b.new_context(viewport={'width':640,'height':360})
    cb2.add_init_script("if(!localStorage.getItem('gamrix.token'))localStorage.setItem('gamrix.token','"+tokenB+"')")   # same identity, new context
    B2=cb2.new_page(); B2.set_default_timeout(60000)
    B2.on('crash',lambda *_: ERR.append('B2 RENDERER CRASH'))
    B2.on('pageerror',lambda e: ERR.append(f'B2 PAGEERROR {str(e)[:200]}'))
    B2.goto(URL,wait_until='domcontentloaded',timeout=90000); B2.wait_for_function('()=>typeof NET!=="undefined"',timeout=90000); B2.wait_for_timeout(600)
    B2.evaluate("()=>{window.__r=renderer.render.bind(renderer);renderer.render=()=>{}}")
    # same identity: token is read from the same context's localStorage on load
    ck('B reconnects with the same identity', wait(B2,f"NET.id==='{idB}'",8000), B2.evaluate("()=>NET.id"))
    ck('B resumes the live match after reconnect', wait(B2,"NET.inMatch===true&&state==='play'",15000), B2.evaluate("()=>[NET.inMatch,state]"))
    ck('A sees B reconnected', wait(A,f"NET.remotes.get('{idB}')&&NET.remotes.get('{idB}').label.material.color.getHex()===0xffffff",6000), '')
    # ---- 7. finish the match: A eliminates B (validated hits), A wins ----
    ok=False
    for i in range(12):
        A.evaluate(f"()=>NET.hit(NET.remotes.get('{idB}'),120)"); time.sleep(0.12)
        if A.evaluate(f"()=>NET.remotes.get('{idB}').dead"): ok=True; break
    ck('A eliminates B through the server', ok or wait(A,f"NET.remotes.get('{idB}').dead",3000), '')
    ck('A is declared the winner', wait(A,"state==='end'&&document.getElementById('et').textContent.indexOf('برنده')>=0",8000), A.evaluate("()=>[state,$('et').textContent]"))
    ck('B is eliminated on its own screen', wait(B2,"state==='end'",8000), B2.evaluate("()=>[state,$('et').textContent]"))
    # ---- 8. return to lobby automatically ----
    ck('room returns to lobby after the match', wait(A,"NET.inMatch===false&&NET.phase==='lobby'",15000), A.evaluate("()=>[NET.phase,NET.inMatch]"))
    ck('no JavaScript errors in any session', len(ERR)==0, ERR[:4])
    b.close()
finally:
    srv.kill()
    print('COLLECTED ERRORS:', ERR[:10])
ok=sum(1 for r in R if r[0]=='PASS'); print(f'\n{ok}/{len(R)} checks passed'); print('JS errors:',len(ERR))
open(os.path.join(HERE,'two_player_results.json'),'w',encoding='utf-8').write(json.dumps({'results':R,'errors':ERR},ensure_ascii=False,indent=1))
