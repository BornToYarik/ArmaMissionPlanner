"""Native satellite placement, using the same RVMAT transforms as WOG Replay.

PAA filenames are not a world grid: Altis spans several folders, and ocean
materials can reuse one texture. Never stretch a partial filename grid.
"""
import math
import re
from pathlib import Path
from configs import entries, read, rap, text_sqm

LAYOUT_VERSION = 'rvmat-1'

def native_layout(index, world):
    wrp = world.get('wrp', '').lower().replace('/', '\\')
    size = float(world.get('worldSize') or 0)
    if '\\' not in wrp or size <= 0:
        return None
    prefix = wrp.rsplit('\\', 1)[0] + '\\'
    # Older cached indexes omitted RVMAT. Upgrade only this world's archives,
    # without rescanning the installation or touching installed game files.
    materials = {k:v for k,v in index.items() if k.startswith(prefix) and k.endswith('.rvmat')}
    if not materials:
        archives = {v['archive'] for k,v in index.items() if k.startswith(prefix)}
        for archive in sorted(archives):
            materials.update({k:v for k,v in entries(Path(archive)).items()
                              if k.startswith(prefix) and k.endswith('.rvmat')})
    tiles = {}
    for key, entry in sorted(materials.items()):
        match = re.search(r'\\p_(\d+)[-_](\d+)', key)
        if not match:
            continue
        xy = tuple(map(int, match.groups()))
        if xy in tiles:
            continue
        raw = read(entry)
        data = rap(raw) if raw.startswith(b'\x00raP') else text_sqm(raw, config=True)
        texture = str(data.get('Stage0', {}).get('texture', '')).lower().replace('/', '\\').lstrip('\\')
        if texture not in index and texture.endswith(('.png', '.tga')):
            texture = texture[:-4]+'.paa'
        transform = data.get('TexGen3', {}).get('uvTransform')
        if transform and texture in index and transform.get('aside', [0])[0]:
            tiles[xy] = (texture, transform)
    if (0, 0) not in tiles:
        return None
    base = tiles[(0, 0)][1]
    tile_world = 1 / base['aside'][0]
    border = base['pos'][0] * tile_world
    step = tile_world - 2 * border
    if not 0 < step <= size * 2 or not 0 <= border < tile_world / 2:
        return None
    placements = []
    for xy, (texture, tr) in sorted(tiles.items()):
        tw = 1 / tr['aside'][0]
        left = -tr['pos'][0] * tw + border
        top = size - tr['pos'][1] * tw + border
        rect = [max(0, left), max(0, top), min(size, left+step), min(size, top+step)]
        if rect[2] <= rect[0] or rect[3] <= rect[1]:
            continue
        src = [(border+rect[0]-left)/tw, (border+rect[1]-top)/tw,
               (border+rect[2]-left)/tw, (border+rect[3]-top)/tw]
        if not all(math.isfinite(v) for v in rect+src):
            return None
        placements.append({'texture':texture, 'dest':[v/size for v in rect], 'src':src})
    return {'tiles':{p['texture']:index[p['texture']] for p in placements},
            'placements':placements, 'version':LAYOUT_VERSION}
