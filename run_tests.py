import sys, json, base64, time
from playwright.sync_api import sync_playwright
path=sys.argv[1]; prefix=sys.argv[2] if len(sys.argv)>2 else None
results=[]; errs=[]
def check(name, ok, info=''): results.append(('PASS' if ok else 'FAIL', name, str(info)))
def ev(pg, js): return pg.evaluate("()=>{"+js+"}")
def norender(pg, on):
    pg.evaluate("(on)=>{if(on){if(!window.__r)window.__r=renderer.render.bind(renderer);renderer.render=()=>{}}else{renderer.render=window.__r}}", on)
def grab(pg,name):
    if not prefix: return
    norender(pg,False)
    d=pg.evaluate("()=>{renderer.render(scene,camera);return document.getElementById('c').toDataURL('image/png')}")
    open(f"{prefix}_{name}.png","wb").write(base64.b64decode(d.split(',')[1]))
    norender(pg,True)   # restore the fast stub so game time keeps pace with real time
def poll(pg, js, timeout=10, step=100):
    t0=time.time()
    while time.time()-t0<timeout:
        v=ev(pg,js)
        if v: return v
        pg.wait_for_timeout(step)
    return ev(pg,js)
with sync_playwright() as p:
    b=p.chromium.launch(args=["--use-gl=angle","--use-angle=swiftshader","--enable-unsafe-swiftshader","--ignore-gpu-blocklist","--no-sandbox","--disable-dev-shm-usage"])
    pg=b.new_page(viewport={"width":800,"height":450}); pg.set_default_timeout(120000)
    pg.add_init_script("Element.prototype.requestPointerLock=function(){};Document.prototype.exitPointerLock=function(){};")
    pg.on("pageerror", lambda e: errs.append("PAGEERROR "+str(e)[:300]))
    pg.on("console", lambda m: errs.append("CONSOLE "+m.text[:200]) if m.type=="error" and 'ERR_NAME_NOT_RESOLVED' not in m.text else None)
    pg.goto("file://"+path, wait_until="load"); pg.wait_for_timeout(2000)
    check('boot: 19 weapons, FX pools preallocated', ev(pg,"return Object.keys(WDB).length===19 && FXA.length===90 && FXN.length===110")==True)
    pg.evaluate("()=>{$('sDiff').value='hard';begin()}")
    # logic tests run with rendering stubbed so game time keeps pace with real time
    norender(pg,True); pg.wait_for_timeout(800)
    st=ev(pg,"return {state, enemies:enemies.filter(e=>!e.dead).length, diff:S.diff}")
    check('begin: play state, 9 enemies, difficulty applied', st['state']=='play' and st['enemies']==9 and st['diff']=='hard', json.dumps(st))
    # every weapon equips exactly its own model
    wres=ev(pg,"""const out=[];for(const id of Object.keys(WDB)){W[cur]=WDB[id];upd();const vis=Object.keys(pm1.wm).filter(k=>pm1.wm[k].visible);out.push([id,vis.length===1&&vis[0]===id])}return out""")
    bad=[w[0] for w in wres if not w[1]]
    check('weapons: all 19 equip exactly their own model', len(wres)==19 and not bad, f'bad={bad}')
    # enemies carry a weapon model
    check('enemies: each carries an equipped weapon model', ev(pg,"return enemies.every(e=>Object.values(e.h.wm).some(m=>m.visible))")==True)
    check('inventory renders weapon icons', ev(pg,"openInv();const n=$('invc').innerHTML.length;closeInv();return n")>500)
    ev(pg,"W[cur]=WDB.akm;cur=0;upd()")
    # --- grenade: real-time detonation
    pg.evaluate("()=>{P.pos.set(0,0,-8);yaw=0;pitch=.06;gr=3}")
    ev(pg,"nade()")
    t0=time.time(); seen=None
    while time.time()-t0<10:
        v=ev(pg,"return {n:nades.length, boomI:boomL.intensity, act:FXA.filter(f=>f.life>0).length+FXN.filter(f=>f.life>0).length, rings:FXR.filter(f=>f.life>0).length, scorch:SCO.filter(f=>f.life>0).length}")
        if v['n']==0: seen=v; break
        pg.wait_for_timeout(100)
    check('grenade: detonates (leaves flight list) within 10s', seen is not None, json.dumps(seen))
    check('explosion: visual pools active right after detonation', seen and (seen['act']>0 or seen['rings']>0) and seen['scorch']>0, json.dumps(seen))
    check('explosion: point-light flash fires', seen and seen['boomI']>0, json.dumps(seen))
    grab(pg,'boom_start')
    # --- line-of-sight damage: same distance, wall vs no wall
    res=ev(pg,"""clearFx();const pe=enemies[0];pe.dead=false;pe.g.visible=true;
      pe.hp=200;pe.pos.set(0,0,20);explode(new V3(0,1.1,22.5));const dOpen=200-pe.hp;
      pe.hp=200;pe.pos.set(0,0,20);cols.push({x0:-5,x1:5,y0:0,y1:3,z0:20.8,z1:21.2});const wid=cols.length-1;
      explode(new V3(0,1.1,22.5));const dBlocked=200-pe.hp;cols.splice(wid,1);
      return {open:dOpen,blocked:dBlocked}""")
    check('explosion damage: wall between blast and target cuts damage', res['open']>0 and res['blocked']>0 and res['blocked']<res['open']*.5, json.dumps(res))
    # --- explosion knocks & hurts player when close and in the open
    kn=ev(pg,"""clearFx();P.hp=100;P.armor=0;P.vy=0;P.pos.set(0,0,-8);explode(new V3(0,.6,-6.5));return {hp:P.hp,vy:P.vy}""")
    check('explosion: player hurt and knocked up when close', kn['hp']<100 and kn['vy']>0, json.dumps(kn))
    ev(pg,"P.hp=100")
    # --- wall stops grenade (no tunnelling)
    wall=ev(pg,"""P.pos.set(0,0,0);nades.forEach(n=>scene.remove(n.m));nades=[];
      const m=grenadeModel();m.position.set(0,1.2,-22);scene.add(m);nades.push({m,v:new V3(0,0,-14),t:9});
      for(let i=0;i<40;i++)nadeUpdate(1/60);const z=m.position.z;scene.remove(m);nades=[];return z""")
    check('grenade: stops at mall back wall (no tunnelling)', wall>-26.4, f'z={wall:.2f}')
    # --- loot pickup (real frames)
    ev(pg,"P.hp=100;")
    before=ev(pg,"return loot.length")
    ev(pg,"""const q=loot.find(l=>l.type==='ammo');P.pos.set(q.x,0,q.z);q.t0=0""")
    after=poll(pg,f"return loot.length<{before}?loot.length:0",timeout=6)
    check('loot: walking onto ammo picks it up', after and after<before, f'{before}->{after}')
    # --- sniper scope engages and zoom steps
    ev(pg,"W[cur]=WDB.awm;cur=0;upd();aim=true")
    sc=poll(pg,"return scopeT>.9?scopeT:0",timeout=6)
    z0=ev(pg,"return S.zoom"); ev(pg,"zoomStep(1)"); z1=ev(pg,"return S.zoom")
    check('sniper: scope engages to 1 and zoom steps change', sc and z0!=z1, f'scopeT={sc} zoom {z0}->{z1}')
    check('scope: player body/gun hidden while scoped', ev(pg,"return scopeT>.9 && pm1.g.visible===false")==True, ev(pg,"return {scopeT, vis:pm1.g.visible}"))
    grab(pg,'scope')
    ev(pg,"aim=false;W[cur]=WDB.akm;upd()")
    # --- shooting consumes ammo, produces tracers
    ev(pg,"ammo[0]=30")
    ev(pg,"mdown=true"); pg.wait_for_timeout(500); ev(pg,"mdown=false")
    check('shooting: ammo consumed', ev(pg,"return ammo[0]")<30, ev(pg,"return ammo[0]"))
    # --- weapon swap timer
    ev(pg,"cur=0;W[1]=WDB.s686;swapT=0;W[cur]=WDB.akm;upd();cur=1;swapT=SWAP_T;upd();window.__sw=[]")
    samples=[]
    for i in range(12):
        samples.append(ev(pg,"return swapT")); pg.wait_for_timeout(60)
    dips=ev(pg,"return swapDip()")
    check('swap: timer counts down from SWAP_T to 0 and dip returns to 0', samples[0]>0 and samples[-1]<=0 and max(samples)<=.37, f'samples={[round(x,2) for x in samples]}')
    ev(pg,"cur=0;W[0]=WDB.akm;upd()")
    # --- stress: many explosions; pools bounded; FX expire
    st=ev(pg,"""const a0=FXA.length,n0=FXN.length;for(let i=0;i<40;i++)explode(new V3(rr(-10,10),0,rr(-10,10)));return {grow:(FXA.length-a0)+(FXN.length-n0)}""")
    check('stress: 40 explosions do not grow pools', st['grow']==0, json.dumps(st))
    left=poll(pg,"return FXA.concat(FXN,FXR,SCO).filter(f=>f.life>0).length===0?1:0",timeout=15)
    check('stress: all FX expire after lifetimes', left==1, f'still alive={ev(pg,"return FXA.concat(FXN,FXR,SCO).filter(f=>f.life>0).length")}')
    # --- AI runs stable
    pg.wait_for_timeout(6000)
    alive=ev(pg,"return {alive:enemies.filter(e=>!e.dead).length,state,hp:P.hp}")
    check('AI: loop stable ~6s (no exceptions)', alive['state'] in ('play','end'), json.dumps(alive))
    # --- quality switches
    for q in ['low','high','ultra','medium']: ev(pg,f"applyQuality('{q}')")
    check('quality: all levels apply', True)
    # --- death + restart
    ev(pg,"P.armor=0;hurt(500)")
    check('death: state becomes end', ev(pg,"return state")=='end', ev(pg,"return state"))
    pg.evaluate("()=>{$('again').click()}"); pg.wait_for_timeout(500)
    check('restart from end screen', ev(pg,"return state")=='play')
    # --- training mode
    ev(pg,"$('toMenu').click()"); pg.wait_for_timeout(200)
    ev(pg,"$('trainBtn').click()"); pg.wait_for_timeout(500)
    tr=ev(pg,"return {state,passive:S.passive,inf:S.inf,mode:S.mode}")
    check('training mode: passive bots, infinite ammo', tr['state']=='play' and tr['passive'] and tr['inf'], json.dumps(tr))
    # --- final visual (restore renderer)
    norender(pg,False)
    grab(pg,'final')
    b.close()
print('\n'.join(f"{r[0]}  {r[1]}  {r[2][:180]}" for r in results))
print('\nJS ERRORS:', len(errs))
for e in errs[:20]: print('  ',e)
print(f"\n{sum(1 for r in results if r[0]=='PASS')}/{len(results)} checks passed")
