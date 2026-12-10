"""Read-only installed addon inspection. No SQF is executed or game file edited."""
import copy, csv, hashlib, io, json, math, os, shutil, struct
import xml.etree.ElementTree as ET
from pathlib import Path
from vendor.mission_parser import rap, text_sqm, InvalidMission

CONFIG_SCHEMA=14
LOCATIONS_SCHEMA=2
PLANNING_MODEL_VERSION=3
QUALITY_RANK={'low':1,'medium':2,'high':3}
IGNORED_PBO_PREFIXES=('better_ti_','bti0','jsrs_','jsrs2025_','blastcore')
IGNORED_MODEL_PREFIXES=('better_ti_','bti0')
TEMPLATE_BASE_WORLDS={'default','caworld','utes','utes_base','stratis','stratis_base','altis','altis_base','tanoa','malden','enoch'}

def entries(path):
    with path.open('rb') as f:
        def z():
            value=bytearray()
            while True:
                b=f.read(1)
                if not b or len(value)>8192: raise ValueError('Invalid PBO')
                if b==b'\0':
                    try: return value.decode('utf8',errors='strict')
                    except UnicodeDecodeError: return value.decode('cp1251',errors='replace')
                value.extend(b)
        rows=[];props={}
        for _ in range(200000):
            name=z();raw_h=f.read(20)
            if len(raw_h)<20: raise ValueError('Truncated PBO header')
            h=struct.unpack('<5I',raw_h)
            if not name and h[0]==0x56657273:
                while (key:=z()):props[key]=z()
                continue
            if not name:break
            rows.append((name,h))
        offset=f.tell();prefix=props.get('prefix',path.stem).strip('\\/').replace('/','\\').lower();out={}
        for name,h in rows:
            key=(prefix+'\\'+name.replace('/','\\')).strip('\\').lower()
            if Path(name).suffix.lower() in ('.bin','.cpp','.hpp','.h','.p3d','.paa','.pac','.rtm','.xml','.csv','.wrp','.rvmat'):
                out[key]={'archive':str(path),'offset':offset,'size':h[4],'method':h[0],'rawSize':h[1]}
            offset+=h[4]
        return out

def read(entry,max_bytes=64*1024*1024):
    if max(entry['size'],entry['rawSize'])>max_bytes:raise ValueError('Config too large')
    with open(entry['archive'],'rb') as f:f.seek(entry['offset']);data=f.read(entry['size'])
    if not entry['method']:return data
    if entry['method']!=0x43707273:raise ValueError('Unknown compression')
    out=bytearray();q=0
    while len(out)<entry['rawSize']:
        flags=data[q];q+=1
        for bit in range(8):
            if len(out)>=entry['rawSize']:break
            if flags&(1<<bit):out.append(data[q]);q+=1
            else:
                a,b=data[q:q+2];q+=2;distance=a+((b&240)<<4);length=(b&15)+3
                if not distance or len(out)+length>entry['rawSize']:raise ValueError('Invalid LZSS')
                for _ in range(length):
                    i=len(out)-distance;out.append(out[i] if i>=0 else 32)
    if q+4!=len(data) or sum(out)&0xffffffff!=struct.unpack_from('<I',data,q)[0]:raise ValueError('Invalid checksum')
    return bytes(out)

WRP_MAPINFO_SIZES={
    0:16,1:16,2:16,10:16,11:16,12:16,14:16,15:16,16:16,22:16,23:16,26:16,27:16,30:16,40:16,
    3:44,4:44,8:44,9:44,13:44,17:44,18:44,19:44,20:44,21:44,28:44,29:44,36:44,37:44,38:44,39:44,
    5:28,6:36,7:40,24:40,25:28,31:40,32:40,33:28,34:24,35:33,41:28,42:28,43:28,44:36,
}
WRP_POI_ICONS={
    8:('loc_church','Церковь'),9:('loc_chapel','Часовня'),10:('loc_cross','Крест'),
    12:('loc_bunker','Бункер'),13:('loc_fortress','Укрепление'),14:('loc_fountain','Источник'),
    15:('loc_viewtower','Вышка'),16:('loc_lighthouse','Маяк'),17:('loc_quay','Причал'),
    18:('loc_fuelstation','АЗС'),19:('loc_hospital','Госпиталь'),23:('loc_busstop','Остановка'),
    26:('loc_transmitter','Радиовышка'),27:('loc_stack','Труба'),28:('loc_ruin','Руины'),
    29:('loc_tourism','Ориентир'),30:('loc_watertower','Водонапорная башня'),
    36:('loc_powersolar','СЭС'),37:('loc_powerwave','Электростанция'),38:('loc_powerwind','Ветряк'),
    39:('loc_power','Подстанция'),
}

def parse_wrp_symbols(entry,world_size=None):
    blob=read(entry,max_bytes=512*1024*1024)
    if len(blob)<128 or blob[:4]!=b'OPRW':return []
    zpos=blob.rfind(b'\x00'*60)
    if zpos<0:return []
    pos=zpos+60
    while pos+60<=len(blob) and struct.unpack_from('<I',blob,pos+56)[0]==2:
        pos+=60
    raw_pois=[]
    limit=(world_size or 65536)+512
    while pos+4<=len(blob):
        t=struct.unpack_from('<I',blob,pos)[0]
        sz=WRP_MAPINFO_SIZES.get(t)
        if not sz or pos+sz>len(blob):break
        # Self-heal for 16B vs 44B MapInfo variants across Arma 2 / Arma 3 OPRW versions
        if sz in (16,44) and pos+sz<len(blob):
            nt=struct.unpack_from('<I',blob,pos+sz)[0]
            if nt not in WRP_MAPINFO_SIZES:
                alt=44 if sz==16 else 16
                if pos+alt<=len(blob) and (pos+alt==len(blob) or struct.unpack_from('<I',blob,pos+alt)[0] in WRP_MAPINFO_SIZES):
                    sz=alt
        poi=WRP_POI_ICONS.get(t)
        if poi:
            if sz==16:
                _,_,px,py=struct.unpack_from('<2I2f',blob,pos)
            elif sz==44:
                c=struct.unpack_from('<8f',blob,pos+8)
                px=(c[0]+c[2]+c[4]+c[6])*0.25
                py=(c[1]+c[3]+c[5]+c[7])*0.25
            else:
                px=py=float('nan')
            if math.isfinite(px) and math.isfinite(py) and -256<=px<=limit and -256<=py<=limit:
                raw_pois.append((poi[0],poi[1],round(px,1),round(py,1)))
        pos+=sz
    # Deduplicate multi-part building clusters (e.g. multiple fuel pumps at one gas station) within 22m
    kept=[];buckets={}
    for icon,label,px,py in raw_pois:
        bx,by=int(px//25),int(py//25)
        dup=False
        for dx in (-1,0,1):
            for dy in (-1,0,1):
                for ox,oy in buckets.get((icon,bx+dx,by+dy),()):
                    if math.hypot(px-ox,py-oy)<22.0:dup=True;break
                if dup:break
            if dup:break
        if not dup:
            buckets.setdefault((icon,bx,by),[]).append((px,py))
            kept.append({'icon':icon,'title':label,'x':px,'y':py})
    return kept

def lower(v):return {k.lower():lower(x) for k,x in v.items()} if isinstance(v,dict) else v

def _num(v):
    if isinstance(v,bool):return None
    if isinstance(v,(int,float)) and math.isfinite(v):return float(v)
    if isinstance(v,str):
        try:
            f=float(v.strip())
            if math.isfinite(f):return f
        except ValueError:pass
    return None

def vehicle_fields(node):
    keys={'__inherit','__external','__delete','model','reversed','maxspeed','transportsoldier','hasdriver','hasgunner','hascommander','proxytype','proxyindex','gunnername','primarygunner','primaryobserver','gunneraction','commanding','dontcreateai','enginepower','peaktorque','braketorque','displayname','ispersonturret','ace_cargo_space','ace_cargo_size','ace_cargo_hascargo','ace_cargo_canload','maximumload','mass'}
    out={k.lower():v for k,v in node.items() if k.lower() in keys}
    raw_model=out.get('model')
    if isinstance(raw_model,str) and raw_model.replace('/','\\').lstrip('\\').lower().startswith(IGNORED_MODEL_PREFIXES):
        out.pop('model',None)
    turrets=next((v for k,v in node.items() if k.lower()=='turrets'),None)
    if isinstance(turrets,dict):out['turrets']={k.lower():vehicle_fields(v) if isinstance(v,dict) else v for k,v in turrets.items()}
    return out

def weapon_fields(node):
    keys={'__inherit','__external','__delete','mass','displayname'}
    out={k.lower():v for k,v in node.items() if k.lower() in keys}
    for sub_name,sub_keys in (('iteminfo',{'__inherit','__external','__delete','mass','containerclass'}),('weaponslotsinfo',{'__inherit','__external','__delete','mass'})):
        sub=next((v for k,v in node.items() if k.lower()==sub_name),None)
        if isinstance(sub,dict):
            out[sub_name]={k.lower():v for k,v in sub.items() if k.lower() in sub_keys}
    return out

def magazine_fields(node):
    keys={'__inherit','__external','__delete','mass','displayname'}
    return {k.lower():v for k,v in node.items() if k.lower() in keys}

def world_fields(node):
    keys={'__inherit','__external','__delete','worldsize','mapsize','description','worldname'}
    out={k.lower():v for k,v in node.items() if k.lower() in keys}
    names=next((v for k,v in node.items() if k.lower()=='names'),None)
    if isinstance(names,dict):
        loc_keys={'__inherit','__external','__delete','name','position','type','radiusa','radiusb','angle'}
        out['names']={k.lower():({lk.lower():lv for lk,lv in v.items() if lk.lower() in loc_keys} if isinstance(v,dict) else v) for k,v in names.items()}
    return out

def merge(a,b):
    out=copy.deepcopy(a)
    for k,v in b.items():
        if isinstance(v,dict) and v.get('__delete'):out.pop(k,None)
        elif isinstance(v,dict) and v.get('__external'):continue
        elif isinstance(v,dict) and isinstance(out.get(k),dict):
            out[k]=copy.deepcopy(v) if v=={'__inherit':''} else merge(out[k],v)
        elif k!='__inherit' or v:out[k]=copy.deepcopy(v)
    return out

def turret_seats(node):
    # Base Vehicle/NewTurret declarations are templates, not occupied positions.
    # Keep configured FFV and commander positions, including nested turrets.
    total=0
    for key,seat in node.items():
        if key.startswith('__') or not isinstance(seat,dict):continue
        if seat.get('__external') or seat.get('__delete'):continue
        usable=any(k in seat for k in ('gunneraction','proxyindex','proxytype','gunnername'))
        total+=int(usable and seat.get('hasgunner',1)>0)+turret_seats(seat.get('turrets',{}))
    return total

def stringtable(raw):
    try: text=raw.decode('utf-8-sig',errors='strict')
    except UnicodeDecodeError: text=raw.decode('cp1251',errors='replace')
    root=ET.fromstring(text);out={}
    for key in root.iter('Key'):
        ident=key.get('ID','').lower()
        if not ident:continue
        values={child.tag.lower():''.join(child.itertext()).strip() for child in key}
        original=values.get('english') or values.get('original')
        out[ident]={'en':original,'ru':values.get('russian') or original}
    return out

def stringtable_csv(raw):
    try: text=raw.decode('utf-8-sig',errors='strict')
    except UnicodeDecodeError: text=raw.decode('cp1251',errors='replace')
    out={};en_idx=1;ru_idx=None
    for row in csv.reader(io.StringIO(text)):
        if not row:continue
        first=row[0].strip().lstrip('\ufeff')
        if not first or first.startswith('//'):continue
        if first.lower()=='language':
            langs=[c.strip().strip('"').lower() for c in row]
            for idx,l in enumerate(langs):
                if l in ('english','original') and idx>0:en_idx=idx
                elif l=='russian':ru_idx=idx
            continue
        ident=first.strip('"').lower()
        if not ident.startswith('str_'):continue
        en=row[en_idx].strip() if en_idx<len(row) else (row[1].strip() if len(row)>1 else '')
        ru=(row[ru_idx].strip() if (ru_idx is not None and ru_idx<len(row)) else '') or en
        if en or ru:out[ident]={'en':en or ru,'ru':ru or en}
    return out

def resolve_names(value,strings):
    if not isinstance(value,str):return {}
    s=value.strip()
    if not s.startswith('$'):return {'ru':s,'en':s}
    return strings.get(s.lstrip('$').lower(),{})

def discover_pbos(folders):
    paths=[];seen=set();visited_dirs=set()
    for folder in folders:
        root=Path(folder)
        if not root.exists():continue
        found=[]
        for dirpath,dirnames,filenames in os.walk(root,followlinks=True):
            real_dir=os.path.realpath(dirpath).lower()
            if real_dir in visited_dirs:
                dirnames[:]=[]
                continue
            visited_dirs.add(real_dir)
            dirnames.sort(key=str.lower)
            for fn in sorted(filenames,key=str.lower):
                fn_low=fn.lower()
                if fn_low.endswith('.pbo') and not fn_low.startswith(IGNORED_PBO_PREFIXES):
                    found.append(Path(dirpath)/fn)
        for p in found:
            rp=Path(os.path.realpath(p))
            key=str(rp).lower()
            if key not in seen:
                seen.add(key);paths.append(rp)
    return paths

def _build_class_table(ordered,section):
    classes={}
    for a in ordered:
        for name,body in a['config'].get(section,{}).items():
            if isinstance(body,dict):
                if body.get('__delete'):classes.pop(name,None);continue
                if body.get('__external'):continue
                body=copy.deepcopy(body)
                if str(body.get('__inherit','')).lower()==name:body.pop('__inherit',None)
                classes[name]=merge(classes.get(name,{}),body)
    memo={}
    def resolve(name,visiting=None):
        name=name.lower()
        if name in memo:return memo[name]
        visiting=set(visiting or ())
        if name in visiting:return {}
        visiting.add(name);own=classes.get(name,{})
        base=resolve(own.get('__inherit',''),visiting) if own.get('__inherit') else {}
        memo[name]=merge(base,own);return memo[name]
    return classes,resolve

def _build_world_table(ordered):
    classes={}
    for a in ordered:
        for name,body in a['config'].get('cfgworlds',{}).items():
            if isinstance(body,dict):
                if body.get('__delete'):classes.pop(name,None);continue
                if body.get('__external'):continue
                body=copy.deepcopy(body)
                if str(body.get('__inherit','')).lower()==name:body.pop('__inherit',None)
                classes[name]=merge(classes.get(name,{}),body)
    memo={}
    def resolve(name,visiting=None):
        name=name.lower()
        if name in memo:return memo[name]
        visiting=set(visiting or ())
        if name in visiting:return {}
        visiting.add(name);own=classes.get(name,{})
        parent_name=str(own.get('__inherit','')).lower()
        base=resolve(parent_name,visiting) if parent_name else {}
        # Never merge parent island Names (e.g. Altis Greek cities) into a derived modded world!
        base_for_merge=copy.deepcopy(base)
        if 'names' in own:
            base_for_merge.pop('names',None)
        elif 'names' in base_for_merge:
            own_wrp=str(own.get('worldname','')).replace('/','\\').strip('\\').lower()
            base_wrp=str(base.get('worldname','')).replace('/','\\').strip('\\').lower()
            same_family=parent_name and (name.startswith(parent_name) or parent_name.startswith(name) or (own_wrp and own_wrp==base_wrp))
            if parent_name in TEMPLATE_BASE_WORLDS and not same_family:
                base_for_merge.pop('names',None)
            elif own_wrp and base_wrp and own_wrp!=base_wrp and not same_family:
                base_for_merge.pop('names',None)
        memo[name]=merge(base_for_merge,own);return memo[name]
    return classes,resolve

def scan(folders,cache,log):
    paths=discover_pbos(folders)
    signature=hashlib.sha256(json.dumps([(str(p),p.stat().st_size,p.stat().st_mtime_ns) for p in paths]).encode()).hexdigest()
    saved=cache/'config-index.json'
    inv_saved=cache/'inventory.json'
    if saved.exists() and inv_saved.exists():
        try:
            d=json.loads(saved.read_text('utf8'))
            if d.get('signature')==signature and d.get('schema')==CONFIG_SCHEMA:
                log('Индекс конфигов загружен из кэша (повторное чтение PBO не требуется).')
                return d
        except (OSError,ValueError):pass
    index={};addons=[];errors=[];strings={}
    for i,p in enumerate(paths):
        try:
            contents=entries(p);index.update(contents)
            for name,e in contents.items():
                if name.endswith('stringtable.xml'):
                    try:strings.update(stringtable(read(e)))
                    except (ET.ParseError,ValueError):pass
                elif name.endswith('stringtable.csv'):
                    try:strings.update(stringtable_csv(read(e)))
                    except (csv.Error,ValueError):pass
                if not name.endswith(('\\config.bin','\\config.cpp')):continue
                if name.endswith('.cpp') and name[:-4]+'.bin' in contents:continue
                blob=read(e)
                if name.endswith('.bin') or blob.startswith(b'\0raP'):
                    full=rap(blob,config=True)
                else:
                    base_dir=name.rsplit('\\',1)[0] if '\\' in name else ''
                    def _inc(rel,_c=contents,_b=base_dir):
                        cand=(_b+'\\'+rel.replace('/','\\').lstrip('\\')).strip('\\').lower()
                        ie=_c.get(cand) or _c.get(rel.replace('/','\\').strip('\\').lower())
                        if not ie:return None
                        raw_inc=read(ie)
                        try:return raw_inc.decode('utf-8-sig',errors='strict')
                        except UnicodeDecodeError:return raw_inc.decode('cp1251',errors='replace')
                    full=text_sqm(blob,config=True,include=_inc)
                patches=lower(next((v for k,v in full.items() if k.lower()=='cfgpatches'),{}))
                vehicles=next((v for k,v in full.items() if k.lower()=='cfgvehicles'),{})
                weapons=next((v for k,v in full.items() if k.lower()=='cfgweapons'),{})
                magazines=next((v for k,v in full.items() if k.lower()=='cfgmagazines'),{})
                worlds=next((v for k,v in full.items() if k.lower()=='cfgworlds'),{})
                config={
                    'cfgvehicles':{k.lower():vehicle_fields(v) for k,v in vehicles.items() if isinstance(v,dict)},
                    'cfgweapons':{k.lower():weapon_fields(v) for k,v in weapons.items() if isinstance(v,dict)},
                    'cfgmagazines':{k.lower():magazine_fields(v) for k,v in magazines.items() if isinstance(v,dict)},
                    'cfgworlds':{k.lower():world_fields(v) for k,v in worlds.items() if isinstance(v,dict)},
                }
                req=[]
                for v in patches.values():
                    if isinstance(v,dict):
                        ra=v.get('requiredaddons',[])
                        if isinstance(ra,list):req.extend(str(r).lower() for r in ra)
                addons.append({'path':str(p),'config':config,'patches':set(patches),'requires':set(req)})
                del full,vehicles,weapons,magazines,worlds
        except (OSError,ValueError,IndexError,struct.error,InvalidMission) as e:errors.append({'file':p.name,'error':str(e)})
        if i%100==0:log(f'Конфиги и модели: {i+1}/{len(paths)} архивов')
    ordered=[];done=set();todo=addons[:];known=set().union(*(a['patches'] for a in addons)) if addons else set()
    while todo:
        ready=[a for a in todo if not((a['requires']&known)-done-a['patches'])]
        if not ready:
            errors.append({'error':'Цикл зависимостей конфигов; сохранён порядок выбранных папок'});ready=todo[:1]
        ready_ids={id(a) for a in ready}
        for a in ready:ordered.append(a);done.update(a['patches'])
        todo=[a for a in todo if id(a) not in ready_ids]

    classes,resolve=_build_class_table(ordered,'cfgvehicles')
    weap_classes,resolve_weap=_build_class_table(ordered,'cfgweapons')
    mag_classes,resolve_mag=_build_class_table(ordered,'cfgmagazines')
    world_classes,resolve_world=_build_world_table(ordered)

    def lineage(name):
        out=[]
        while name and name not in out:
            out.append(name);name=classes.get(name,{}).get('__inherit','').lower()
        return out

    refs={}
    inv_map={}
    for name in classes:
        c=resolve(name);ancestors=lineage(name);model=str(c.get('model','')).replace('/','\\').strip('\\').lower()
        if model and not model.endswith('.p3d'):model+='.p3d'
        kind='foot' if 'man' in ancestors else 'tracked' if 'tank' in ancestors else 'air' if 'air' in ancestors else 'water' if 'ship' in ancestors else 'wheeled' if 'landvehicle' in ancestors and 'staticweapon' not in ancestors else 'static'
        cargo=_num(c.get('transportsoldier'));driver=_num(c.get('hasdriver'));seats=None
        cargo_val=0.0 if cargo is None else cargo
        driver_val=1.0 if driver is None else driver
        if kind!='foot' and ('landvehicle' in ancestors or 'air' in ancestors or 'ship' in ancestors):
            seats=max(0,int(cargo_val))+int(driver_val>0)+turret_seats(c.get('turrets',{}))
        ace_space=_num(c.get('ace_cargo_space'))
        ace_size=_num(c.get('ace_cargo_size'))
        max_load=_num(c.get('maximumload'))
        mass_val=_num(c.get('mass'))
        rev_num=_num(c.get('reversed'))
        if rev_num is not None:
            rev_flag=1 if int(rev_num)!=0 else 0
        else:
            # Arma 3 Dta\bin.pbo defaults: All (reversed=1) -> AllVehicles & Bag_Base (1); Static & Thing (0)
            rev_flag=1 if ('bag_base' in ancestors or 'allvehicles' in ancestors or kind!='static' or 'staticweapon' in ancestors) else 0
        refs[name]={
            'sourceModel':model,
            'reversed':rev_flag,
            'mobility':kind,
            'gameplay':kind!='static' or 'staticweapon' in ancestors,
            'maxSpeed':_num(c.get('maxspeed')),
            'capacity':seats,
            'seatConfig':{k:c[k] for k in ['hasdriver','hasgunner','hascommander','transportsoldier','turrets'] if k in c},
            'displayName':c.get('displayname'),
            'displayNames':resolve_names(c.get('displayname'),strings),
            'cargoSpace':ace_space,
            'cargoSize':ace_size,
            'cargoEnabled':(_num(c.get('ace_cargo_hascargo')) or 1)>0,
            'cargoLoadable':(_num(c.get('ace_cargo_canload')) or 1)>0,
            'maximumLoad':max_load,
            'enginePower':_num(c.get('enginepower')),
            'peakTorque':_num(c.get('peaktorque')),
            'brakeTorque':_num(c.get('braketorque')),
            'source':'installed-addon-config',
            'configSignature':signature
        }
        m_out=round(mass_val,2) if (mass_val is not None and mass_val>0) else 0
        ml_out=round(max_load,2) if (max_load is not None and max_load>0) else 0
        ac_out=round(ace_space,2) if (ace_space is not None and ace_space>0) else 0
        is_bag_or_box=any(a in ancestors for a in ('bag_base','parachutebase','reammobox','reammobox_f')) or ('maximumload' in c and kind!='foot')
        explicit_zero=int(ml_out==0 and is_bag_or_box and max_load is not None and max_load==0)
        if m_out>0 or ml_out>0 or ac_out>0 or explicit_zero:
            inv_map[name]=[name,m_out,ml_out,ac_out]+([1] if explicit_zero else [])

    for name in weap_classes:
        w=resolve_weap(name)
        ii=w.get('iteminfo') if isinstance(w.get('iteminfo'),dict) else {}
        wsi=w.get('weaponslotsinfo') if isinstance(w.get('weaponslotsinfo'),dict) else {}
        if not wsi.get('mass') and wsi.get('__inherit'):
            wsi=merge(resolve_weap(str(wsi['__inherit'])),wsi)
        if (not ii.get('mass') or not ii.get('containerclass')) and ii.get('__inherit'):
            ii=merge(resolve_weap(str(ii['__inherit'])),ii)
        mass_val=_num(wsi.get('mass'))
        if mass_val is None or mass_val<=0:mass_val=_num(ii.get('mass'))
        if mass_val is None or mass_val<=0:mass_val=_num(w.get('mass'))
        max_load=None;has_cont=False
        cont=ii.get('containerclass')
        if isinstance(cont,str) and cont.strip():
            has_cont=True
            cc=resolve(cont.strip().lower())
            max_load=_num(cc.get('maximumload'))
            if max_load is None and cont.strip().lower().startswith('supply'):
                digits=''.join(ch for ch in cont if ch.isdigit())
                if digits:max_load=float(digits)
        m_out=round(mass_val,2) if (mass_val is not None and mass_val>0) else 0
        ml_out=round(max_load,2) if (max_load is not None and max_load>0) else 0
        explicit_zero=int(has_cont and ml_out==0 and max_load is not None and max_load==0)
        if m_out>0 or ml_out>0 or explicit_zero:
            prev=inv_map.get(name,[name,0,0,0])
            row=[name,m_out or prev[1],ml_out or prev[2],prev[3]]
            if explicit_zero and row[2]==0:row.append(1)
            inv_map[name]=row

    for name in mag_classes:
        m=resolve_mag(name)
        mass_val=_num(m.get('mass'))
        if mass_val is not None and mass_val>0:
            prev=inv_map.get(name,[name,0,0,0])
            inv_map[name]=[name,round(mass_val,2),prev[2],prev[3]]

    import re as _re
    sat_re=_re.compile(r'^(.*\\s_)(\d+)_(\d+)(_lco\.pa[ac])$')
    sat_grids={}
    for ikey in index:
        if '_lco.pa' not in ikey:continue
        m=sat_re.match(ikey)
        if not m:continue
        pref,xs,ys,suf=m.group(1),m.group(2),m.group(3),m.group(4)
        g=sat_grids.get(pref)
        xi,yi=int(xs),int(ys)
        if g is None:
            sat_grids[pref]={'prefix':pref,'suffix':suf,'digits':len(xs),'maxX':xi,'maxY':yi,'count':1}
        else:
            if xi>g['maxX']:g['maxX']=xi
            if yi>g['maxY']:g['maxY']=yi
            g['count']+=1

    def _match_sat_grid(wname,wrp_path):
        wrp_root=wrp_path.rsplit('\\',1)[0]+'\\' if '\\' in wrp_path else ''
        best=None;best_score=-1
        for pref,g in sat_grids.items():
            if g['count']<4:continue
            pl=pref.lower()
            parts=pl.split('\\')
            score=0
            if wname in parts:score=100
            elif wrp_root and pl.startswith(wrp_root):score=90
            elif f'map_{wname}_' in pl or f'\\{wname}_' in pl or pl.startswith(f'{wname}_'):score=80
            elif wname in pl:score=60
            if score>best_score:
                best_score=score;best=g
        if best_score<=0 or not best:return None
        return {'prefix':best['prefix'],'suffix':best['suffix'],'digits':best['digits'],'gridX':best['maxX']+1,'gridY':best['maxY']+1}

    worlds_meta={}
    skip_worlds={'default','caworld','utes_base','stratis_base','altis_base'}
    for wname in world_classes:
        if wname in skip_worlds:continue
        wc=resolve_world(wname)
        names_dict=wc.get('names') if isinstance(wc.get('names'),dict) else {}
        wrp_path=str(wc.get('worldname','')).replace('/','\\').strip('\\').lower()
        if wrp_path and not wrp_path.endswith('.wrp'):wrp_path+='.wrp'
        wsize=_num(wc.get('worldsize')) or _num(wc.get('mapsize'))
        locs=[]
        for lk,lv in names_dict.items():
            if lk.startswith('__') or not isinstance(lv,dict) or lv.get('__delete') or lv.get('__external'):continue
            pos=lv.get('position')
            if not isinstance(pos,list) or len(pos)<2:continue
            px,py=_num(pos[0]),_num(pos[1])
            if px is None or py is None:continue
            if wsize and wsize>=512 and (px<-512 or py<-512 or px>wsize+512 or py>wsize+512):continue
            raw_title=lv.get('name','')
            resolved=resolve_names(raw_title,strings) if isinstance(raw_title,str) else {}
            title=resolved.get('ru') or resolved.get('en') or (raw_title if isinstance(raw_title,str) and not raw_title.startswith('$') else '')
            ltype=str(lv.get('type','')).strip()
            if not title and not ltype:continue
            locs.append({
                'id':lk,
                'name':title,
                'nameEn':resolved.get('en') or title,
                'type':ltype or 'NameLocal',
                'x':round(px,1),
                'y':round(py,1),
                'radiusA':round(_num(lv.get('radiusa')) or 100.0,1),
                'radiusB':round(_num(lv.get('radiusb')) or 100.0,1),
            })
        sat_info=_match_sat_grid(wname,wrp_path)
        if locs or wrp_path in index or sat_info or (wsize and wsize>=512):
            desc=wc.get('description','')
            rdesc=resolve_names(desc,strings) if isinstance(desc,str) else {}
            worlds_meta[wname]={
                'worldName':wname,
                'title':rdesc.get('ru') or rdesc.get('en') or (desc if isinstance(desc,str) else wname),
                'worldSize':int(wsize) if wsize else None,
                'wrp':wrp_path if wrp_path in index else '',
                'satLayers':sat_info,
                'names':locs,
            }

    cache.mkdir(parents=True,exist_ok=True)
    inv_rows=[inv_map[k] for k in sorted(inv_map)]
    inv_saved.write_text(json.dumps(inv_rows,separators=(',',':')),encoding='utf8')
    out={'schema':CONFIG_SCHEMA,'signature':signature,'classes':refs,'worlds':worlds_meta,'index':index,'errors':errors}
    saved.write_text(json.dumps(out,separators=(',',':')),encoding='utf8')
    return out

def _model_id(source,ref):
    unrev=(ref.get('reversed',1)==0)
    return hashlib.sha1((source+(':r0' if unrev else ':r1')).encode()).hexdigest()[:16],unrev

def _ensure_world_map_dumps(store,mission,data):
    wkey=str(mission.get('worldName','')).strip().lower()
    index=data.get('index') or {}
    wmeta=(data.get('worlds') or {}).get(wkey)
    if not wmeta:return
    loc_dir=store.root/'maps'/wkey;loc_dir.mkdir(parents=True,exist_ok=True)
    loc_file=loc_dir/'locations.json'
    need_loc=not loc_file.exists()
    if not need_loc:
        try:need_loc=json.loads(loc_file.read_text('utf8')).get('schema')!=LOCATIONS_SCHEMA
        except (OSError,ValueError):need_loc=True
    if need_loc:
        wrp_key=wmeta.get('wrp') or ''
        symbols=[]
        if wrp_key and wrp_key in index and Path(index[wrp_key].get('archive','')).is_file():
            try:symbols=parse_wrp_symbols(index[wrp_key],wmeta.get('worldSize'))
            except (OSError,ValueError,struct.error):symbols=[]
        loc_file.write_text(json.dumps({'schema':LOCATIONS_SCHEMA,'worldName':wkey,'title':wmeta.get('title') or wkey,'worldSize':wmeta.get('worldSize'),'names':wmeta.get('names',[]),'symbols':symbols},ensure_ascii=False,separators=(',',':')),encoding='utf8')
    map_cfg=loc_dir/'map.json'
    has_sat=bool(wmeta.get('satLayers'))
    if wmeta.get('worldSize'):
        ws=int(wmeta['worldSize'])
        existing={}
        if map_cfg.exists():
            try:existing=json.loads(map_cfg.read_text('utf8'))
            except (OSError,ValueError):existing={}
        if not existing or existing.get('dumpedFromArma'):
            sat_grid=max((wmeta.get('satLayers') or {}).get('gridX',0),1)
            max_z=7 if (has_sat and sat_grid>=48) or ws>=20480 else 6
            map_cfg.write_text(json.dumps({'name':wmeta.get('title') or wkey,'worldName':wkey,'worldSize':ws,'imageSize':ws,'multiplier':1,'maxZoom':max_z,'dumpedFromArma':True,'hasNativeSat':has_sat},ensure_ascii=False,indent=2),encoding='utf8')

def _load_model_cache_manifest(store):
    mp=store.root/'overrides'/'models'/'planning'/'cache-manifest.json'
    if mp.is_file():
        try:
            d=json.loads(mp.read_text('utf8'))
            if isinstance(d,dict) and d.get('version')==PLANNING_MODEL_VERSION and isinstance(d.get('models'),dict):
                return d['models']
        except (OSError,ValueError):pass
    return {}

def _save_model_cache_manifest(store,models_meta):
    mp=store.root/'overrides'/'models'/'planning'/'cache-manifest.json'
    mp.parent.mkdir(parents=True,exist_ok=True)
    mp.write_text(json.dumps({'version':PLANNING_MODEL_VERSION,'models':models_meta},separators=(',',':')),encoding='utf8')

def sync_cached_mission(store,mission,app,log):
    saved=store.root/'config-index.json'
    if not saved.is_file():return None
    try:
        data=json.loads(saved.read_text('utf8'))
        if data.get('schema')!=CONFIG_SCHEMA:return None
    except (OSError,ValueError):return None
    _ensure_world_map_dumps(store,mission,data)
    refs=data.get('classes') or {};index=data.get('index') or {}
    cached_models=_load_model_cache_manifest(store)
    needed={o['vehicleClass'].lower() for o in mission.get('planningScene',[])}
    catalog={'classes':{},'models':{},'parameters':{k:refs[k] for k in needed if k in refs},'configErrors':len(data.get('errors',[]))}
    total_mids=set()
    for key in needed:
        ref=refs.get(key,{});source=ref.get('sourceModel')
        if not source or source not in index:continue
        mid,_=_model_id(source,ref)
        total_mids.add(mid)
        meta=cached_models.get(mid)
        model_file=store.root/'overrides'/'models'/'planning'/(mid+'.json')
        if meta and model_file.is_file():
            catalog['classes'][key]=mid
            catalog['models'][mid]={'file':'models/planning/'+mid+'.json','sourceModel':source,'nativeOrigin':True,'bounds':meta['bounds'],'missingProxies':meta.get('missingProxies',[])}
    prev_cat_path=store.root/'overrides'/'models'/'planning-native-catalog.json'
    if prev_cat_path.is_file():
        try:
            prev_cat=json.loads(prev_cat_path.read_text('utf8'))
            if prev_cat.get('optics'):catalog['optics']=prev_cat['optics']
        except (OSError,ValueError):pass
    try:
        app.write_override(store,'models/planning-native-catalog.json',catalog)
        if total_mids:
            ready_cnt=len(catalog['models'])
            if ready_cnt>=len(total_mids):
                log(f'Кэш сборки подключён: все {ready_cnt} моделей и параметры миссии уже готовы (повторная подготовка не требуется).')
            else:
                log(f'Кэш сборки подключён: готово {ready_cnt}/{len(total_mids)} моделей миссии (остальные {len(total_mids)-ready_cnt} можно догрузить кнопкой «Подготовить»).')
    except Exception:pass
    return catalog

def prepare_mission(store,mission,folders,quality,app,log):
    from vendor.native_assets import native_model,profile
    import subprocess
    free_bytes=shutil.disk_usage(store.root).free
    if free_bytes<512*1024*1024:
        raise OSError(f'Недостаточно свободного места в папке кэша ({free_bytes/(1024**2):.0f} МБ < 512 МБ). Выберите папку кэша на другом диске.')
    data=scan(folders,store.root,log);index=data['index'];refs=data['classes'];work=store.root/'mission-native';work.mkdir(exist_ok=True)
    _ensure_world_map_dumps(store,mission,data)
    cached_models=_load_model_cache_manifest(store)
    req_rank=QUALITY_RANK.get(str(quality),2)
    needed={o['vehicleClass'].lower() for o in mission.get('planningScene',[])}
    catalog={'classes':{},'models':{},'parameters':{k:refs[k] for k in needed if k in refs},'configErrors':len(data['errors'])};jobs=[];sources={};budget,_,texture_size=profile(quality)
    reused=0
    for key in needed:
        ref=refs.get(key,{});source=ref.get('sourceModel')
        if not source or source not in index:continue
        mid,unrev=_model_id(source,ref);catalog['classes'][key]=mid
        if mid in sources:continue
        sources[mid]=source
        meta=cached_models.get(mid)
        existing_file=store.root/'overrides'/'models'/'planning'/(mid+'.json')
        if meta and existing_file.is_file() and QUALITY_RANK.get(meta.get('quality','low'),1)>=req_rank:
            catalog['models'][mid]={'file':'models/planning/'+mid+'.json','sourceModel':source,'nativeOrigin':True,'bounds':meta['bounds'],'missingProxies':meta.get('missingProxies',[])}
            reused+=1
            continue
        jobs.append({'source':source,'unreversed':unrev,'output':str(work/(mid+'.json')),'budget':budget,'textureDirectory':str(store.root/'overrides/models/local-textures'),'textureSize':texture_size})
    export_errors=0
    ip=work/'index.json'
    try:
        if jobs:
            ip.write_text(json.dumps(index),encoding='utf8')
        for start in range(0,len(jobs),12):
            if shutil.disk_usage(store.root).free<256*1024*1024:
                raise OSError('Остановлено: на диске с кэшем осталось менее 256 МБ свободного места.')
            batch=jobs[start:start+12];jp=work/'jobs.json';jp.write_text(json.dumps(batch),encoding='utf8');log(f'Новые объекты миссии из сборки: {start+1}–{min(start+12,len(jobs))}/{len(jobs)} (в кэше уже было: {reused})')
            subprocess.run([str(app.CONVERTER),'--convert',str(ip),str(jp)],check=False,capture_output=True,timeout=900,creationflags=getattr(subprocess,'CREATE_NO_WINDOW',0))
            for job in batch:
                p=Path(job['output']);mid=p.stem
                try:
                    if not p.exists():
                        export_errors+=1
                        continue
                    raw=json.loads(p.read_text('utf8'))
                    # AllVehicles/Bag_Base (reversed=1) use (1,1,1); Static/Thing sandbags, trenches & buildings (reversed=0) use unreversed (-1,1,-1).
                    result=native_model(raw,{'sourceModel':job['source'],'nativeOrigin':(0,0,0),'unreversed':bool(job.get('unreversed'))},environment=False)
                    pos=result['positions']
                    bounds=[[min(pos[a::3]) for a in range(3)],[max(pos[a::3]) for a in range(3)]]
                    result['bounds']=bounds;result['minY']=bounds[0][1];result['exportVersion']=PLANNING_MODEL_VERSION
                    name='models/planning/'+mid+'.json';app.write_override(store,name,result)
                    catalog['models'][mid]={'file':name,'sourceModel':job['source'],'nativeOrigin':True,'bounds':bounds,'missingProxies':raw.get('missingProxies',[])}
                    cached_models[mid]={'quality':str(quality),'bounds':bounds,'missingProxies':raw.get('missingProxies',[])}
                except (OSError,ValueError,KeyError):
                    export_errors+=1
                finally:
                    p.unlink(missing_ok=True);Path(str(p)+'.error').unlink(missing_ok=True)
        _save_model_cache_manifest(store,cached_models)
        prev_optics=None
        prev_cat_path=store.root/'overrides'/'models'/'planning-native-catalog.json'
        if prev_cat_path.is_file():
            try:prev_optics=json.loads(prev_cat_path.read_text('utf8')).get('optics')
            except (OSError,ValueError):prev_optics=None
        if prev_optics:
            catalog['optics']=prev_optics
        else:
            from optics import prepare_optics
            if not ip.is_file():ip.write_text(json.dumps(index),encoding='utf8')
            try: catalog['optics']=prepare_optics(index,work,store,app,log)
            except (OSError,ValueError,subprocess.SubprocessError) as e: log('Оптика пока недоступна: '+str(e))
    finally:
        ip.unlink(missing_ok=True);(work/'jobs.json').unlink(missing_ok=True)
    app.write_override(store,'models/planning-native-catalog.json',catalog)
    log(f'Готово: {len(catalog["models"])} моделей миссии (из кэша: {reused}, пропущено: {export_errors}), {len(catalog["parameters"])} классов с параметрами. Ошибок чтения конфигов: {len(data["errors"])}.')
    return catalog
