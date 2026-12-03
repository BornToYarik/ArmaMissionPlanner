"""Portable local planner, sharing WOG Studio's cache/native asset transport."""
import base64, concurrent.futures, gzip, hashlib, io, json, math, os, re, secrets, socket, subprocess, sys, tempfile, threading, time, webbrowser
from pathlib import Path
from urllib.request import Request, build_opener, ProxyHandler
from urllib.error import HTTPError
from urllib.parse import urlsplit, parse_qs
from http.server import ThreadingHTTPServer
BASE=Path(sys.executable).parent if getattr(sys,'frozen',False) else Path(__file__).parent
sys.path.insert(0,str(Path(__file__).parent/'vendor'))
from vendor import local_studio as studio
from configs import prepare_mission, sync_cached_mission
SITE='https://wogreplay.ru/'
NET=build_opener(ProxyHandler())
LOCAL=build_opener(ProxyHandler({}))
LEGACY_STUDIO_ASSETS=Path(os.environ.get('LOCALAPPDATA',str(Path.home())))/'WOG-Studio'/'assets'
ASSET_ROOTS=[Path(p) for p in os.environ.get('WOG_PLANNER_ASSETS','').split(os.pathsep) if p]+([LEGACY_STUDIO_ASSETS] if LEGACY_STUDIO_ASSETS.is_dir() else [])

def resolve_cache_root():
    env_dir=os.environ.get('WOG_PLANNER_CACHE','').strip()
    if env_dir:
        p=Path(env_dir);p.mkdir(parents=True,exist_ok=True);return p
    portable=BASE/'WOG-Planner-Data'
    try:
        portable.mkdir(parents=True,exist_ok=True)
        probe=portable/'.write-test';probe.write_text('ok',encoding='utf8');probe.unlink(missing_ok=True)
        return portable
    except OSError:
        fallback=Path(os.environ.get('LOCALAPPDATA',str(Path.home())))/'WOG-Planner'
        fallback.mkdir(parents=True,exist_ok=True);return fallback

def download(path,method='GET',body=None,headers=None):
    if not re.fullmatch(r'(?:api/catalog|api/replays/[a-zA-Z0-9_-]{1,160}(?:/leave)?|data/[a-zA-Z0-9_-]{1,160}/[a-zA-Z0-9.-]+\.json)',path):raise ValueError('Invalid source route')
    # Windows' HTTPS client uses the OS trust store (including legitimate
    # user-managed VPN roots). Certificate verification stays enabled.
    curl=Path(os.environ.get('SystemRoot','C:/Windows'))/'System32/curl.exe'
    if os.name=='nt' and curl.is_file():
        with tempfile.TemporaryDirectory(prefix='wog-history-') as folder:
            output=Path(folder)/'response.json'
            args=[str(curl),'--silent','--show-error','--compressed','--max-time','90','--max-filesize',str(256*1024*1024),'--request',method,'--output',str(output),'--write-out','%{http_code}','--user-agent','WOG-Planner/1']
            for key,value in (headers or {}).items():args+=['--header',key+': '+value]
            if body is not None:args+=['--data-binary','@-']
            result=subprocess.run(args+[SITE+path],input=body,capture_output=True,timeout=100,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
            if result.returncode:raise OSError(result.stderr.decode('utf8',errors='replace')[:500])
            if not output.is_file() or output.stat().st_size>256*1024*1024:raise ValueError('Replay response too large')
            raw=output.read_bytes();status=int(result.stdout)
            if not 200<=status<300:raise HTTPError(SITE+path,status,'Replay server error',{},io.BytesIO(raw))
            return json.loads(raw)
    request=Request(SITE+path,data=body,method=method,headers={'Accept-Encoding':'gzip','User-Agent':'WOG-Planner/1',**(headers or {})})
    with NET.open(request,timeout=90) as r:
        data=r.read(256*1024*1024+1)
        if len(data)>256*1024*1024:raise ValueError('Replay response too large')
        if r.headers.get('Content-Encoding')=='gzip':data=gzip.decompress(data)
        return json.loads(data)

class SatBridge:
    def __init__(self):
        self.lock=threading.Lock()
        self.proc=None
        self.loaded_worlds=set()
        self.cfg_mtime=None
        self.cfg_data=None

    def close(self):
        with self.lock:
            if self.proc is not None:
                try:self.proc.terminate()
                except Exception:pass
                self.proc=None;self.loaded_worlds.clear()

    def _ensure_index(self,root):
        cfg_path=root/'config-index.json'
        if not cfg_path.is_file():return None
        st=cfg_path.stat().st_mtime_ns
        if self.cfg_mtime!=st or self.cfg_data is None:
            self.cfg_data=json.loads(cfg_path.read_text('utf8'))
            self.cfg_mtime=st
            self.loaded_worlds.clear()
        return self.cfg_data

    def _ensure_proc(self):
        if self.proc is not None and self.proc.poll() is None:return self.proc
        self.loaded_worlds.clear()
        self.proc=subprocess.Popen(
            [str(studio.CONVERTER),'--sat-worker'],
            stdin=subprocess.PIPE,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,
            text=True,encoding='utf8',bufsize=1,
            creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0)
        )
        return self.proc

    def _ensure_world(self,root,world):
        data=self._ensure_index(root)
        if not data:return False
        wkey=world.lower()
        if wkey in self.loaded_worlds and self.proc is not None and self.proc.poll() is None:
            return True
        index=data.get('index') or {}
        wmeta=(data.get('worlds') or {}).get(wkey) or {}
        sat=wmeta.get('satLayers')
        if not sat:
            # Fallback scan by world name substring in index
            sat_re=re.compile(r'^(.*\\s_)(\d+)_(\d+)(_lco\.pa[ac])$')
            for ik in index:
                if '_lco.pa' in ik and wkey in ik:
                    m=sat_re.match(ik)
                    if m:
                        pref,xs,_,suf=m.group(1),m.group(2),m.group(3),m.group(4)
                        mx=my=0
                        for ik2 in index:
                            if ik2.startswith(pref) and ik2.endswith(suf):
                                m2=sat_re.match(ik2)
                                if m2:mx=max(mx,int(m2.group(2)));my=max(my,int(m2.group(3)))
                        if mx>=1 and my>=1:
                            sat={'prefix':pref,'suffix':suf,'digits':len(xs),'gridX':mx+1,'gridY':my+1}
                            break
        if not sat:return False
        pref,suf,dig,gx,gy=sat['prefix'],sat['suffix'],int(sat['digits']),int(sat['gridX']),int(sat['gridY'])
        tiles={}
        for ty in range(gy):
            ys=str(ty).zfill(dig)
            for tx in range(gx):
                key=f'{pref}{str(tx).zfill(dig)}_{ys}{suf}'
                ent=index.get(key)
                if ent and Path(ent.get('archive','')).is_file():
                    tiles[f'{tx}:{ty}']=ent
        if not tiles:return False
        proc=self._ensure_proc()
        proc.stdin.write(json.dumps({'cmd':'world','world':wkey,'gridX':gx,'gridY':gy,'tiles':tiles})+'\n')
        proc.stdin.flush()
        resp=json.loads(proc.stdout.readline())
        if not resp.get('ok'):return False
        self.loaded_worlds.add(wkey)
        return True

    def render(self,root,world,u0,v0,u1,v1,width=256,height=256,quality=88):
        with self.lock:
            if not self._ensure_world(root,world):return None
            proc=self._ensure_proc()
            proc.stdin.write(json.dumps({
                'cmd':'render','world':world.lower(),
                'u0':float(u0),'v0':float(v0),'u1':float(u1),'v1':float(v1),
                'width':int(width),'height':int(height),'quality':int(quality)
            })+'\n')
            proc.stdin.flush()
            line=proc.stdout.readline()
            if not line:return None
            resp=json.loads(line)
            if not resp.get('ok') or not resp.get('b64'):return None
            return base64.b64decode(resp['b64'])

SAT_BRIDGE=SatBridge()

class Store(studio.Store):
    def read(self,name,version='',original=False):
        studio.safe_path(name)
        for root in ([self.root] if original else [self.root/'overrides',self.root])+ASSET_ROOTS:
            p=root/name
            if p.is_file():return p.read_bytes()
        if name=='models/planning-native-catalog.json':raise FileNotFoundError(name)
        return super().read(name,version,original)

def proxy_handler(store,backend):
    parent=studio.handler(store)
    class Handler(parent):
        def response(self,status,data,ctype='application/json'):
            if not isinstance(data,bytes):data=json.dumps(data,ensure_ascii=False).encode('utf8')
            try:
                self.send_response(status);self.send_header('Content-Type',ctype);self.send_header('Content-Length',str(len(data)));self.send_header('Cache-Control','no-cache');self.end_headers();self.wfile.write(data)
            except (BrokenPipeError,ConnectionResetError,ConnectionAbortedError):pass
        def do_GET(self):
            if not self.allowed():return self.send_error(403)
            path=urlsplit(self.path).path
            if path=='/api/planning/replays':
                try:
                    world=parse_qs(urlsplit(self.path).query).get('world',[''])[0].lower();data=download('api/catalog');missions=data if isinstance(data,list) else data.get('missions',[])
                    self.response(200,{'missions':[m for m in missions if str(m.get('world','')).lower()==world]})
                except Exception as e:self.response(502,{'error':str(e)})
                return
            match=re.fullmatch(r'/api/planning/replays/([a-zA-Z0-9_-]{1,160})',path)
            if match:
                ident=match[1];viewer=secrets.token_hex(16);headers={'X-Replay-Viewer':viewer}
                try:
                    state=download('api/replays/'+ident,'POST',b'',headers)
                    until=time.monotonic()+600
                    while state.get('state')!='ready':
                        if state.get('state')=='error':raise ValueError(state.get('error','Replay preparation failed'))
                        if time.monotonic()>until:raise TimeoutError('Запись ещё готовится. Повторите выбор позже.')
                        time.sleep(3);state=download('api/replays/'+ident,headers=headers)
                    manifest=download('data/'+ident+'/manifest.json')
                    if manifest.get('world')!=store.manifest['world']:raise ValueError('Карта записи не совпадает')
                    n=manifest.get('chunks');
                    if not isinstance(n,int) or not 0<n<=200:raise ValueError('Unsupported replay chunk count')
                    cache=store.root/'history';cache.mkdir(exist_ok=True);version=re.sub('[^a-zA-Z0-9]','',str(manifest.get('dataVersion') or manifest.get('sourceHash') or ''))
                    saved=cache/(ident+'-'+version+'.json')
                    if saved.exists():return self.response(200,saved.read_bytes())
                    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:chunks=list(pool.map(lambda i:download('data/'+ident+'/'+str(i)+'.json'),range(n)))
                    data={'manifest':manifest,'chunks':chunks};raw=json.dumps(data,separators=(',',':')).encode();tmp=saved.with_suffix('.tmp');tmp.write_bytes(raw);tmp.replace(saved);self.response(200,raw)
                except Exception as e:self.response(502,{'error':str(e)})
                finally:
                    try:download('api/replays/'+ident+'/leave','POST',b'',headers)
                    except Exception:pass
                return
            sat_tile_m=re.fullmatch(r'/api/maps/([a-zA-Z0-9_.-]{1,80})/sat/(\d{1,2})/(\d{1,5})/(\d{1,5})\.jpg',path)
            if sat_tile_m:
                wname,z,tx,ty=sat_tile_m.group(1).lower(),int(sat_tile_m.group(2)),int(sat_tile_m.group(3)),int(sat_tile_m.group(4))
                qs=parse_qs(urlsplit(self.path).query)
                try:
                    max_z=int(qs.get('maxZoom',['6'])[0]);mult=float(qs.get('mult',['1'])[0]);ws=float(qs.get('ws',['0'])[0])
                except ValueError:return self.send_error(400)
                if not (0<=z<=12 and mult>0):return self.send_error(400)
                cache_file=store.root/'maps'/wname/'sat-tiles'/f'mz{max_z}'/str(z)/str(tx)/f'{ty}.jpg'
                if cache_file.is_file():return self.response(200,cache_file.read_bytes(),'image/jpeg')
                if ws<=0:
                    cfg_d=SAT_BRIDGE._ensure_index(store.root) or {}
                    ws=float(((cfg_d.get('worlds') or {}).get(wname) or {}).get('worldSize') or 16384)
                span=256.0*(2.0**(max_z-z))/mult
                u0=(tx*span)/ws;u1=((tx+1)*span)/ws;v0=(ty*span)/ws;v1=((ty+1)*span)/ws
                if u0>=1.05 or v0>=1.05 or u1<=-0.05 or v1<=-0.05:return self.send_error(404)
                jpg=SAT_BRIDGE.render(store.root,wname,u0,v0,u1,v1,256,256,88)
                if not jpg:return self.send_error(404)
                try:
                    cache_file.parent.mkdir(parents=True,exist_ok=True)
                    tmp=cache_file.with_suffix('.tmp');tmp.write_bytes(jpg);tmp.replace(cache_file)
                except OSError:pass
                return self.response(200,jpg,'image/jpeg')
            sat_patch_m=re.fullmatch(r'/api/maps/([a-zA-Z0-9_.-]{1,80})/sat-patch\.jpg',path)
            if sat_patch_m:
                wname=sat_patch_m.group(1).lower();qs=parse_qs(urlsplit(self.path).query)
                try:
                    x0=float(qs['x0'][0]);y0=float(qs['y0'][0]);x1=float(qs['x1'][0]);y1=float(qs['y1'][0]);ws=float(qs['ws'][0])
                except (KeyError,ValueError):return self.send_error(400)
                if ws<=0 or x1<=x0 or y1<=y0:return self.send_error(400)
                pkey=hashlib.sha1(f'{x0:.1f}:{y0:.1f}:{x1:.1f}:{y1:.1f}:{ws:.1f}'.encode()).hexdigest()[:16]
                cache_file=store.root/'maps'/wname/'sat-patches'/f'{pkey}.jpg'
                if cache_file.is_file():return self.response(200,cache_file.read_bytes(),'image/jpeg')
                u0=x0/ws;u1=x1/ws;v0=1.0-y1/ws;v1=1.0-y0/ws
                jpg=SAT_BRIDGE.render(store.root,wname,u0,v0,u1,v1,2048,2048,88)
                if not jpg:return self.send_error(404)
                try:
                    cache_file.parent.mkdir(parents=True,exist_ok=True)
                    tmp=cache_file.with_suffix('.tmp');tmp.write_bytes(jpg);tmp.replace(cache_file)
                except OSError:pass
                return self.response(200,jpg,'image/jpeg')
            if path.startswith(('/__local/','/models/','/maps/','/terrain/','/environment/','/roads/','/markers/')):return super().do_GET()
            self.forward()
        def do_POST(self):
            if self.path.startswith('/__local/'):return super().do_POST()
            if not self.allowed() or self.headers.get('Origin',store.viewer_origin)!=store.viewer_origin:return self.send_error(403)
            self.forward()
        def forward(self):
            try:
                length=int(self.headers.get('Content-Length','0'))
                if not 0<=length<=64*1024*1024:return self.send_error(413)
                body=self.rfile.read(length) if length else None
                req=Request(backend+self.path,data=body,method=self.command,headers={'Content-Type':self.headers.get('Content-Type','application/octet-stream')})
                with LOCAL.open(req,timeout=90) as r:
                    data=r.read();ctype=r.headers.get('Content-Type','application/octet-stream')
                    if 'text/html' in ctype:data=data.replace(b'<head>',b'<head><script src="/__local/loader.js"></script>',1)
                    if self.path=='/api/mission/upload' and r.status==200:
                        mission=json.loads(data);store.mission=mission;store.manifest['world']=mission['worldName'].lower()
                    self.response(r.status,data,ctype)
            except HTTPError as e:self.response(e.code,e.read(),e.headers.get('Content-Type','text/plain'))
            except (BrokenPipeError,ConnectionResetError,ConnectionAbortedError):pass
            except Exception as e:self.response(502,{'error':str(e)})
    return Handler

def free_port():
    with socket.socket() as s:s.bind(('127.0.0.1',0));return s.getsockname()[1]

def main():
    if hasattr(sys.stdout,'reconfigure'):sys.stdout.reconfigure(encoding='utf8',line_buffering=True)
    if hasattr(sys.stdin,'reconfigure'):sys.stdin.reconfigure(encoding='utf8')
    studio.CONVERTER=BASE/'WOG-Planner.exe'
    root=resolve_cache_root()
    studio.CACHE=root/'studio-cache';(studio.CACHE/'assets').mkdir(parents=True,exist_ok=True)
    port=free_port();env=os.environ.copy();env['WOG_PLANNER_PORT']=str(port);env['WOG_PLANNER_CACHE']=str(root)
    asset_dirs=[str(root/'overrides'),str(root),str(studio.CACHE/'assets')]+([str(LEGACY_STUDIO_ASSETS)] if LEGACY_STUDIO_ASSETS.is_dir() else [])
    env['WOG_PLANNER_ASSETS']=os.pathsep.join(asset_dirs)
    backend=BASE/'PlannerBackend'/'ArmaMissionPlanner.Api.exe'
    process=subprocess.Popen([str(backend)],cwd=backend.parent,env=env,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
    base='http://127.0.0.1:'+str(port);servers=[];store=None
    try:
        for _ in range(100):
            try:LOCAL.open(base,timeout=1).close();break
            except Exception:time.sleep(.1)
        for line in sys.stdin:
            try:
                c=json.loads(line)
                if c.get('setCache'):
                    root=Path(c['setCache']);root.mkdir(parents=True,exist_ok=True)
                    studio.CACHE=root/'studio-cache';(studio.CACHE/'assets').mkdir(parents=True,exist_ok=True)
                    if store is not None:
                        store.root=root;store.cache=studio.CACHE/'assets'
                        if getattr(store,'mission',None):sync_cached_mission(store,store.mission,studio,lambda m:print(m,flush=True))
                    print('Активная папка кэша: '+str(root),flush=True)
                elif c.get('open'):
                    path=Path(c['open']);blob=path.read_bytes()
                    if len(blob)>64*1024*1024:raise ValueError('PBO больше 64 МБ')
                    boundary=secrets.token_hex(16);body=(f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="{path.name.replace(chr(34),"")}"\r\nContent-Type: application/octet-stream\r\n\r\n').encode()+blob+f'\r\n--{boundary}--\r\n'.encode()
                    mission=json.load(LOCAL.open(Request(base+'/api/mission/upload',data=body,headers={'Content-Type':'multipart/form-data; boundary='+boundary}),timeout=60))
                    if store is None:
                        store=Store(root,'planning',{'world':mission['worldName'].lower()});store.mission=mission
                        server=ThreadingHTTPServer(('127.0.0.1',0),proxy_handler(store,base));control=ThreadingHTTPServer(('127.0.0.1',0),studio.handler(store));servers=[server,control]
                        store.viewer_origin='http://127.0.0.1:'+str(server.server_port);store.control_url='http://127.0.0.1:'+str(control.server_port)
                        for s in servers:threading.Thread(target=s.serve_forever,daemon=True).start()
                    else:store.mission=mission;store.manifest['world']=mission['worldName'].lower()
                    sync_cached_mission(store,mission,studio,lambda m:print(m,flush=True))
                    if os.environ.get('WOG_PLANNER_NO_BROWSER')!='1':webbrowser.open(store.viewer_origin)
                    print('Открыта миссия: '+mission['name']+'\n'+store.viewer_origin,flush=True)
                elif c.get('upgrade'):
                    try:
                        if not store:raise ValueError('Сначала откройте миссию')
                        prepare_mission(store,store.mission,c['upgrade'],c.get('quality','medium'),studio,lambda m:print(m,flush=True))
                        if c.get('upgradeWorld'):
                            studio.upgrade(store,c['upgrade'],c.get('quality','medium'),lambda m:print(m,flush=True))
                        print('Готово. Обновите вкладку планировщика в браузере (F5).',flush=True)
                    finally:print('@@done',flush=True)
                elif c.get('restore') and store:
                    folder=store.root/'overrides'
                    if folder.exists():folder.rename(folder.with_name('overrides-backup-'+str(time.time_ns())))
                    print('Восстановлены исходные модели.',flush=True)
            except Exception as e:print('Ошибка: '+str(e),flush=True)
    finally:
        SAT_BRIDGE.close()
        for s in servers:s.shutdown()
        process.terminate()

if __name__=='__main__':main()
