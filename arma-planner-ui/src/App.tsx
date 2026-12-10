import nativeMarkers from '../public/planner/marker-native.json';
import {markerAssets} from '../public/planner/wog/marker-catalog.js';
import {compassBearing,formatAzimuth,formatDistance} from '../public/planner/interactions.mjs';
import SwtMarkerEditor from './SwtMarkerEditor';
import Planning2D from './Planning2D';
import type {PlannerCommand,PlannerSnapshot,PlannerSaved3DState,RangeCircle} from './planning-sync';
import Planning3D from './Planning3D';
import React, { useState, useEffect, useRef, useMemo } from 'react';
import L from 'leaflet';
import { toPng } from 'html-to-image';
import 'leaflet/dist/leaflet.css';
import type {
  MissionInfo, SquadUnit, MissionVehicle
} from './types';
import {
  Upload, Users, Map as MapIcon, FileText, Shield, Truck,
  Download, Copy, Eye, ChevronDown, ChevronRight, Trash2, Crosshair,
  CheckCircle2, AlertTriangle, XCircle
} from 'lucide-react';

// Компонент умной загрузки PNG-иконки класса из твоей выгрузки (с тихим скрытием, если иконки нет)
const ClassIcon: React.FC<{ classNameStr?: string; size?: string }> = ({
                                                                         classNameStr,
                                                                         size = 'h-6 w-auto max-w-[44px]',
                                                                       }) => {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [classNameStr]);

  if (!classNameStr || failed) return null;

  return (
      <img
          src={`/api/assets/icon/${encodeURIComponent(classNameStr)}`}
          alt={classNameStr}
          onError={() => setFailed(true)}
          className={`${size} object-contain shrink-0 drop-shadow`}
          loading="lazy"
      />
  );
};

// Полная палитра цветов SWT Markers (27 цветов 0..26 из CfgMarkerColors дампа Arma 3)
export interface SwtColorDef {
  swtIdx: number;
  armaClass: string;
  name: string;
  hex: string;
}

const DEFAULT_SWT_COLORS: SwtColorDef[] = [
  { swtIdx: 0, armaClass: 'Default', name: '00. По умолч. (Default)', hex: '#000000' },
  { swtIdx: 1, armaClass: 'ColorBlack', name: '01. Черный (ColorBlack)', hex: '#000000' },
  { swtIdx: 2, armaClass: 'ColorGrey', name: '02. Серый (ColorGrey)', hex: '#808080' },
  { swtIdx: 3, armaClass: 'ColorRed', name: '03. Красный (ColorRed)', hex: '#e60000' },
  { swtIdx: 4, armaClass: 'ColorBrown', name: '04. Коричневый (ColorBrown)', hex: '#804000' },
  { swtIdx: 5, armaClass: 'ColorOrange', name: '05. Оранжевый (ColorOrange)', hex: '#d96600' },
  { swtIdx: 6, armaClass: 'ColorYellow', name: '06. Желтый (ColorYellow)', hex: '#d9d900' },
  { swtIdx: 7, armaClass: 'ColorKhaki', name: '07. Хаки (ColorKhaki)', hex: '#809966' },
  { swtIdx: 8, armaClass: 'ColorGreen', name: '08. Зеленый (ColorGreen)', hex: '#00cc00' },
  { swtIdx: 9, armaClass: 'ColorBlue', name: '09. Синий (ColorBlue)', hex: '#0000ff' },
  { swtIdx: 10, armaClass: 'ColorPink', name: '10. Розовый (ColorPink)', hex: '#ff4d66' },
  { swtIdx: 11, armaClass: 'ColorWhite', name: '11. Белый (ColorWhite)', hex: '#ffffff' },
  { swtIdx: 12, armaClass: 'ColorWEST', name: '12. BLUFOR (ColorWEST)', hex: '#004d99' },
  { swtIdx: 13, armaClass: 'ColorEAST', name: '13. OPFOR (ColorEAST)', hex: '#800000' },
  { swtIdx: 14, armaClass: 'ColorGUER', name: '14. Независимые (ColorGUER)', hex: '#008000' },
  { swtIdx: 15, armaClass: 'ColorCIV', name: '15. Гражданские (ColorCIV)', hex: '#660080' },
  { swtIdx: 16, armaClass: 'ColorUNKNOWN', name: '16. Неизвестная сторона (ColorUNKNOWN)', hex: '#b39900' },
  { swtIdx: 17, armaClass: 'colorBLUFOR', name: '17. BLUFOR (colorBLUFOR)', hex: '#1d4ed8' },
  { swtIdx: 18, armaClass: 'colorOPFOR', name: '18. OPFOR (colorOPFOR)', hex: '#b91c1c' },
  { swtIdx: 19, armaClass: 'colorIndependent', name: '19. Независимые (colorIndependent)', hex: '#15803d' },
  { swtIdx: 20, armaClass: 'colorCivilian', name: '20. Гражданские (colorCivilian)', hex: '#7e22ce' },
  { swtIdx: 21, armaClass: 'Color1_FD_F', name: '21. Красный (Color1_FD_F)', hex: '#b13339' },
  { swtIdx: 22, armaClass: 'Color2_FD_F', name: '22. Зеленый (Color2_FD_F)', hex: '#adbf83' },
  { swtIdx: 23, armaClass: 'Color3_FD_F', name: '23. Оранжевый (Color3_FD_F)', hex: '#f08231' },
  { swtIdx: 24, armaClass: 'Color4_FD_F', name: '24. Синий (Color4_FD_F)', hex: '#678b9b' },
  { swtIdx: 25, armaClass: 'Color5_FD_F', name: '25. Фиолетовый (Color5_FD_F)', hex: '#b040a7' },
  { swtIdx: 26, armaClass: 'Color6_FD_F', name: '26. Серый (Color6_FD_F)', hex: '#5a595a' },
];

function getSwtColorByIdx(idx: number, colors: SwtColorDef[] = DEFAULT_SWT_COLORS): SwtColorDef {
  return colors.find(c => c.swtIdx === idx) || colors.find(c => c.swtIdx === 12) || DEFAULT_SWT_COLORS[12];
}

function getMissionMarkerColorHex(colorName?: string, colors: SwtColorDef[] = DEFAULT_SWT_COLORS): string {
  if (!colorName) return 'Default';
  const lower = colorName.toLowerCase();
  if (lower === 'default') return 'Default';
  const found = colors.find(c => c.armaClass.toLowerCase() === lower);
  if (found) return found.hex;
  if (lower.includes('red') || lower.includes('east') || lower.includes('opfor')) return '#e60000';
  if (lower.includes('blue') || lower.includes('west') || lower.includes('blufor')) return '#004d99';
  if (lower.includes('green') || lower.includes('guer') || lower.includes('ind')) return '#008000';
  if (lower.includes('yellow') || lower.includes('unknown')) return '#d9d900';
  if (lower.includes('orange')) return '#d96600';
  if (lower.includes('white')) return '#ffffff';
  return '#000000';
}

export interface SwtMarkerTypeDef {
  swtIdx: number;
  id: string;
  name: string;
  hasIcon?: boolean;
  isFullColor?: boolean;
  isPureBlack?: boolean;
  defaultColorHex?: string;
}

// Базовый список маркеров с реальными индексами из дампа Arma 3 (до загрузки полного каталога с /api/assets/markers)
export const DEFAULT_SWT_MARKER_TYPES: SwtMarkerTypeDef[] = [
  { swtIdx: 2, id: 'mil_objective', name: 'Цель', hasIcon: true, defaultColorHex: '#000000' },
  { swtIdx: 4, id: 'mil_marker', name: 'Маркер', hasIcon: true, defaultColorHex: '#000000' },
  { swtIdx: 6, id: 'mil_flag', name: 'Флаг', hasIcon: true, defaultColorHex: '#000000' },
  { swtIdx: 8, id: 'mil_arrow', name: 'Стрелка', hasIcon: true, defaultColorHex: '#000000' },
  { swtIdx: 10, id: 'mil_arrow2', name: 'Стрелка (закраш.)', hasIcon: true, defaultColorHex: '#000000' },
  { swtIdx: 12, id: 'mil_ambush', name: 'Засада', hasIcon: true, defaultColorHex: '#000000' },
  { swtIdx: 14, id: 'mil_destroy', name: 'Уничтожить', hasIcon: true, defaultColorHex: '#000000' },
  { swtIdx: 16, id: 'mil_start', name: 'Старт', hasIcon: true, defaultColorHex: '#000000' },
  { swtIdx: 18, id: 'mil_end', name: 'Конец', hasIcon: true, defaultColorHex: '#000000' },
  { swtIdx: 20, id: 'mil_pickup', name: 'Подобрать', hasIcon: true, defaultColorHex: '#000000' },
  { swtIdx: 22, id: 'mil_join', name: 'Присоед.', hasIcon: true, defaultColorHex: '#000000' },
  { swtIdx: 24, id: 'mil_warning', name: 'Предупреждение', hasIcon: true, defaultColorHex: '#000000' },
  { swtIdx: 26, id: 'mil_unknown', name: 'Неизвестно', hasIcon: true, defaultColorHex: '#000000' },
  { swtIdx: 28, id: 'mil_circle', name: 'Круг', hasIcon: true, defaultColorHex: '#000000' },
  { swtIdx: 30, id: 'mil_dot', name: 'Точка', hasIcon: true, defaultColorHex: '#000000' },
  { swtIdx: 32, id: 'mil_box', name: 'Квадрат', hasIcon: true, defaultColorHex: '#000000' },
  { swtIdx: 34, id: 'mil_triangle', name: 'Треугольник', hasIcon: true, defaultColorHex: '#000000' },
  { swtIdx: 52, id: 'hd_pickup', name: 'Высадка / посадка', hasIcon: true },
  { swtIdx: 56, id: 'hd_warning', name: 'Предупреждение', hasIcon: true },
  { swtIdx: 58, id: 'hd_unknown', name: 'Неизвестно', hasIcon: true },
  { swtIdx: 73, id: 'o_armor', name: 'Бронетехника (OPFOR)', hasIcon: true, defaultColorHex:'#800000' },
  { swtIdx: 63, id: 'b_inf', name: 'Пехота (BLUFOR)', hasIcon: true, defaultColorHex: '#004d99' },
  { swtIdx: 64, id: 'o_inf', name: 'Пехота (OPFOR)', hasIcon: true, defaultColorHex: '#800000' },
  { swtIdx: 65, id: 'n_inf', name: 'Пехота (IND)', hasIcon: true, defaultColorHex: '#008000' },
  { swtIdx: 66, id: 'b_motor_inf', name: 'Мотопехота (BLUFOR)', hasIcon: true, defaultColorHex: '#004d99' },
  { swtIdx: 69, id: 'b_mech_inf', name: 'Мех. пехота (BLUFOR)', hasIcon: true, defaultColorHex: '#004d99' },
  { swtIdx: 72, id: 'b_armor', name: 'Бронетехника (BLUFOR)', hasIcon: true, defaultColorHex: '#004d99' },
  { swtIdx: 75, id: 'b_recon', name: 'Разведка (BLUFOR)', hasIcon: true, defaultColorHex: '#004d99' },
  { swtIdx: 78, id: 'b_air', name: 'Вертолет (BLUFOR)', hasIcon: true, defaultColorHex: '#004d99' },
  { swtIdx: 84, id: 'b_uav', name: 'БПЛА (BLUFOR)', hasIcon: true, defaultColorHex: '#004d99' },
  { swtIdx: 90, id: 'b_med', name: 'Медик (BLUFOR)', hasIcon: true, defaultColorHex: '#004d99' },
  { swtIdx: 93, id: 'b_art', name: 'Артиллерия (BLUFOR)', hasIcon: true, defaultColorHex: '#004d99' },
  { swtIdx: 96, id: 'b_mortar', name: 'Миномет (BLUFOR)', hasIcon: true, defaultColorHex: '#004d99' },
  { swtIdx: 99, id: 'b_hq', name: 'Штаб (BLUFOR)', hasIcon: true, defaultColorHex: '#004d99' },
  { swtIdx: 123, id: 'group_0', name: 'Огневая группа', hasIcon: true, isPureBlack: true, defaultColorHex: '#000000' },
  { swtIdx: 124, id: 'group_1', name: 'Отделение', hasIcon: true, isPureBlack: true, defaultColorHex: '#000000' },
  { swtIdx: 206, id: 'KIA', name: 'Убит в бою (KIA)', hasIcon: true, defaultColorHex: '#000000' },
  { swtIdx: 207, id: 'Minefield', name: 'Минное поле', hasIcon: true, defaultColorHex: '#e60000' },
];

const FALLBACK_SWT_MARKERS:SwtMarkerTypeDef[]=nativeMarkers.map(m=>({...m,...DEFAULT_SWT_MARKER_TYPES.find(d=>d.id===m.id)}));

export interface SwtPlanMarker {
  id: string;
  text: string;
  x: number;
  y: number;
  swtTypeIndex: number;
  swtColorIndex: number;
  color: string;
  angle: number;
  scaleX: number;
  scaleY: number;
  polyCoords: number[];
}

export interface OcapMapConfig {
  name?: string;
  worldname?: string;
  worldSize: number;
  imageSize: number;
  multiplier: number;
  maxZoom: number;
  hasTopo?: boolean;
  hasTopoRelief?: boolean;
  hasTopoDark?: boolean;
  hasColorRelief?: boolean;
  dumpedFromArma?: boolean;
}

export type BaseMapStyle = 'topo' | 'topoRelief' | 'topoDark' | 'colorRelief' | 'satellite' | 'armaContour';

export interface MapLocationName {
  id: string;
  name: string;
  nameEn?: string;
  type: string;
  x: number;
  y: number;
  radiusA?: number;
  radiusB?: number;
}

export interface MapLocationSymbol {
  icon: string;
  title: string;
  x: number;
  y: number;
}

export interface WorldLocationsData {
  worldName?: string;
  names: MapLocationName[];
  symbols: MapLocationSymbol[];
}

const TRANSPARENT_TILE_GIF =
    'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';

interface TopoWorldBundle {
  coarse: { resolution: number; worldSize: number; heights: number[] } | null;
  detailMeta: { resolution: number; worldSize: number; cells: number; tileResolution: number; count: number; cellSize: number; assetVersion?: string } | null;
  nativeTiles: Map<string, Float32Array>;
  nativePending: Map<string, Promise<Float32Array | null>>;
  roadMeta: { worldSize: number; tileSize: number; pixels: number; padding: number; version: string; overview: string; tiles: [number, number, string][] } | null;
  roadOverview: HTMLImageElement | null;
  roadTileImgs: Map<string, HTMLImageElement>;
  roadTilePending: Map<string, Promise<HTMLImageElement | null>>;
}

const topoBundleCache = new Map<string, Promise<TopoWorldBundle>>();

function unpackWoghHeights(buf: ArrayBuffer): Float32Array | null {
  const b = new Uint8Array(buf);
  if (b.length >= 4 && b[0] === 87 && b[1] === 79 && b[2] === 71 && b[3] === 72) {
    if (b.length < 12) return null;
    const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
    const n = v.getUint32(4, true);
    const mode = v.getUint32(8, true);
    if (b.length !== 12 + n * 4 || (mode !== 1 && mode !== 2)) return null;
    const out = new Uint8Array(n * 4);
    const d = new DataView(out.buffer);
    let prev = 0;
    for (let i = 0; i < n; i++) {
      let val = (b[12 + i] | (b[12 + n + i] << 8) | (b[12 + n * 2 + i] << 16) | (b[12 + n * 3 + i] << 24)) >>> 0;
      if (mode === 1) val = (val + prev) >>> 0;
      d.setUint32(i * 4, val, true);
      prev = val;
    }
    return new Float32Array(out.buffer);
  }
  return b.byteLength % 4 === 0 ? new Float32Array(buf) : null;
}

function loadImgAsync(url: string): Promise<HTMLImageElement | null> {
  return new Promise(resolve => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

function getTopoWorldBundle(worldKey: string): Promise<TopoWorldBundle> {
  const existing = topoBundleCache.get(worldKey);
  if (existing) return existing;
  const p = (async (): Promise<TopoWorldBundle> => {
    const [coarse, detailMeta, roadMeta] = await Promise.all([
      fetch(`/terrain/${worldKey}-detail.json`).then(r => (r.ok ? r.json() : null)).catch(() => null),
      fetch(`/terrain/${worldKey}/index.json`).then(r => (r.ok ? r.json() : null)).catch(() => null),
      fetch(`/maps/roads/${worldKey}/index.json`).then(r => (r.ok ? r.json() : null)).catch(() => null),
    ]);
    let roadOverview: HTMLImageElement | null = null;
    if (roadMeta?.overview) {
      roadOverview = await loadImgAsync(`/maps/roads/${worldKey}/${roadMeta.overview}?v=${roadMeta.version || ''}`);
    }
    return {
      coarse,
      detailMeta,
      nativeTiles: new Map(),
      nativePending: new Map(),
      roadMeta,
      roadOverview,
      roadTileImgs: new Map(),
      roadTilePending: new Map(),
    };
  })();
  topoBundleCache.set(worldKey, p);
  return p;
}

async function ensureNativeTerrainTile(worldKey: string, bundle: TopoWorldBundle, tx: number, ty: number): Promise<Float32Array | null> {
  if (!bundle.detailMeta) return null;
  const key = `${tx}:${ty}`;
  if (bundle.nativeTiles.has(key)) return bundle.nativeTiles.get(key)!;
  if (bundle.nativePending.has(key)) return bundle.nativePending.get(key)!;
  const job = (async () => {
    try {
      const ver = bundle.detailMeta?.assetVersion ? `?v=${bundle.detailMeta.assetVersion}` : '';
      const r = await fetch(`/terrain/${worldKey}/${tx}-${ty}.bin.gz${ver}`);
      if (!r.ok) return null;
      let bytes = await r.arrayBuffer();
      const sig = new Uint8Array(bytes);
      if (sig.length >= 2 && sig[0] === 31 && sig[1] === 139 && typeof DecompressionStream !== 'undefined') {
        bytes = await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
      }
      const arr = unpackWoghHeights(bytes);
      if (arr && bundle.detailMeta && arr.length === bundle.detailMeta.tileResolution * bundle.detailMeta.tileResolution) {
        if (bundle.nativeTiles.size > 96) {
          const first = bundle.nativeTiles.keys().next().value;
          if (first) bundle.nativeTiles.delete(first);
        }
        bundle.nativeTiles.set(key, arr);
        return arr;
      }
    } catch {}
    return null;
  })().finally(() => {
    bundle.nativePending.delete(key);
  });
  bundle.nativePending.set(key, job);
  return job;
}

async function ensureRoadDetailTile(worldKey: string, bundle: TopoWorldBundle, rx: number, ry: number, file: string): Promise<HTMLImageElement | null> {
  const key = `${rx}:${ry}`;
  if (bundle.roadTileImgs.has(key)) return bundle.roadTileImgs.get(key)!;
  if (bundle.roadTilePending.has(key)) return bundle.roadTilePending.get(key)!;
  const job = loadImgAsync(`/maps/roads/${worldKey}/${file}?v=${bundle.roadMeta?.version || ''}`).then(img => {
    bundle.roadTilePending.delete(key);
    if (img) {
      if (bundle.roadTileImgs.size > 128) {
        const first = bundle.roadTileImgs.keys().next().value;
        if (first) bundle.roadTileImgs.delete(first);
      }
      bundle.roadTileImgs.set(key, img);
    }
    return img;
  });
  bundle.roadTilePending.set(key, job);
  return job;
}

function createLiveArmaTopoGridLayer(
    worldKey: string,
    mapConfig: OcapMapConfig,
    tileAlignMode: 'worldSize' | 'imageSize' | 'tms'
): L.GridLayer {
  const GridCls = L.GridLayer.extend({
    createTile(coords: L.Coords, done: L.DoneCallback) {
      const canvas = document.createElement('canvas');
      canvas.width = 256;
      canvas.height = 256;

      (async () => {
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          done(undefined, canvas);
          return;
        }
        const bundle = await getTopoWorldBundle(worldKey);
        const ws = mapConfig.worldSize || bundle.coarse?.worldSize || 16384;
        const maxZ = mapConfig.maxZoom || 6;
        const mult = mapConfig.multiplier || 1;
        const scale = Math.pow(2, maxZ) / mult;
        const factor = 1 / scale;
        const offsetY = tileAlignMode === 'imageSize' ? 256 : ws * factor;
        const span = 256 / (factor * Math.pow(2, coords.z));

        const x0 = coords.x * span;
        const x1 = (coords.x + 1) * span;
        const yTop = (offsetY - (coords.y * 256) / Math.pow(2, coords.z)) / factor;
        const yBot = (offsetY - ((coords.y + 1) * 256) / Math.pow(2, coords.z)) / factor;

        if (!bundle.coarse || x0 >= ws || yTop <= 0 || x1 <= 0 || yBot >= ws) {
          ctx.fillStyle = '#bcd6e6';
          ctx.fillRect(0, 0, 256, 256);
          done(undefined, canvas);
          return;
        }

        const dm = bundle.detailMeta;
        const useNative = !!dm && span <= 3200;
        if (useNative && dm) {
          const tileSpanM = dm.cells * dm.cellSize;
          const tx0 = Math.max(0, Math.floor((x0 - dm.cellSize * 2) / tileSpanM));
          const tx1 = Math.min(dm.count - 1, Math.floor((x1 + dm.cellSize * 2) / tileSpanM));
          const ty0 = Math.max(0, Math.floor((Math.min(yBot, yTop) - dm.cellSize * 2) / tileSpanM));
          const ty1 = Math.min(dm.count - 1, Math.floor((Math.max(yBot, yTop) + dm.cellSize * 2) / tileSpanM));
          if ((tx1 - tx0 + 1) * (ty1 - ty0 + 1) <= 16) {
            const jobs: Promise<unknown>[] = [];
            for (let ty = ty0; ty <= ty1; ty++) {
              for (let tx = tx0; tx <= tx1; tx++) {
                jobs.push(ensureNativeTerrainTile(worldKey, bundle, tx, ty));
              }
            }
            await Promise.all(jobs);
          }
        }

        const cn = bundle.coarse.resolution;
        const ch = bundle.coarse.heights;
        const sampleHeight = (wx: number, wy: number): number => {
          const cx = Math.max(0, Math.min(ws, wx));
          const cy = Math.max(0, Math.min(ws, wy));
          if (useNative && dm) {
            const tileSpanM = dm.cells * dm.cellSize;
            const tx = Math.min(dm.count - 1, Math.floor(cx / tileSpanM));
            const ty = Math.min(dm.count - 1, Math.floor(cy / tileSpanM));
            const arr = bundle.nativeTiles.get(`${tx}:${ty}`);
            if (arr) {
              const gx = cx / dm.cellSize - tx * dm.cells;
              const gy = cy / dm.cellSize - ty * dm.cells;
              const ix = Math.max(0, Math.min(dm.cells - 1, Math.floor(gx)));
              const iy = Math.max(0, Math.min(dm.cells - 1, Math.floor(gy)));
              const fx = gx - ix, fy = gy - iy;
              const tr = dm.tileResolution;
              const k = iy * tr + ix;
              return arr[k] + (arr[k + 1] - arr[k]) * fx + (arr[k + tr] - arr[k]) * fy + (arr[k] - arr[k + 1] - arr[k + tr] + arr[k + tr + 1]) * fx * fy;
            }
          }
          const gx = Math.max(0, Math.min(cn - 1.001, (cx / ws) * (cn - 1)));
          const gy = Math.max(0, Math.min(cn - 1.001, (cy / ws) * (cn - 1)));
          const ix = Math.floor(gx), iy = Math.floor(gy), fx = gx - ix, fy = gy - iy;
          const k = iy * cn + ix;
          return ch[k] + (ch[k + 1] - ch[k]) * fx + (ch[k + cn] - ch[k]) * fy + (ch[k] - ch[k + 1] - ch[k + cn] + ch[k + cn + 1]) * fx * fy;
        };

        const mPerPx = span / 256;
        const fineStep = span <= 1800 ? 2.5 : 0;
        const img = ctx.createImageData(256, 256);
        const data = img.data;

        // Sample a 258x258 elevation buffer for crisp 1px screen-space contours and gradients
        const grid = new Float32Array(258 * 258);
        for (let gy = 0; gy < 258; gy++) {
          const wy = yTop - (gy - 0.5) * mPerPx;
          for (let gx = 0; gx < 258; gx++) {
            const wx = x0 + (gx - 0.5) * mPerPx;
            grid[gy * 258 + gx] = wx < 0 || wx > ws || wy < 0 || wy > ws ? -15 : sampleHeight(wx, wy);
          }
        }

        for (let py = 0; py < 256; py++) {
          for (let px = 0; px < 256; px++) {
            const k = (py + 1) * 258 + (px + 1);
            const z = grid[k];
            const zR = grid[k + 1];
            const zD = grid[k + 258];
            const zL = grid[k - 1];
            const zU = grid[k - 258];
            const outIdx = (py * 256 + px) * 4;

            if (z <= 0) {
              const shore = zR > 0 || zD > 0 || zL > 0 || zU > 0;
              if (shore) {
                data[outIdx] = 72; data[outIdx + 1] = 128; data[outIdx + 2] = 168; data[outIdx + 3] = 255;
              } else {
                const depth = Math.min(1, Math.abs(z) / 35);
                data[outIdx] = Math.round(188 - depth * 42);
                data[outIdx + 1] = Math.round(216 - depth * 38);
                data[outIdx + 2] = Math.round(234 - depth * 28);
                data[outIdx + 3] = 255;
              }
              continue;
            }

            const dzdx = (zR - zL) / Math.max(0.5, 2 * mPerPx);
            const dzdy = (zU - zD) / Math.max(0.5, 2 * mPerPx);
            const shade = Math.max(-0.24, Math.min(0.24, (-dzdx * 0.72 + dzdy * 0.72) * 0.65));
            const elev = Math.min(1, z / 550);
            let r = 244 - elev * 20 + shade * 68;
            let g = 240 - elev * 24 + shade * 66;
            let b = 227 - elev * 34 + shade * 58;

            const cross50 = Math.floor(z / 50) !== Math.floor(zR / 50) || Math.floor(z / 50) !== Math.floor(zD / 50);
            const cross10 = !cross50 && (Math.floor(z / 10) !== Math.floor(zR / 10) || Math.floor(z / 10) !== Math.floor(zD / 10));
            const crossFine = !cross50 && !cross10 && fineStep > 0 && (Math.floor(z / fineStep) !== Math.floor(zR / fineStep) || Math.floor(z / fineStep) !== Math.floor(zD / fineStep));

            if (cross50) {
              r = r * 0.42 + 118 * 0.58; g = g * 0.42 + 88 * 0.58; b = b * 0.42 + 56 * 0.58;
            } else if (cross10) {
              r = r * 0.68 + 148 * 0.32; g = g * 0.68 + 118 * 0.32; b = b * 0.68 + 82 * 0.32;
            } else if (crossFine) {
              r = r * 0.85 + 165 * 0.15; g = g * 0.85 + 140 * 0.15; b = b * 0.85 + 108 * 0.15;
            }

            data[outIdx] = Math.max(0, Math.min(255, Math.round(r)));
            data[outIdx + 1] = Math.max(0, Math.min(255, Math.round(g)));
            data[outIdx + 2] = Math.max(0, Math.min(255, Math.round(b)));
            data[outIdx + 3] = 255;
          }
        }
        ctx.putImageData(img, 0, 0);

        // Overlay vector/raster Arma roads at native resolution
        const rm = bundle.roadMeta;
        if (rm && span <= 2600 && rm.tiles?.length) {
          const rts = rm.tileSize || 512;
          const rx0 = Math.floor(Math.max(0, x0) / rts);
          const rx1 = Math.floor(Math.min(ws - 1, x1) / rts);
          const ry0 = Math.floor(Math.max(0, Math.min(yBot, yTop)) / rts);
          const ry1 = Math.floor(Math.min(ws - 1, Math.max(yBot, yTop)) / rts);
          const matching = rm.tiles.filter(t => t[0] >= rx0 && t[0] <= rx1 && t[1] >= ry0 && t[1] <= ry1);
          if (matching.length > 0 && matching.length <= 25) {
            await Promise.all(matching.map(t => ensureRoadDetailTile(worldKey, bundle, t[0], t[1], t[2])));
            const pxCore = rm.pixels || 256;
            const pad = rm.padding || 0;
            for (const [rx, ry] of matching) {
              const rImg = bundle.roadTileImgs.get(`${rx}:${ry}`);
              if (!rImg) continue;
              const cellX0 = rx * rts;
              const cellX1 = (rx + 1) * rts;
              const cellYBot = ry * rts;
              const cellYTop = (ry + 1) * rts;
              const dx0 = ((cellX0 - x0) / span) * 256;
              const dx1 = ((cellX1 - x0) / span) * 256;
              const dy0 = ((yTop - cellYTop) / span) * 256;
              const dy1 = ((yTop - cellYBot) / span) * 256;
              // Note: road tiles in TerrainRoads have row 0 = South (uv.y = fract(roadXY.y / tileSize)), so flip vertically for North-up canvas!
              ctx.save();
              ctx.translate(dx0, dy1);
              ctx.scale(1, -1);
              ctx.drawImage(rImg, pad, pad, pxCore, pxCore, 0, 0, dx1 - dx0, dy1 - dy0);
              ctx.restore();
            }
          } else if (bundle.roadOverview) {
            const ovW = bundle.roadOverview.width;
            const ovH = bundle.roadOverview.height;
            const dx0 = ((0 - x0) / span) * 256;
            const dx1 = ((ws - x0) / span) * 256;
            const dy0 = ((yTop - ws) / span) * 256;
            const dy1 = ((yTop - 0) / span) * 256;
            ctx.save();
            ctx.translate(dx0, dy1);
            ctx.scale(1, -1);
            ctx.drawImage(bundle.roadOverview, 0, 0, ovW, ovH, 0, 0, dx1 - dx0, dy1 - dy0);
            ctx.restore();
          }
        } else if (bundle.roadOverview) {
          const ovW = bundle.roadOverview.width;
          const ovH = bundle.roadOverview.height;
          const dx0 = ((0 - x0) / span) * 256;
          const dx1 = ((ws - x0) / span) * 256;
          const dy0 = ((yTop - ws) / span) * 256;
          const dy1 = ((yTop - 0) / span) * 256;
          ctx.save();
          ctx.translate(dx0, dy1);
          ctx.scale(1, -1);
          ctx.drawImage(bundle.roadOverview, 0, 0, ovW, ovH, 0, 0, dx1 - dx0, dy1 - dy0);
          ctx.restore();
        }

        done(undefined, canvas);
      })().catch(() => done(undefined, canvas));

      return canvas;
    },
  });

  return new (GridCls as unknown as new (opts: L.GridLayerOptions) => L.GridLayer)({
    pane: 'baseMapPane',
    tileSize: 256,
    minZoom: 0,
    maxZoom: Math.max(mapConfig.maxZoom + 3, 9),
    keepBuffer: 3,
    noWrap: true,
    bounds: [
      [0, 0],
      [mapConfig.worldSize, mapConfig.worldSize],
    ],
    attribution: 'Arma 3 WRP Live Topographic Map',
  });
}

function calcMaxZoomFromImageSize(imageSize: number, fallbackZoom = 6): number {
  if (!imageSize || imageSize <= 256) return fallbackZoom;
  const pow2Size = Math.pow(2, Math.ceil(Math.log2(imageSize)));
  return Math.max(1, Math.round(Math.log2(pow2Size / 256)));
}

const KNOWN_MAPS: Record<string, OcapMapConfig> = {
  altis: { worldSize: 30720, imageSize: 30720, multiplier: 1, maxZoom: 7 },
  chernarus: { worldSize: 15360, imageSize: 16384, multiplier: 1, maxZoom: 6 },
  chernarus_summer: { worldSize: 15360, imageSize: 16384, multiplier: 1, maxZoom: 6 },
  chernarus_winter: { worldSize: 15360, imageSize: 16384, multiplier: 1, maxZoom: 6 },
  cup_chernarus_a3: { worldSize: 15360, imageSize: 16384, multiplier: 1, maxZoom: 6 },
  takistan: { worldSize: 12800, imageSize: 16384, multiplier: 1.28, maxZoom: 6 },
  malden: { worldSize: 12800, imageSize: 16384, multiplier: 1.28, maxZoom: 6 },
  tanoa: { worldSize: 15360, imageSize: 16384, multiplier: 1, maxZoom: 6 },
  beketov: { worldSize: 20480, imageSize: 16384, multiplier: 0.8, maxZoom: 6 },
  lythium: { worldSize: 20480, imageSize: 16384, multiplier: 0.8, maxZoom: 6 },
  lithium: { worldSize: 20480, imageSize: 16384, multiplier: 0.8, maxZoom: 6 },
  napf: { worldSize: 20481, imageSize: 16384, multiplier: 0.799960939407256, maxZoom: 6 },
  rosche: { worldSize: 15360, imageSize: 16384, multiplier: 1, maxZoom: 6 },
  wl_rosche: { worldSize: 15360, imageSize: 16384, multiplier: 1, maxZoom: 6 },
  podagorsk: { worldSize: 20480, imageSize: 16384, multiplier: 0.8, maxZoom: 6 },
  fdf_isle1_a: { worldSize: 20480, imageSize: 16384, multiplier: 0.8, maxZoom: 6 },
  celle2: { worldSize: 12288, imageSize: 16384, multiplier: 1.333333, maxZoom: 6 },
  mbg_celle2: { worldSize: 12288, imageSize: 16384, multiplier: 1.333333, maxZoom: 6 },
  fallujah: { worldSize: 10240, imageSize: 16384, multiplier: 1.6, maxZoom: 6 },
  reshmaan: { worldSize: 20480, imageSize: 16384, multiplier: 0.8, maxZoom: 6 },
  vt7: { worldSize: 18000, imageSize: 16384, multiplier: 0.910222, maxZoom: 6 },
  brf_sumava: { worldSize: 12288, imageSize: 16384, multiplier: 1.333333, maxZoom: 6 },
  sumava: { worldSize: 12288, imageSize: 16384, multiplier: 1.333333, maxZoom: 6 },
  korsac: { worldSize: 16384, imageSize: 16384, multiplier: 1, maxZoom: 6 },
};

function detectFallbackConfig(mission: MissionInfo): OcapMapConfig {
  const rawName = (mission.worldName || '').toLowerCase().trim();
  if (KNOWN_MAPS[rawName]) return KNOWN_MAPS[rawName];
  for (const [key, cfg] of Object.entries(KNOWN_MAPS)) {
    if (rawName.includes(key)) return cfg;
  }
  let maxCoord = 0;
  mission.groups.forEach(g =>
      g.units.forEach(u => {
        if (u.position.length >= 3) maxCoord = Math.max(maxCoord, u.position[0], u.position[2]);
      })
  );
  mission.markers.forEach(m => {
    if (m.position.length >= 3) maxCoord = Math.max(maxCoord, m.position[0], m.position[2]);
  });
  if (maxCoord > 20485) return KNOWN_MAPS.altis;
  if (maxCoord > 15360) return KNOWN_MAPS.napf;
  if (maxCoord > 12800) return KNOWN_MAPS.chernarus;
  return KNOWN_MAPS.takistan;
}

function getRotatedRectLatLngs(
    centerX: number,
    centerY: number,
    widthA: number,
    heightB: number,
    angleDeg: number = 0
): [number, number][] {
  const rad = (-angleDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);

  const corners = [
    [-widthA, -heightB],
    [widthA, -heightB],
    [widthA, heightB],
    [-widthA, heightB],
  ];

  return corners.map(([dx, dy]) => {
    const rx = dx * cos - dy * sin;
    const ry = dx * sin + dy * cos;
    return [centerY + ry, centerX + rx];
  });
}

function getRotatedEllipseLatLngs(
    centerX: number,
    centerY: number,
    widthA: number,
    heightB: number,
    angleDeg: number = 0
): [number, number][] {
  const rad = (-angleDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const pts: [number, number][] = [];

  for (let i = 0; i < 36; i++) {
    const theta = (i * 2 * Math.PI) / 36;
    const dx = widthA * Math.cos(theta);
    const dy = heightB * Math.sin(theta);
    const rx = dx * cos - dy * sin;
    const ry = dx * sin + dy * cos;
    pts.push([centerY + ry, centerX + rx]);
  }
  return pts;
}

function hexToNormalizedRgb(hex: string): [number, number, number] {
  const clean = (hex || '#000000').replace('#', '').trim();
  if (clean.length !== 6) return [0, 0, 0];
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  return [
    Number.isFinite(r) ? Number(r.toFixed(4)) : 0,
    Number.isFinite(g) ? Number(g.toFixed(4)) : 0,
    Number.isFinite(b) ? Number(b.toFixed(4)) : 0,
  ];
}

function isFlagMarkerClass(cls: string): boolean {
  const lower = cls.toLowerCase();
  return (
      lower.startsWith('flag_') ||
      lower.startsWith('rhs_flag') ||
      lower.startsWith('lop_flag') ||
      lower.startsWith('40th_flag') ||
      lower.startsWith('rhssaf_flag') ||
      lower.startsWith('faction_') ||
      lower.startsWith('usp_marker')
  );
}

function renderMarkerHtml(
    typeIdxOrName: number | string,
    colorHexOrDefault: string,
    text: string,
    angle: number = 0,
    scale: number = 1,
    markerCatalog: SwtMarkerTypeDef[] = DEFAULT_SWT_MARKER_TYPES
): string {
  const safeText = (text || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');

  const sizePx = Math.round(26 * scale);

  let def: SwtMarkerTypeDef | undefined;
  if (typeof typeIdxOrName === 'number') {
    def = markerCatalog.find(t => t.swtIdx === typeIdxOrName);
  } else if (typeof typeIdxOrName === 'string') {
    const lower = typeIdxOrName.toLowerCase();
    def = markerCatalog.find(t => t.id.toLowerCase() === lower);
  }

  const markerClass =
      def?.id || (typeof typeIdxOrName === 'string' && typeIdxOrName ? typeIdxOrName : 'mil_dot');

  const iconUrl=markerAssets[markerClass.toLowerCase()]?'/'+markerAssets[markerClass.toLowerCase()]:'/api/assets/icon/'+encodeURIComponent(markerClass);
  const isDefaultColor = !colorHexOrDefault || colorHexOrDefault.toLowerCase() === 'default';
  const effectiveHex = isDefaultColor
      ? def?.defaultColorHex || '#000000'
      : colorHexOrDefault;

  const labelHex =
      effectiveHex.toLowerCase() === '#ffffff' && def?.isFullColor ? '#0f172a' : effectiveHex;

  // Если это многоцветный флаг или иконка локации с цветом Default ([1,1,1,1]) — рисуем оригинальный цветной PNG
  if (isFlagMarkerClass(markerClass) || (def?.isFullColor && isDefaultColor)) {
    return `<div style="transform:translate(-${Math.round(sizePx / 2)}px, -50%);display:flex;align-items:center;gap:4px;white-space:nowrap;user-select:none;">
      <img src="${iconUrl}" style="width:${sizePx}px;height:${sizePx}px;object-fit:contain;transform:rotate(${angle}deg);filter:drop-shadow(0 1px 2px rgba(0,0,0,0.8));" onerror="this.style.display='none'" />
      ${
          safeText
              ? `<span style="color:${labelHex};background:rgba(255,255,255,0.88);padding:0px 5px;border-radius:3px;font-weight:bold;font-size:${Math.max(12, Math.round(12 * scale))}px;border:1px solid rgba(0,0,0,0.25);">${safeText}</span>`
              : ''
      }
    </div>`;
  }

  // Основной рендер через сдампленный PNG из Arma 3 с шейдером feColorMatrix (точный аналог движка Армы: белый красится в цвет, черная обводка/тень остается черной)
  if (def?.hasIcon !== false) {
    const [r, g, b] = hexToNormalizedRgb(effectiveHex);
    const isPureBlack = def?.isPureBlack || markerClass.toLowerCase().startsWith('group_');
    const cleanHexId = effectiveHex.replace('#', '').toLowerCase();
    const filterId = `arma-m-${cleanHexId}-${isPureBlack ? 'blk' : 'std'}`;

    const matrixValues = isPureBlack
        ? `0 0 0 0 ${r}  0 0 0 0 ${g}  0 0 0 0 ${b}  0 0 0 1 0`
        : `${r} 0 0 0 0  0 ${g} 0 0 0  0 0 ${b} 0 0  0 0 0 1 0`;

    return `<div style="transform:translate(-${Math.round(sizePx / 2)}px, -50%);display:flex;align-items:center;gap:4px;white-space:nowrap;user-select:none;">
      <svg width="${sizePx}" height="${sizePx}" viewBox="0 0 28 28" style="transform:rotate(${angle}deg);filter:drop-shadow(0 1px 2px rgba(0,0,0,0.55));overflow:visible;">
        <defs>
          <filter id="${filterId}" color-interpolation-filters="sRGB">
            <feColorMatrix type="matrix" values="${matrixValues}" />
          </filter>
        </defs>
        <image href="${iconUrl}" x="0" y="0" width="28" height="28" filter="url(#${filterId})" />
      </svg>
      ${
          safeText
              ? `<span style="color:${labelHex};background:rgba(255,255,255,0.86);padding:0px 5px;border-radius:3px;font-weight:bold;font-size:${Math.max(12, Math.round(12 * scale))}px;border:1px solid rgba(0,0,0,0.25);box-shadow:0 1px 2px rgba(0,0,0,0.4);">${safeText}</span>`
              : ''
      }
    </div>`;
  }

  // Фоллбэк только если для редкого маркера (напр. из DLC Laws of War) нет PNG в папке arma-icons
  return `<div style="transform:translate(-${Math.round(sizePx / 2)}px, -50%);display:flex;align-items:center;gap:4px;white-space:nowrap;user-select:none;">
    <svg width="${sizePx}" height="${sizePx}" viewBox="0 0 28 28" style="transform:rotate(${angle}deg);filter:drop-shadow(0 1px 2px rgba(0,0,0,0.65));overflow:visible;">
      <circle cx="14" cy="14" r="9" fill="none" stroke="${effectiveHex}" stroke-width="2.2"/>
      <circle cx="14" cy="14" r="3" fill="${effectiveHex}"/>
    </svg>
    ${
        safeText
            ? `<span style="color:${labelHex};background:rgba(255,255,255,0.86);padding:0px 5px;border-radius:3px;font-weight:bold;font-size:${Math.max(12, Math.round(12 * scale))}px;border:1px solid rgba(0,0,0,0.25);box-shadow:0 1px 2px rgba(0,0,0,0.4);">${safeText}</span>`
            : ''
    }
  </div>`;
}

export default function App() {
  const [mission, setMission] = useState<MissionInfo | null>(null);
  const [loading, setLoading] = useState(false);
  const [activeTab, setActiveTab] = useState<'booking' | 'map' | 'briefing' | 'scripts' | 'validation'>('booking');
  const [validationFilter, setValidationFilter] = useState<'ALL' | 'Error' | 'Warning' | 'Ok'>('ALL');
  const [selectedScriptPath, setSelectedScriptPath] = useState<string>('');
  const [selectedSide, setSelectedSide] = useState<string>('');

  const [assetNames, setAssetNames] = useState<Record<string, string>>({});
  const [markerCatalog, setMarkerCatalog] = useState<SwtMarkerTypeDef[]>(FALLBACK_SWT_MARKERS);
  const [colorCatalog, setColorCatalog] = useState<SwtColorDef[]>(DEFAULT_SWT_COLORS);

  const [unitAssignments, setUnitAssignments] = useState<Record<number, string>>({});
  const [expandedGroups, setExpandedGroups] = useState<Record<number, boolean>>({});

  const [inspectedUnit, setInspectedUnit] = useState<SquadUnit | null>(null);
  const [inspectedVehicle, setInspectedVehicle] = useState<MissionVehicle | null>(null);

  const [planMarkers, setPlanMarkers] = useState<SwtPlanMarker[]>([]);
  const [activeColorSwtIdx, setActiveColorSwtIdx] = useState<number>(12);
  const [activeTypeSwtIdx, setActiveTypeSwtIdx] = useState<number>(63); // 63 = b_inf в дампе Arma 3
  const [activeMarkerScale, setActiveMarkerScale] = useState<number>(1.0);
  const [activeMarkerAngle, setActiveMarkerAngle] = useState<number>(0);
  const [swtArrayText, setSwtArrayText] = useState('');

  const [popupModal, setPopupModal] = useState<{x:number;y:number;screenX:number;screenY:number;marker?:SwtPlanMarker}|null>(null);

  const [mapConfig, setMapConfig] = useState<OcapMapConfig>(KNOWN_MAPS.altis);
  const [tileAlignMode, setTileAlignMode] = useState<'worldSize' | 'imageSize' | 'tms'>('worldSize');
  const [baseMapStyle, setBaseMapStyle] = useState<BaseMapStyle>('topo');
  const [showMapNames, setShowMapNames] = useState<boolean>(true);
  const [showMapSymbols, setShowMapSymbols] = useState<boolean>(true);
  const [mapLocations, setMapLocations] = useState<WorldLocationsData>({ names: [], symbols: [] });
  const cursorBadge = useRef<HTMLSpanElement>(null);
  const cursorFrame = useRef<number | null>(null);
  const [cursorPos, setCursorPos] = useState<{ x: number; y: number } | null>(null);

  // Инструменты 2D-карты: многосегментная линейка с азимутом и круги радиуса
  const [mapTool, setMapTool] = useState<'pan' | 'ruler' | 'circle'>('pan');
  const [rulerPoints, setRulerPoints] = useState<{ x: number; y: number }[]>([]);
  const [rulerFinished, setRulerFinished] = useState<boolean>(false);
  const [circleCenter, setCircleCenter] = useState<{ x: number; y: number } | null>(null);
  const [fixedCircleRadius, setFixedCircleRadius] = useState<number>(0);
  const [rangeCircles, setRangeCircles] = useState<RangeCircle[]>([]);
  const [saved3dState, setSaved3dState] = useState<PlannerSaved3DState | null>(null);
  const [rosterImportModalOpen, setRosterImportModalOpen] = useState<boolean>(false);
  const [rosterImportText, setRosterImportText] = useState<string>('');
  const mapToolRef = useRef<'pan' | 'ruler' | 'circle'>('pan');
  mapToolRef.current = mapTool;
  const rulerFinishedRef = useRef<boolean>(false);
  rulerFinishedRef.current = rulerFinished;
  const circleCenterRef = useRef<{ x: number; y: number } | null>(null);
  circleCenterRef.current = circleCenter;
  const fixedCircleRadiusRef = useRef<number>(0);
  fixedCircleRadiusRef.current = fixedCircleRadius;

  const bookingTableRef = useRef<HTMLDivElement>(null);
  const [planning3d, setPlanning3d] = useState(false);
  const [planningStarted, setPlanningStarted] = useState(false);
  const [planningMap,setPlanningMap]=useState<L.Map|null>(null);
  const [planningSnapshot,setPlanningSnapshot]=useState<PlannerSnapshot|null>(null);
  const [planningCommand,setPlanningCommand]=useState<PlannerCommand|null>(null);
  const commandSerial=useRef(0);
  const sendPlanningCommand=(c:Omit<PlannerCommand,'id'>)=>{setPlanningStarted(true);setPlanningCommand({...c,id:++commandSerial.current});};
  const handleSnapshotUpdate=(snap:PlannerSnapshot)=>{
    setPlanningSnapshot(snap);
    if(snap.saved3d)setSaved3dState(snap.saved3d);
    if(Array.isArray(snap.rangeCircles))setRangeCircles(snap.rangeCircles);
  };
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const leafletMapRef = useRef<L.Map | null>(null);
  const baseLayerGroupRef = useRef<L.LayerGroup | null>(null);
  const locationsLayerGroupRef = useRef<L.LayerGroup | null>(null);
  const measureLayerGroupRef = useRef<L.LayerGroup | null>(null);
  const planLayerGroupRef = useRef<L.LayerGroup | null>(null);

  const hoveredMarkerIdRef = useRef<string | null>(null);
  const activeColorRef = useRef(activeColorSwtIdx);
  const activeTypeRef = useRef(activeTypeSwtIdx);
  const activeScaleRef = useRef(activeMarkerScale);
  const activeAngleRef = useRef(activeMarkerAngle);
  const colorCatalogRef = useRef(colorCatalog);

  useEffect(() => {
    activeColorRef.current = activeColorSwtIdx;
  }, [activeColorSwtIdx]);
  useEffect(() => {
    activeTypeRef.current = activeTypeSwtIdx;
  }, [activeTypeSwtIdx]);
  useEffect(() => {
    activeScaleRef.current = activeMarkerScale;
  }, [activeMarkerScale]);
  useEffect(() => {
    activeAngleRef.current = activeMarkerAngle;
  }, [activeMarkerAngle]);
  useEffect(() => {
    colorCatalogRef.current = colorCatalog;
  }, [colorCatalog]);

  useEffect(() => {
    fetch('/api/assets/catalog')
        .then(r => (r.ok ? r.json() : null))
        .then(dict => {
          if (dict) setAssetNames(dict);
        })
        .catch(() => {});

    fetch('/api/assets/markers')
        .then(r => (r.ok ? r.json() : null))
        .then((data: { markers?: SwtMarkerTypeDef[]; colors?: SwtColorDef[] } | null) => {
          if (data?.markers && data.markers.length > 0) {
            setMarkerCatalog(data.markers);
            const bInf = data.markers.find(m => m.id.toLowerCase() === 'b_inf');
            if (bInf) setActiveTypeSwtIdx(bInf.swtIdx);
          }
          if (data?.colors && data.colors.length > 0) {
            setColorCatalog(data.colors);
          }
        })
        .catch(() => {});

    fetch('/api/mission/current')
        .then(r => (r.ok ? r.json() : null))
        .then((data: MissionInfo | null) => {
          if (data) initMissionState(data);
        })
        .catch(() => {});
  }, []);

  const formatClassTitle = (cls?: string) => {
    if (!cls) return '—';
    const ru = assetNames[cls] || assetNames[cls.toLowerCase()];
    return ru ? `${ru} (${cls})` : cls;
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.key === 'Delete' || e.key === 'Backspace') && hoveredMarkerIdRef.current) {
        const tag = (document.activeElement?.tagName || '').toLowerCase();
        if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
        const targetId = hoveredMarkerIdRef.current;
        hoveredMarkerIdRef.current = null;
        setPlanMarkers(prev => prev.filter(m => m.id !== targetId));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const getSessionStorageKey = (m: MissionInfo) =>
      `wog-session:v1:${(m.worldName || '').toLowerCase()}:${m.name || ''}`;

  const applySessionPayload = (payload: any, targetMission: MissionInfo) => {
    if (!payload || typeof payload !== 'object') return;
    if (payload.selectedSide && targetMission.groups.some(g => g.side === payload.selectedSide)) {
      setSelectedSide(payload.selectedSide);
    }
    if (payload.unitAssignments && typeof payload.unitAssignments === 'object') {
      setUnitAssignments(payload.unitAssignments);
    }
    if (Array.isArray(payload.planMarkers)) {
      setPlanMarkers(payload.planMarkers);
    }
    if (Array.isArray(payload.rangeCircles)) {
      setRangeCircles(payload.rangeCircles);
    }
    if (typeof payload.showMapNames === 'boolean') setShowMapNames(payload.showMapNames);
    if (typeof payload.showMapSymbols === 'boolean') setShowMapSymbols(payload.showMapSymbols);
    if (payload.baseMapStyle) setBaseMapStyle(payload.baseMapStyle);
    if (payload.tileAlignMode) setTileAlignMode(payload.tileAlignMode);
    if (payload.saved3d && typeof payload.saved3d === 'object') {
      setSaved3dState(payload.saved3d);
      setPlanningStarted(true);
      setPlanningCommand({ id: ++commandSerial.current, action: 'restore-state', state: payload.saved3d });
    }
  };

  const initMissionState = (data: MissionInfo) => {
    setMission(data);
    const sides = Array.from(new Set(data.groups.map(g => g.side)));
    if (sides.length > 0) setSelectedSide(sides[0]);
    setUnitAssignments({});setPlanningSnapshot(null);setPlanningCommand(null);setPlanningStarted(false);
    setPlanMarkers([]);
    setRangeCircles([]);
    setSaved3dState(null);
    setRulerPoints([]);
    setRulerFinished(false);
    setCircleCenter(null);
    setMapTool('pan');
    setExpandedGroups({});
    setPopupModal(null);

    const fallbackCfg = detectFallbackConfig(data);
    setMapConfig(fallbackCfg);

    try {
      const savedRaw = localStorage.getItem(getSessionStorageKey(data));
      if (savedRaw) {
        const parsed = JSON.parse(savedRaw);
        applySessionPayload(parsed, data);
      }
    } catch {
      // Игнорируем поврежденный кэш сессии
    }
  };

  // Автосохранение сессии планировщика в localStorage для текущей миссии
  useEffect(() => {
    if (!mission) return;
    try {
      const sessionPayload = {
        format: 'wog-planner-session-v1',
        savedAt: new Date().toISOString(),
        missionName: mission.name,
        worldName: mission.worldName,
        selectedSide,
        baseMapStyle,
        tileAlignMode,
        showMapNames,
        showMapSymbols,
        unitAssignments,
        planMarkers,
        rangeCircles,
        saved3d: saved3dState,
      };
      localStorage.setItem(getSessionStorageKey(mission), JSON.stringify(sessionPayload));
    } catch {
      // localStorage quota exceeded or disabled
    }
  }, [mission, selectedSide, baseMapStyle, tileAlignMode, showMapNames, showMapSymbols, unitAssignments, planMarkers, rangeCircles, saved3dState]);

  const exportFullSession = () => {
    if (!mission) return;
    const sessionPayload = {
      format: 'wog-planner-session-v1',
      savedAt: new Date().toISOString(),
      missionName: mission.name,
      worldName: mission.worldName,
      selectedSide,
      baseMapStyle,
      tileAlignMode,
      showMapNames,
      showMapSymbols,
      unitAssignments,
      planMarkers,
      rangeCircles,
      saved3d: saved3dState,
    };
    const blob = new Blob([JSON.stringify(sessionPayload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const safeName = (mission.name || 'mission').replace(/[^a-zA-Z0-9а-яА-ЯёЁ_-]+/g, '_');
    a.href = url;
    a.download = `${safeName}_${selectedSide || 'all'}_session.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const importFullSessionFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !mission) return;
    try {
      const parsed = JSON.parse(await file.text());
      // Поддержка как полного файла сессии wog-planner-session-v1, так и файла 3D-плана wog-planning-1
      if (parsed.format === 'wog-planning-1') {
        applySessionPayload({
          planMarkers: parsed.planMarkers,
          rangeCircles: parsed.rangeCircles,
          saved3d: parsed,
        }, mission);
        return;
      }
      if (parsed.worldName && mission.worldName && parsed.worldName.toLowerCase() !== mission.worldName.toLowerCase()) {
        if (!confirm(`Сессия сохранена для острова "${parsed.worldName}", а сейчас открыт "${mission.worldName}". Всё равно применить?`)) {
          return;
        }
      }
      applySessionPayload(parsed, mission);
    } catch (err) {
      alert('Не удалось загрузить файл сессии: ' + err);
    }
  };

  const resetCurrentSession = () => {
    if (!mission) return;
    if (!confirm('Сбросить текущую сессию планировщика (расстановку отрядов, метки SWT, круги радиуса и маршруты)?')) return;
    try {
      localStorage.removeItem(getSessionStorageKey(mission));
    } catch {}
    setUnitAssignments({});
    setPlanMarkers([]);
    setRangeCircles([]);
    setSaved3dState(null);
    setRulerPoints([]);
    setRulerFinished(false);
    setCircleCenter(null);
    setPlanningSnapshot(null);
    setPlanningStarted(false);
  };

  useEffect(() => {
    if (!mission) return;
    const fallbackCfg = detectFallbackConfig(mission);
    setMapConfig(fallbackCfg);

    const worldKey = (mission.worldName || 'altis').toLowerCase().trim();
    let cancelled = false;
    fetch(`/api/maps/${worldKey}/map.json`)
        .then(r => (r.ok ? r.json() : null))
        .then(async (cfg: any) => {
          if (cancelled) return;
          if (cfg && cfg.worldSize) {
            const wSize = Number(cfg.worldSize);
            const imgSize = Number(cfg.imageSize || wSize);
            const mult = Number(cfg.multiplier || imgSize / wSize || 1);
            const computedMaxZoom =
                cfg.maxZoom !== undefined
                    ? Number(cfg.maxZoom)
                    : calcMaxZoomFromImageSize(imgSize, fallbackCfg.maxZoom);

            setMapConfig({
              worldSize: wSize,
              imageSize: imgSize,
              multiplier: mult,
              maxZoom: computedMaxZoom,
              name: cfg.name,
              worldname: cfg.worldname || worldKey,
              hasTopo: cfg.hasTopo !== false && !cfg.dumpedFromArma,
              hasTopoRelief: !!cfg.hasTopoRelief,
              hasTopoDark: !!cfg.hasTopoDark,
              hasColorRelief: !!cfg.hasColorRelief,
              dumpedFromArma: !!cfg.dumpedFromArma,
            });
            if (cfg.dumpedFromArma) {
              setBaseMapStyle('armaContour');
            } else {
              // Verify OCAP tile 0/0/0 exists; if not, switch cleanly to Arma contour/satellite
              const probe = await fetch(`/api/maps/${worldKey}/0/0/0.png`, { method: 'HEAD' }).catch(() => null);
              if (!cancelled) setBaseMapStyle(probe?.ok ? 'topo' : 'armaContour');
            }
          } else {
            const probe = await fetch(`/api/maps/${worldKey}/0/0/0.png`, { method: 'HEAD' }).catch(() => null);
            if (!cancelled) setBaseMapStyle(probe?.ok ? 'topo' : 'armaContour');
          }
        })
        .catch(() => {});

    fetch(`/api/maps/${worldKey}/locations`)
        .then(r => (r.ok ? r.json() : null))
        .then((locData: WorldLocationsData | null) => {
          if (cancelled) return;
          if (locData && (Array.isArray(locData.names) || Array.isArray(locData.symbols))) {
            setMapLocations({
              worldName: locData.worldName || worldKey,
              names: locData.names || [],
              symbols: locData.symbols || [],
            });
          } else {
            setMapLocations({ names: [], symbols: [] });
          }
        })
        .catch(() => {
          if (!cancelled) setMapLocations({ names: [], symbols: [] });
        });

    return () => {
      cancelled = true;
    };
  }, [mission]);

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    setLoading(true);
    const formData = new FormData();
    formData.append('file', file);

    try {
      const res = await fetch('/api/mission/upload', {
        method: 'POST',
        body: formData,
      });
      if (!res.ok) throw new Error('Ошибка чтения PBO');
      const data: MissionInfo = await res.json();
      initMissionState(data);
    } catch (err) {
      alert('Не удалось разобрать PBO файл: ' + err);
    } finally {
      setLoading(false);
    }
  };

  const sideGroups = useMemo(() => {
    if (!mission) return [];
    return mission.groups.filter(g => g.side === selectedSide);
  }, [mission, selectedSide]);

  const assignSquadWholeGroup = (groupId: number, clanTag: string) => {
    const group = sideGroups.find(g => g.id === groupId);
    if (!group) return;
    setUnitAssignments(prev => {
      const next = { ...prev };
      group.units.forEach(u => {
        next[u.id] = clanTag.trim();
      });
      return next;
    });
  };

  const assignSingleUnit = (unitId: number, clanTag: string) => {
    setUnitAssignments(prev => ({
      ...prev,
      [unitId]: clanTag.trim(),
    }));
  };

  const clanStats = useMemo(() => {
    const counts: Record<string, { total: number; details: Record<string, number> }> = {};
    let totalSideSlots = 0;
    let bookedSlots = 0;

    sideGroups.forEach(g => {
      g.units.forEach(u => {
        totalSideSlots++;
        const clan = unitAssignments[u.id]?.trim();
        if (clan) {
          bookedSlots++;
          if (!counts[clan]) counts[clan] = { total: 0, details: {} };
          counts[clan].total++;
          counts[clan].details[g.callSign] = (counts[clan].details[g.callSign] || 0) + 1;
        }
      });
    });

    return {
      totalSideSlots,
      bookedSlots,
      freeSlots: totalSideSlots - bookedSlots,
      clans: Object.entries(counts).sort((a, b) => b[1].total - a[1].total),
    };
  }, [sideGroups, unitAssignments]);

  const exportTableToPng = async () => {
    if (!bookingTableRef.current) return;
    try {
      const dataUrl = await toPng(bookingTableRef.current, {
        backgroundColor: '#0f172a',
        pixelRatio: 2,
      });
      const link = document.createElement('a');
      link.download = `${mission?.name || 'plan'}_${selectedSide}_booking.png`;
      link.href = dataUrl;
      link.click();
    } catch (err) {
      alert('Ошибка создания PNG: ' + err);
    }
  };

  const buildRosterRows = () => {
    if (!mission) return [];
    const rows: string[][] = [
      ['Side', 'CallSign', 'SquadDescription', 'SlotIndex', 'Role', 'PrimaryWeapon', 'ClanOrPlayer', 'UnitId'],
    ];
    for (const g of mission.groups.filter(gr => !selectedSide || gr.side === selectedSide)) {
      g.units.forEach((u, idx) => {
        const wName = u.primaryWeapon ? (assetNames[u.primaryWeapon] || u.primaryWeapon) : '';
        rows.push([
          g.side,
          g.callSign,
          g.squadDescription || '',
          String(idx + 1),
          u.roleDescription || u.vehicleClass,
          wName,
          unitAssignments[u.id] || '',
          String(u.id),
        ]);
      });
    }
    return rows;
  };

  const copyRosterForGoogleSheets = () => {
    const rows = buildRosterRows();
    if (rows.length <= 1) return;
    const tsv = rows
        .map(r => r.map(cell => String(cell ?? '').replace(/[\t\r\n]+/g, ' ').trim()).join('\t'))
        .join('\n');
    navigator.clipboard.writeText(tsv);
    alert('Расстановка скопирована (TSV) — нажмите Ctrl+V прямо в ячейку Google Таблиц или Excel!');
  };

  const exportRosterCsv = () => {
    const rows = buildRosterRows();
    if (rows.length <= 1) return;
    const escCsv = (val: string) => {
      const s = String(val ?? '');
      return /[",\r\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const csv = '\uFEFF' + rows.map(r => r.map(escCsv).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(mission?.name || 'mission').replace(/[^a-zA-Z0-9а-яА-ЯёЁ_-]+/g, '_')}_${selectedSide}_roster.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const parseDelimitedLine = (line: string, delim: string): string[] => {
    const out: string[] = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (inQuotes) {
        if (ch === '"' && line[i + 1] === '"') {
          cur += '"';
          i++;
        } else if (ch === '"') {
          inQuotes = false;
        } else {
          cur += ch;
        }
      } else if (ch === '"') {
        inQuotes = true;
      } else if (ch === delim) {
        out.push(cur.trim());
        cur = '';
      } else {
        cur += ch;
      }
    }
    out.push(cur.trim());
    return out;
  };

  const applyRosterImportText = (rawText: string) => {
    if (!mission || !rawText.trim()) return;
    const lines = rawText.replace(/^\uFEFF/, '').split(/\r?\n/).filter(l => l.trim().length > 0);
    if (lines.length === 0) return;

    const firstLine = lines[0];
    const delim = firstLine.includes('\t') ? '\t' : firstLine.split(';').length > firstLine.split(',').length ? ';' : ',';
    const parsedRows = lines.map(l => parseDelimitedLine(l, delim));

    let startIdx = 0;
    let colSide = 0, colCallSign = 1, colSlot = 3, colTag = 6, colUnitId = 7;
    const header = parsedRows[0].map(h => h.toLowerCase());
    if (header.some(h => h.includes('callsign') || h.includes('позывной') || h.includes('unitid') || h.includes('отряд') || h.includes('clan'))) {
      startIdx = 1;
      const findCol = (keys: string[], fallback: number) => {
        const idx = header.findIndex(h => keys.some(k => h.includes(k)));
        return idx >= 0 ? idx : fallback;
      };
      colSide = findCol(['side', 'сторон'], 0);
      colCallSign = findCol(['callsign', 'позывн', 'отделен'], 1);
      colSlot = findCol(['slotindex', 'slot', '№', 'номер'], 3);
      colTag = findCol(['clan', 'player', 'отряд', 'игрок', 'тег', 'tag'], parsedRows[0].length >= 7 ? 6 : parsedRows[0].length - 1);
      colUnitId = findCol(['unitid', 'id'], -1);
    } else if (parsedRows[0].length === 2) {
      // Упрощённый двухколоночный формат из таблиц: Позывной | Отряд
      colCallSign = 0;
      colTag = 1;
      colSlot = -1;
      colUnitId = -1;
    }

    const byUnitId = new Map<number, number>();
    mission.groups.forEach(g => g.units.forEach(u => byUnitId.set(u.id, u.id)));

    let applied = 0;
    const nextAssignments = { ...unitAssignments };

    for (let r = startIdx; r < parsedRows.length; r++) {
      const cols = parsedRows[r];
      const tag = (cols[colTag] ?? '').trim().replace(/^\[|\]$/g, '');
      const uid = colUnitId >= 0 ? Number(cols[colUnitId]) : NaN;
      if (Number.isInteger(uid) && byUnitId.has(uid)) {
        nextAssignments[uid] = tag;
        applied++;
        continue;
      }

      const cs = (cols[colCallSign] ?? '').trim().toLowerCase();
      if (!cs) continue;
      const rowSide = colSide >= 0 ? (cols[colSide] ?? '').trim().toUpperCase() : '';
      const group = mission.groups.find(
          g =>
              (!rowSide || g.side.toUpperCase() === rowSide || g.side.toUpperCase() === selectedSide.toUpperCase()) &&
              g.callSign.trim().toLowerCase() === cs
      );
      if (!group) continue;

      const slotNum = colSlot >= 0 ? Number(cols[colSlot]) : NaN;
      if (Number.isInteger(slotNum) && slotNum >= 1 && slotNum <= group.units.length) {
        nextAssignments[group.units[slotNum - 1].id] = tag;
        applied++;
      } else {
        group.units.forEach(u => {
          nextAssignments[u.id] = tag;
          applied++;
        });
      }
    }

    if (applied === 0) {
      alert('Не удалось сопоставить ни одного слота. Проверьте колонки CallSign / UnitId / ClanOrPlayer.');
      return;
    }
    setUnitAssignments(nextAssignments);
    setRosterImportModalOpen(false);
    setRosterImportText('');
    alert(`Импортировано назначений слотов: ${applied}`);
  };

  const copyBookingAsText = () => {
    const lines: string[] = [`**${mission?.name} (${selectedSide})**`, ''];
    sideGroups.forEach(g => {
      const groupClans: Record<string, number> = {};
      g.units.forEach(u => {
        const c = unitAssignments[u.id] || 'Свободно';
        groupClans[c] = (groupClans[c] || 0) + 1;
      });
      const summary = Object.entries(groupClans)
          .map(([c, cnt]) => (Object.keys(groupClans).length === 1 ? `[${c}]` : `[${c}: ${cnt}]`))
          .join(' + ');
      lines.push(`**${g.callSign}** (${g.squadDescription || 'Пехота'}, ${g.units.length} сл.) — ${summary}`);
    });
    navigator.clipboard.writeText(lines.join('\n'));
    alert('Таблица скопирована в буфер обмена для Discord!');
  };

  const exportSwtArray = () => {
    const swtItems = planMarkers.map(m => {
      const pos =
          m.swtTypeIndex === -4
              ? [Number(m.x.toFixed(2)), Number(m.y.toFixed(2)), 0]
              : [Number(m.x.toFixed(2)), Number(m.y.toFixed(2))];

      let scaleField: number | number[] = 1;
      if (m.swtTypeIndex === -2 || m.swtTypeIndex === -3) {
        scaleField = [Number(m.scaleX.toFixed(2)), Number(m.scaleY.toFixed(2))];
      } else if (m.swtTypeIndex === -4) {
        scaleField = 0;
      } else {
        scaleField = Number(m.scaleX.toFixed(2));
      }

      const polyField =
          m.swtTypeIndex === -4 && m.polyCoords.length > 0
              ? m.polyCoords.map(n => Number(n.toFixed(2)))
              : [];

      return JSON.stringify([
        m.text || '',
        pos,
        m.swtTypeIndex,
        m.swtColorIndex,
        Number(m.angle.toFixed(2)),
        scaleField,
        '',
        polyField,
      ]);
    });

    const result = `[${swtItems.join(',')}]`;
    setSwtArrayText(result);
    navigator.clipboard.writeText(result);
  };

  const importSwtArray = () => {
    if (!swtArrayText.trim()) return;
    try {
      const parsed = JSON.parse(swtArrayText.trim());
      if (!Array.isArray(parsed)) throw new Error('Ожидался JSON-массив SWT.');

      const imported: SwtPlanMarker[] = [];
      for (const item of parsed) {
        if (!Array.isArray(item) || item.length < 4) continue;
        const text = String(item[0] ?? '');
        const pos = Array.isArray(item[1]) ? item[1] : [0, 0];
        const x = Number(pos[0] ?? 0);
        const y = Number(pos[1] ?? 0);
        if (!Number.isFinite(x) || !Number.isFinite(y)) continue;

        const typeIdx = Number(item[2] ?? 0);
        const colorIdx = Number(item[3] ?? 12);
        const angle = Number(item[4] ?? 0);
        const sizeOrDims = item[5];
        const rawPoly = Array.isArray(item[7]) ? item[7].map(Number) : [];
        const cleanPoly: number[] = [];
        for (let i = 0; i + 1 < rawPoly.length; i += 2) {
          if (Number.isFinite(rawPoly[i]) && Number.isFinite(rawPoly[i + 1])) {
            cleanPoly.push(rawPoly[i], rawPoly[i + 1]);
          }
        }

        let scaleX = 1;
        let scaleY = 1;
        if (Array.isArray(sizeOrDims) && sizeOrDims.length >= 2) {
          scaleX = Number(sizeOrDims[0] ?? 25);
          scaleY = Number(sizeOrDims[1] ?? 25);
        } else if (typeof sizeOrDims === 'number' && sizeOrDims > 0) {
          scaleX = sizeOrDims;
          scaleY = sizeOrDims;
        }

        const colorDef = getSwtColorByIdx(colorIdx, colorCatalog);
        imported.push({
          id: crypto.randomUUID(),
          text,
          x,
          y,
          swtTypeIndex: typeIdx,
          swtColorIndex: colorIdx,
          color: colorIdx === 0 ? 'Default' : colorDef.hex,
          angle: Number.isFinite(angle) ? angle : 0,
          scaleX: Number.isFinite(scaleX) ? scaleX : 1,
          scaleY: Number.isFinite(scaleY) ? scaleY : 1,
          polyCoords: cleanPoly,
        });
      }

      if (imported.length === 0) {
        alert('Не удалось распознать маркеры в массиве.');
        return;
      }
      setPlanMarkers(prev => [...prev, ...imported]);
    } catch (e) {
      alert('Ошибка разбора массива SWT: ' + e);
    }
  };

  useEffect(() => {
    if (planning3d || activeTab !== 'map' || !mission || !mapContainerRef.current) return;

    if (leafletMapRef.current) {
      leafletMapRef.current.remove();
      leafletMapRef.current = null;setPlanningMap(null);
    }

    const currentWorldSize = mapConfig.worldSize;
    const maxZoom = mapConfig.maxZoom;
    const multiplier = mapConfig.multiplier || 1;

    const scale = Math.pow(2, maxZoom) / multiplier;
    const factor = 1 / scale;
    const offsetY = tileAlignMode === 'imageSize' ? 256 : currentWorldSize * factor;

    const armaCrs = L.extend({}, L.CRS.Simple, {
      transformation: new L.Transformation(factor, 0, -factor, offsetY),
    });

    const map = L.map(mapContainerRef.current, {
      crs: armaCrs,
      preferCanvas: true,
      minZoom: 0,
      maxZoom: Math.max(maxZoom + 3, 9),
      zoomSnap: 0.5,
      doubleClickZoom: false,
      boxZoom: false,
      keyboard: false,
    });
    leafletMapRef.current = map;setPlanningMap(map);

    const bounds: L.LatLngBoundsExpression = [
      [0, 0],
      [currentWorldSize, currentWorldSize],
    ];

    // Единый слой подложки (без одновременного рендера спутника под белыми PNG-тайлами!)
    const basePane = map.createPane('baseMapPane');
    basePane.style.zIndex = '150';
    const baseGroup = L.layerGroup().addTo(map);
    baseLayerGroupRef.current = baseGroup;

    // Слой населённых пунктов, рек, высот и ванильных значков карты
    const locPane = map.createPane('mapLocationsPane');
    locPane.style.zIndex = '320';
    locPane.style.pointerEvents = 'none';
    const locGroup = L.layerGroup().addTo(map);
    locationsLayerGroupRef.current = locGroup;

    const grid1kmGroup = L.layerGroup().addTo(map);
    const grid100mGroup = L.layerGroup();

    L.rectangle(bounds, {
      color: '#475569',
      weight: 1.5,
      fill: false,
      interactive: false,
    }).addTo(grid1kmGroup);

    for (let i = 0; i <= currentWorldSize; i += 1000) {
      L.polyline([[0, i], [currentWorldSize, i]], {
        color: 'rgba(0, 0, 0, 0.28)',
        weight: 1,
        interactive: false,
      }).addTo(grid1kmGroup);

      L.polyline([[i, 0], [i, currentWorldSize]], {
        color: 'rgba(0, 0, 0, 0.28)',
        weight: 1,
        interactive: false,
      }).addTo(grid1kmGroup);
    }

    const updateFineGrid = () => {
      grid100mGroup.clearLayers();
      if (map.getZoom() < maxZoom - 2) {
        if (map.hasLayer(grid100mGroup)) map.removeLayer(grid100mGroup);
        return;
      }
      if (!map.hasLayer(grid100mGroup)) grid100mGroup.addTo(map);

      const viewBounds = map.getBounds();
      const startX = Math.max(0, Math.floor(viewBounds.getWest() / 100) * 100);
      const endX = Math.min(currentWorldSize, Math.ceil(viewBounds.getEast() / 100) * 100);
      const startY = Math.max(0, Math.floor(viewBounds.getSouth() / 100) * 100);
      const endY = Math.min(currentWorldSize, Math.ceil(viewBounds.getNorth() / 100) * 100);

      for (let x = startX; x <= endX; x += 100) {
        if (x % 1000 === 0) continue;
        L.polyline([[startY, x], [endY, x]], {
          color: 'rgba(0, 0, 0, 0.15)',
          weight: 0.8,
          interactive: false,
        }).addTo(grid100mGroup);
      }
      for (let y = startY; y <= endY; y += 100) {
        if (y % 1000 === 0) continue;
        L.polyline([[y, startX], [y, endX]], {
          color: 'rgba(0, 0, 0, 0.15)',
          weight: 0.8,
          interactive: false,
        }).addTo(grid100mGroup);
      }
    };

    map.on('zoomend moveend', updateFineGrid);
    map.fitBounds(bounds);

    mission.markers.forEach(m => {
      if (!m.position || m.position.length < 3) return;
      const x = Number(m.position[0]);
      const y = Number(m.position[2]);
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;

      const angle = Number((m as any).angle ?? (m as any).Angle ?? (m as any).dir ?? 0);
      const colorHexOrDefault = getMissionMarkerColorHex(m.colorName, colorCatalog);
      const shapeColorHex = colorHexOrDefault === 'Default' ? '#0f172a' : colorHexOrDefault;
      const alpha = m.alpha ?? 1;

      if (m.markerType === 'RECTANGLE') {
        const corners = getRotatedRectLatLngs(x, y, m.widthA || 1, m.heightB || 1, angle);
        L.polygon(corners, {
          color: shapeColorHex,
          weight: 2,
          fillColor: shapeColorHex,
          fillOpacity: 0.25 * alpha,
          interactive: false,
        }).addTo(map);
      } else if (m.markerType === 'ELLIPSE') {
        const pts = getRotatedEllipseLatLngs(x, y, m.widthA || 1, m.heightB || 1, angle);
        L.polygon(pts, {
          color: shapeColorHex,
          weight: 2,
          fillColor: shapeColorHex,
          fillOpacity: 0.25 * alpha,
          interactive: false,
        }).addTo(map);
      } else {
        const iconTypeLower = (m.iconType || '').toLowerCase();
        if ((iconTypeLower === 'empty' || iconTypeLower === '') && !m.text) return;

        const icon = L.divIcon({
          className: '',
          iconSize: [0, 0],
          iconAnchor: [0, 0],
          html: renderMarkerHtml(m.iconType || 'hd_dot', colorHexOrDefault, m.text, angle, 0.85, markerCatalog),
        });
        L.marker([y, x], { icon, interactive: false }).addTo(map);
      }
    });

    const measureLayer = L.layerGroup().addTo(map);
    measureLayerGroupRef.current = measureLayer;

    const planLayer = L.layerGroup().addTo(map);
    planLayerGroupRef.current = planLayer;

    const previewLayer = L.layerGroup().addTo(map);

    map.on('dblclick', (e: L.LeafletMouseEvent) => {
      L.DomEvent.stopPropagation(e);
      if (!e.latlng || !Number.isFinite(e.latlng.lat) || !Number.isFinite(e.latlng.lng)) return;
      if (mapToolRef.current === 'ruler') {
        setRulerFinished(true);
        return;
      }
      if (mapToolRef.current !== 'pan') return;

      setPopupModal({x:Number(e.latlng.lng.toFixed(2)),y:Number(e.latlng.lat.toFixed(2)),screenX:e.originalEvent.clientX,screenY:e.originalEvent.clientY});
    });

    map.on('click', (e: L.LeafletMouseEvent) => {
      if (!e.latlng || !Number.isFinite(e.latlng.lat) || !Number.isFinite(e.latlng.lng)) return;
      const orig = e.originalEvent;
      if (orig.ctrlKey || orig.shiftKey || orig.altKey) return;
      const px = Number(e.latlng.lng.toFixed(1));
      const py = Number(e.latlng.lat.toFixed(1));

      if (mapToolRef.current === 'ruler') {
        setRulerPoints(prev => {
          if (rulerFinishedRef.current) {
            setRulerFinished(false);
            return [{ x: px, y: py }];
          }
          const last = prev[prev.length - 1];
          if (last && Math.hypot(px - last.x, py - last.y) < 0.5) return prev;
          return [...prev, { x: px, y: py }];
        });
      } else if (mapToolRef.current === 'circle') {
        const fixedR = fixedCircleRadiusRef.current;
        if (fixedR > 0) {
          setRangeCircles(prev => [
            ...prev,
            { id: crypto.randomUUID(), x: px, y: py, radius: fixedR, color: '#38bdf8' },
          ]);
          setCircleCenter(null);
        } else if (!circleCenterRef.current) {
          setCircleCenter({ x: px, y: py });
        } else {
          const c = circleCenterRef.current;
          const r = Math.round(Math.hypot(px - c.x, py - c.y) * 10) / 10;
          if (r >= 1) {
            setRangeCircles(prev => [
              ...prev,
              { id: crypto.randomUUID(), x: c.x, y: c.y, radius: r, color: '#38bdf8' },
            ]);
          }
          setCircleCenter(null);
        }
      }
    });

    map.on('contextmenu', (e: L.LeafletMouseEvent) => {
      if (mapToolRef.current === 'ruler') {
        L.DomEvent.stopPropagation(e);
        setRulerFinished(false);
        setRulerPoints(prev => prev.slice(0, -1));
      } else if (mapToolRef.current === 'circle' && circleCenterRef.current) {
        L.DomEvent.stopPropagation(e);
        setCircleCenter(null);
      }
    });

    let drawMode: 'freeLine' | 'straightLine' | 'rectStrip' | 'ellipse' | null = null;
    let startPt: { x: number; y: number } | null = null;
    let currentPt: { x: number; y: number } | null = null;
    let freeCoords: number[] = [];
    let stripHalfWidth = 18;

    const redrawPreview = () => {
      previewLayer.clearLayers();
      if (!drawMode || !startPt || !currentPt) return;
      const colorHex = getSwtColorByIdx(activeColorRef.current, colorCatalogRef.current).hex;

      if (drawMode === 'freeLine' || drawMode === 'straightLine') {
        const latlngs: [number, number][] = [];
        for (let i = 0; i + 1 < freeCoords.length; i += 2) {
          const px = freeCoords[i];
          const py = freeCoords[i + 1];
          if (Number.isFinite(px) && Number.isFinite(py)) {
            latlngs.push([py, px]);
          }
        }
        if (latlngs.length >= 2) {
          L.polyline(latlngs, { color: colorHex, weight: 3.5, interactive: false }).addTo(previewLayer);
        }
      } else if (drawMode === 'rectStrip') {
        const dx = currentPt.x - startPt.x;
        const dy = currentPt.y - startPt.y;
        const len = Math.hypot(dx, dy);
        if (len > 2) {
          const cx = (startPt.x + currentPt.x) / 2;
          const cy = (startPt.y + currentPt.y) / 2;
          const angle = ((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 360;
          const corners = getRotatedRectLatLngs(cx, cy, stripHalfWidth, len / 2, angle);
          L.polygon(corners, {
            color: colorHex,
            fillColor: colorHex,
            fillOpacity: 0.45,
            weight: 2,
            interactive: false,
          }).addTo(previewLayer);
        }
      } else if (drawMode === 'ellipse') {
        const cx = (startPt.x + currentPt.x) / 2;
        const cy = (startPt.y + currentPt.y) / 2;
        const rx = Math.max(5, Math.abs(currentPt.x - startPt.x) / 2);
        const ry = Math.max(5, Math.abs(currentPt.y - startPt.y) / 2);
        const pts = getRotatedEllipseLatLngs(cx, cy, rx, ry, 0);
        L.polygon(pts, {
          color: colorHex,
          fillColor: colorHex,
          fillOpacity: 0.45,
          weight: 2,
          interactive: false,
        }).addTo(previewLayer);
      }
    };

    const handleAltWidthExpand = (ev: KeyboardEvent) => {
      if (drawMode === 'rectStrip' && ev.key === 'Alt') {
        ev.preventDefault();
        stripHalfWidth = Math.min(300, stripHalfWidth + 12);
        redrawPreview();
      }
    };

    const finishDrawing = () => {
      if (!drawMode || !startPt || !currentPt) return;
      const mode = drawMode;
      const sPt = { ...startPt };
      const cPt = { ...currentPt };
      const coordsCopy = [...freeCoords];

      drawMode = null;
      startPt = null;
      currentPt = null;
      freeCoords = [];

      previewLayer.clearLayers();
      map.dragging.enable();

      const colorIdx = activeColorRef.current;
      const colorHex = getSwtColorByIdx(colorIdx, colorCatalogRef.current).hex;

      if (mode === 'freeLine' || mode === 'straightLine') {
        if (coordsCopy.length >= 4) {
          setPlanMarkers(prev => [
            ...prev,
            {
              id: crypto.randomUUID(),
              text: '',
              x: coordsCopy[0],
              y: coordsCopy[1],
              swtTypeIndex: -4,
              swtColorIndex: colorIdx,
              color: colorHex,
              angle: 0,
              scaleX: 0,
              scaleY: 0,
              polyCoords: coordsCopy,
            },
          ]);
        }
      } else if (mode === 'rectStrip') {
        const dx = cPt.x - sPt.x;
        const dy = cPt.y - sPt.y;
        const len = Math.hypot(dx, dy);
        if (len >= 5) {
          const cx = (sPt.x + cPt.x) / 2;
          const cy = (sPt.y + cPt.y) / 2;
          const angle = ((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 360;
          setPlanMarkers(prev => [
            ...prev,
            {
              id: crypto.randomUUID(),
              text: '',
              x: cx,
              y: cy,
              swtTypeIndex: -2,
              swtColorIndex: colorIdx,
              color: colorHex,
              angle,
              scaleX: stripHalfWidth,
              scaleY: len / 2,
              polyCoords: [],
            },
          ]);
        }
      } else if (mode === 'ellipse') {
        const cx = (sPt.x + cPt.x) / 2;
        const cy = (sPt.y + cPt.y) / 2;
        const rx = Math.max(8, Math.abs(cPt.x - sPt.x) / 2);
        const ry = Math.max(8, Math.abs(cPt.y - sPt.y) / 2);
        setPlanMarkers(prev => [
          ...prev,
          {
            id: crypto.randomUUID(),
            text: '',
            x: cx,
            y: cy,
            swtTypeIndex: -3,
            swtColorIndex: colorIdx,
            color: colorHex,
            angle: 0,
            scaleX: rx,
            scaleY: ry,
            polyCoords: [],
          },
        ]);
      }
    };

    window.addEventListener('keydown', handleAltWidthExpand);
    window.addEventListener('mouseup', finishDrawing);

    map.on('mousedown', (e: L.LeafletMouseEvent) => {
      const orig = e.originalEvent;
      if (orig.button !== 0 || !e.latlng) return;

      const x = Number(e.latlng.lng.toFixed(2));
      const y = Number(e.latlng.lat.toFixed(2));
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;

      if (orig.ctrlKey && orig.shiftKey) {
        drawMode = 'straightLine';
      } else if (orig.ctrlKey) {
        drawMode = 'freeLine';
      } else if (orig.shiftKey && orig.altKey) {
        drawMode = 'ellipse';
      } else if (orig.shiftKey) {
        drawMode = 'rectStrip';
        stripHalfWidth = 18;
      } else {
        return;
      }

      L.DomEvent.preventDefault(orig);
      map.dragging.disable();
      startPt = { x, y };
      currentPt = { x, y };
      freeCoords = [x, y];
    });

    map.on('mousemove', (e: L.LeafletMouseEvent) => {
      if (!e.latlng) return;
      const x = Number(e.latlng.lng.toFixed(2));
      const y = Number(e.latlng.lat.toFixed(2));
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;

      if (cursorBadge.current) cursorBadge.current.textContent = `[X: ${Math.round(x)}, Y: ${Math.round(y)}]`;
      // Panning must not rerender the complete mission UI on every mouse move.
      if (mapToolRef.current !== 'pan') {
        if (cursorFrame.current !== null) cancelAnimationFrame(cursorFrame.current);
        cursorFrame.current = requestAnimationFrame(() => { cursorFrame.current = null; setCursorPos({ x, y }); });
      }

      if (!drawMode || !startPt) return;
      currentPt = { x, y };

      if (drawMode === 'freeLine') {
        const lastX = freeCoords[freeCoords.length - 2];
        const lastY = freeCoords[freeCoords.length - 1];
        if (Math.hypot(x - lastX, y - lastY) >= 8) {
          freeCoords.push(x, y);
        }
      } else if (drawMode === 'straightLine') {
        freeCoords = [startPt.x, startPt.y, x, y];
      }

      redrawPreview();
    });

    map.on('mouseup', finishDrawing);

    return () => {
      window.removeEventListener('keydown', handleAltWidthExpand);
      window.removeEventListener('mouseup', finishDrawing);
      if (cursorFrame.current !== null) cancelAnimationFrame(cursorFrame.current);
      cursorFrame.current = null;
      baseLayerGroupRef.current = null;
      locationsLayerGroupRef.current = null;
      measureLayerGroupRef.current = null;
      map.remove();
      leafletMapRef.current = null;setPlanningMap(null);
    };
  }, [planning3d, activeTab, mission, mapConfig, tileAlignMode, markerCatalog, colorCatalog]);

  // Переключение единственного базового слоя 2D-карты (устраняет просвечивание спутника при быстром зуме)
  useEffect(() => {
    const map = planningMap;
    const baseGroup = baseLayerGroupRef.current;
    if (!map || !baseGroup || !mission) return;
    baseGroup.clearLayers();

    const worldKey = (mission.worldName || 'altis').toLowerCase().trim();
    const bounds: L.LatLngBoundsExpression = [
      [0, 0],
      [mapConfig.worldSize, mapConfig.worldSize],
    ];

    if (mapContainerRef.current) {
      mapContainerRef.current.style.backgroundColor =
          baseMapStyle === 'topoDark'
              ? '#151f2b'
              : baseMapStyle === 'satellite' || baseMapStyle === 'colorRelief'
                  ? '#0f172a'
                  : '#ebe6dc';
    }

    if (baseMapStyle === 'satellite') {
      L.imageOverlay(`/maps/${worldKey}-satellite.webp`, bounds, {
        pane: 'baseMapPane',
        attribution: 'Arma 3 Satellite / WOG',
      }).addTo(baseGroup);
      // Поверх обзорного спутника автоматически догружаются детальные тайлы из .paa слоёв карты (при открытии через WOG-Planner.exe)
      const mult = mapConfig.multiplier || 1;
      L.tileLayer(
          `/api/maps/${worldKey}/sat/{z}/{x}/{y}.jpg?maxZoom=${mapConfig.maxZoom}&mult=${mult}&ws=${mapConfig.worldSize}`,
          {
            pane: 'baseMapPane',
            minZoom: 2,
            maxNativeZoom: Math.max(mapConfig.maxZoom + 1, 8),
            maxZoom: Math.max(mapConfig.maxZoom + 3, 9),
            tileSize: 256,
            keepBuffer: 3,
            noWrap: true,
            bounds,
            errorTileUrl: TRANSPARENT_TILE_GIF,
          }
      ).addTo(baseGroup);
    } else if (baseMapStyle === 'armaContour') {
      createLiveArmaTopoGridLayer(worldKey, mapConfig, tileAlignMode).addTo(baseGroup);
    } else {
      const styleSegment =
          baseMapStyle === 'topo' ? '' : `/${baseMapStyle}`;
      L.tileLayer(`/api/maps/${worldKey}${styleSegment}/{z}/{x}/{y}.png`, {
        pane: 'baseMapPane',
        minZoom: 0,
        maxZoom: Math.max(mapConfig.maxZoom + 3, 9),
        maxNativeZoom: mapConfig.maxZoom,
        tileSize: 256,
        keepBuffer: 4,
        noWrap: true,
        bounds,
        tms: tileAlignMode === 'tms',
      }).addTo(baseGroup);
    }

    return () => {};
  }, [planningMap, mission, mapConfig, baseMapStyle, tileAlignMode]);

  // Отрисовка названий населённых пунктов, рек, высот и ванильных объектов карты (АЗС, бункеры, церкви, вышки...)
  useEffect(() => {
    const map = planningMap;
    const locGroup = locationsLayerGroupRef.current;
    if (!map || !locGroup) return;

    const isDarkMap = baseMapStyle === 'satellite' || baseMapStyle === 'topoDark';

    const updateLocationsLayer = () => {
      locGroup.clearLayers();
      if (!showMapNames && !showMapSymbols) return;

      const zoom = map.getZoom();
      const maxZoom = mapConfig.maxZoom || 6;
      const viewBounds = map.getBounds().pad(0.15);
      const boxes: { x: number; y: number; w: number; h: number }[] = [];

      const collides = (x: number, y: number, w: number, h: number) => {
        for (const b of boxes) {
          if (Math.abs(x - b.x) * 2 < w + b.w && Math.abs(y - b.y) * 2 < h + b.h) return true;
        }
        return false;
      };

      // 1. Ванильные значки карты (бункеры, АЗС, церкви, радиовышки, водонапорные башни и т.д.)
      if (showMapSymbols && zoom >= Math.max(2, maxZoom - 3.5)) {
        const symSize = zoom >= maxZoom ? 18 : zoom >= maxZoom - 1.5 ? 15 : 13;
        for (const sym of mapLocations.symbols) {
          if (!viewBounds.contains([sym.y, sym.x])) continue;
          const pt = map.latLngToContainerPoint([sym.y, sym.x]);
          if (collides(pt.x, pt.y, symSize + 2, symSize + 2)) continue;
          const assetPath = markerAssets[sym.icon.toLowerCase()];
          const iconSrc = assetPath ? `/${assetPath}` : `/api/assets/icon/${encodeURIComponent(sym.icon)}`;
          boxes.push({ x: pt.x, y: pt.y, w: symSize + 2, h: symSize + 2 });

          const icon = L.divIcon({
            className: '',
            iconSize: [symSize, symSize],
            iconAnchor: [symSize / 2, symSize / 2],
            html: `<img src="${iconSrc}" alt="${sym.title}" title="${sym.title} [${Math.round(sym.x)}, ${Math.round(sym.y)}]" style="width:${symSize}px;height:${symSize}px;object-fit:contain;opacity:0.86;pointer-events:auto;filter:${isDarkMap ? 'invert(1) drop-shadow(0 1px 2px rgba(0,0,0,0.9))' : 'drop-shadow(0 0 1px rgba(255,255,255,0.85))'}" onerror="this.style.display='none'" />`,
          });
          L.marker([sym.y, sym.x], { icon, pane: 'mapLocationsPane', interactive: false }).addTo(locGroup);
        }
      }

      // 2. Географические названия (столицы, города, деревни, реки/бухты, высоты, аэродромы)
      if (showMapNames) {
        const rankOf = (t: string) => {
          const tl = (t || '').toLowerCase();
          if (tl.includes('capital')) return 1;
          if (tl.includes('city')) return 2;
          if (tl.includes('airport') || tl.includes('strategic')) return 3;
          if (tl.includes('village')) return 4;
          if (tl.includes('marine') || tl.includes('water')) return 5;
          if (tl.includes('hill') || tl.includes('mount')) return 6;
          return 7;
        };

        const sortedNames = [...mapLocations.names]
            .filter(n => n.name && viewBounds.contains([n.y, n.x]))
            .sort((a, b) => rankOf(a.type) - rankOf(b.type));

        for (const loc of sortedNames) {
          const rank = rankOf(loc.type);
          if (rank === 4 && zoom < Math.max(1.5, maxZoom - 4.5)) continue;
          if (rank === 5 && zoom < Math.max(1.5, maxZoom - 4)) continue;
          if (rank >= 6 && zoom < Math.max(2.5, maxZoom - 3)) continue;

          const fontSize =
              rank === 1 ? 14.5 : rank === 2 ? 13 : rank <= 4 ? 11.5 : rank === 5 ? 11.5 : 10.5;
          const pt = map.latLngToContainerPoint([loc.y, loc.x]);
          const estW = loc.name.length * (fontSize * 0.62) + 12;
          const estH = fontSize + 6;
          if (collides(pt.x, pt.y, estW, estH)) continue;
          boxes.push({ x: pt.x, y: pt.y, w: estW, h: estH });

          const safeTitle = loc.name
              .replace(/&/g, '&amp;')
              .replace(/</g, '&lt;')
              .replace(/>/g, '&gt;');
          const isWater = rank === 5;
          const isHill = rank === 6;
          const textColor = isWater
              ? (isDarkMap ? '#7dd3fc' : '#1d4ed8')
              : isHill
                  ? (isDarkMap ? '#d6d3d1' : '#57534e')
                  : (isDarkMap ? '#f8fafc' : '#111827');
          const halo = isDarkMap
              ? '-1px -1px 2px #020617, 1px -1px 2px #020617, -1px 1px 2px #020617, 1px 1px 2px #020617'
              : '-1px -1px 0 rgba(255,255,255,0.92), 1px -1px 0 rgba(255,255,255,0.92), -1px 1px 0 rgba(255,255,255,0.92), 1px 1px 0 rgba(255,255,255,0.92), 0 1px 3px rgba(255,255,255,0.8)';

          const icon = L.divIcon({
            className: '',
            iconSize: [0, 0],
            iconAnchor: [0, 0],
            html: `<div style="transform:translate(-50%,-50%);white-space:nowrap;pointer-events:none;user-select:none;font-size:${fontSize}px;font-weight:${rank <= 2 ? 800 : rank <= 4 ? 700 : 600};font-style:${isWater ? 'italic' : 'normal'};letter-spacing:${rank === 1 ? '0.04em' : '0.01em'};color:${textColor};text-shadow:${halo};">${isHill ? '▲ ' : ''}${safeTitle}</div>`,
          });
          L.marker([loc.y, loc.x], { icon, pane: 'mapLocationsPane', interactive: false }).addTo(locGroup);
        }
      }
    };

    updateLocationsLayer();
    map.on('zoomend moveend', updateLocationsLayer);
    return () => {
      map.off('zoomend moveend', updateLocationsLayer);
      locGroup.clearLayers();
    };
  }, [planningMap, mapConfig.maxZoom, mapLocations, showMapNames, showMapSymbols, baseMapStyle]);

  // Горячие клавиши для 2D-линейки и кругов (Escape / Backspace / Enter)
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      const tag = (document.activeElement?.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
      if (planning3d || activeTab !== 'map') return;
      if (ev.key === 'Escape') {
        if (mapTool === 'ruler') {
          setRulerPoints([]);
          setRulerFinished(false);
        } else if (mapTool === 'circle') {
          setCircleCenter(null);
        }
      } else if (ev.key === 'Backspace' && mapTool === 'ruler') {
        ev.preventDefault();
        setRulerFinished(false);
        setRulerPoints(prev => prev.slice(0, -1));
      } else if (ev.key === 'Enter' && mapTool === 'ruler' && rulerPoints.length >= 2) {
        ev.preventDefault();
        setRulerFinished(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [planning3d, activeTab, mapTool, rulerPoints.length]);

  // Отрисовка многосегментной 2D-линейки с азимутом/компасом и кругов радиуса
  useEffect(() => {
    const mLayer = measureLayerGroupRef.current;
    const map = planningMap;
    if (!mLayer || !map) return;
    mLayer.clearLayers();

    // 1. Круги по радиусу (сохранённые + живое превью от курсора)
    for (const c of rangeCircles) {
      const pts = getRotatedEllipseLatLngs(c.x, c.y, c.radius, c.radius, 0);
      const poly = L.polygon(pts, {
        color: c.color || '#38bdf8',
        weight: 2,
        dashArray: '6 4',
        fillColor: c.color || '#38bdf8',
        fillOpacity: 0.08,
      }).addTo(mLayer);
      poly.on('contextmenu', (ev: L.LeafletMouseEvent) => {
        L.DomEvent.stopPropagation(ev);
        setRangeCircles(prev => prev.filter(item => item.id !== c.id));
      });
      const badge = L.divIcon({
        className: '',
        iconSize: [0, 0],
        iconAnchor: [0, 0],
        html: `<div style="transform:translate(-50%,-110%);background:rgba(15,23,42,0.9);border:1px solid #38bdf8;color:#e0f2fe;padding:1px 6px;border-radius:4px;font:600 11px/1.3 ui-monospace,monospace;white-space:nowrap;pointer-events:none;">R = ${formatDistance(c.radius)} · Ø ${formatDistance(c.radius * 2)}</div>`,
      });
      L.marker([c.y + c.radius, c.x], { icon: badge, interactive: false }).addTo(mLayer);
    }

    if (mapTool === 'circle' && circleCenter && cursorPos) {
      const r = fixedCircleRadius > 0 ? fixedCircleRadius : Math.hypot(cursorPos.x - circleCenter.x, cursorPos.y - circleCenter.y);
      if (r >= 1) {
        const az = compassBearing([circleCenter.x, circleCenter.y], [cursorPos.x, cursorPos.y]);
        const pts = getRotatedEllipseLatLngs(circleCenter.x, circleCenter.y, r, r, 0);
        L.polygon(pts, {
          color: '#7dd3fc',
          weight: 2,
          dashArray: '4 4',
          fillColor: '#38bdf8',
          fillOpacity: 0.12,
          interactive: false,
        }).addTo(mLayer);
        L.polyline(
            [
              [circleCenter.y, circleCenter.x],
              [cursorPos.y, cursorPos.x],
            ],
            { color: '#bae6fd', weight: 1.8, dashArray: '4 4', interactive: false }
        ).addTo(mLayer);
        const previewBadge = L.divIcon({
          className: '',
          iconSize: [0, 0],
          iconAnchor: [0, 0],
          html: `<div style="transform:translate(-50%,-130%);background:rgba(12,74,110,0.92);border:1px solid #7dd3fc;color:#f0f9ff;padding:2px 7px;border-radius:4px;font:700 11.5px/1.3 ui-monospace,monospace;white-space:nowrap;pointer-events:none;">R = ${formatDistance(r)} · ${formatAzimuth(az, 'ru')}</div>`,
        });
        L.marker([cursorPos.y, cursorPos.x], { icon: previewBadge, interactive: false }).addTo(mLayer);
      }
    }

    // 2. Многосегментная ломаная линейка с компасом (азимутом) и суммарной дистанцией
    const chain =
        mapTool === 'ruler' && !rulerFinished && rulerPoints.length > 0 && cursorPos
            ? [...rulerPoints, cursorPos]
            : rulerPoints;

    if (chain.length > 0) {
      if (chain.length >= 2) {
        L.polyline(
            chain.map(p => [p.y, p.x] as [number, number]),
            { color: '#facc15', weight: 3, dashArray: rulerFinished ? undefined : '7 5', interactive: false }
        ).addTo(mLayer);
      }

      chain.forEach((pt, idx) => {
        L.circleMarker([pt.y, pt.x], {
          radius: idx === 0 ? 5 : 4,
          color: '#0f172a',
          weight: 1.5,
          fillColor: idx === 0 ? '#34d399' : '#facc15',
          fillOpacity: 1,
          interactive: false,
        }).addTo(mLayer);
      });

      let totalDist = 0;
      for (let i = 1; i < chain.length; i++) {
        const a = chain[i - 1];
        const b = chain[i];
        const segLen = Math.hypot(b.x - a.x, b.y - a.y);
        if (segLen < 0.5) continue;
        totalDist += segLen;
        const az = compassBearing([a.x, a.y], [b.x, b.y]);
        const mx = (a.x + b.x) / 2;
        const my = (a.y + b.y) / 2;
        const segIcon = L.divIcon({
          className: '',
          iconSize: [0, 0],
          iconAnchor: [0, 0],
          html: `<div style="transform:translate(-50%,-120%);background:rgba(15,23,42,0.92);border:1px solid #facc15;color:#fef9c3;padding:1.5px 6px;border-radius:4px;font:600 11px/1.3 ui-monospace,monospace;white-space:nowrap;pointer-events:none;box-shadow:0 1px 4px rgba(0,0,0,0.6);">${formatDistance(segLen)} · 🧭 ${formatAzimuth(az, 'ru')}</div>`,
        });
        L.marker([my, mx], { icon: segIcon, interactive: false }).addTo(mLayer);
      }

      if (chain.length >= 3 && totalDist > 0) {
        const tip = chain[chain.length - 1];
        const totIcon = L.divIcon({
          className: '',
          iconSize: [0, 0],
          iconAnchor: [0, 0],
          html: `<div style="transform:translate(-50%,35%);background:rgba(6,78,59,0.95);border:1px solid #34d399;color:#d1fae5;padding:2px 8px;border-radius:5px;font:700 11.5px/1.3 ui-monospace,monospace;white-space:nowrap;pointer-events:none;box-shadow:0 2px 6px rgba(0,0,0,0.7);">Всего (${chain.length - 1} отр.): ${formatDistance(totalDist)}</div>`,
        });
        L.marker([tip.y, tip.x], { icon: totIcon, interactive: false }).addTo(mLayer);
      }
    }
  }, [planningMap, rangeCircles, mapTool, circleCenter, fixedCircleRadius, rulerPoints, rulerFinished, cursorPos]);

  useEffect(() => {
    const layer = planLayerGroupRef.current;
    const map = leafletMapRef.current;
    if (!layer || !map) return;
    layer.clearLayers();

    planMarkers.forEach(m => {
      if (!Number.isFinite(m.x) || !Number.isFinite(m.y)) return;

      if (m.swtTypeIndex === -4) {
        const latlngs: [number, number][] = [];
        for (let i = 0; i + 1 < m.polyCoords.length; i += 2) {
          const px = Number(m.polyCoords[i]);
          const py = Number(m.polyCoords[i + 1]);
          if (Number.isFinite(px) && Number.isFinite(py)) {
            latlngs.push([py, px]);
          }
        }
        if (latlngs.length < 2) return;

        const polyColor = m.color === 'Default' ? '#000000' : m.color;
        const poly = L.polyline(latlngs, {
          color: polyColor,
          weight: 4,
          opacity: 0.95,
        }).addTo(layer);

        poly.on('mouseover', () => {
          hoveredMarkerIdRef.current = m.id;
        });
        poly.on('mouseout', () => {
          if (hoveredMarkerIdRef.current === m.id) hoveredMarkerIdRef.current = null;
        });

        poly.on('mousedown', (ev: L.LeafletMouseEvent) => {
          if (ev.originalEvent.button !== 0 || ev.originalEvent.altKey) return;
          L.DomEvent.stopPropagation(ev);
          map.dragging.disable();
          let lastLng = ev.latlng.lng;
          let lastLat = ev.latlng.lat;

          const onMove = (moveEv: L.LeafletMouseEvent) => {
            if (!moveEv.latlng) return;
            const dx = moveEv.latlng.lng - lastLng;
            const dy = moveEv.latlng.lat - lastLat;
            lastLng = moveEv.latlng.lng;
            lastLat = moveEv.latlng.lat;
            setPlanMarkers(prev =>
                prev.map(item => {
                  if (item.id !== m.id) return item;
                  const nextCoords = item.polyCoords.map((val, idx) =>
                      idx % 2 === 0 ? val + dx : val + dy
                  );
                  return {
                    ...item,
                    x: item.x + dx,
                    y: item.y + dy,
                    polyCoords: nextCoords,
                  };
                })
            );
          };

          const onUp = () => {
            map.off('mousemove', onMove);
            map.off('mouseup', onUp);
            map.dragging.enable();
          };

          map.on('mousemove', onMove);
          map.on('mouseup', onUp);
        });
        return;
      }

      if (m.swtTypeIndex === -2 || m.swtTypeIndex === -3) {
        const pts =
            m.swtTypeIndex === -2
                ? getRotatedRectLatLngs(m.x, m.y, m.scaleX || 20, m.scaleY || 20, m.angle || 0)
                : getRotatedEllipseLatLngs(m.x, m.y, m.scaleX || 20, m.scaleY || 20, m.angle || 0);

        const shapeColor = m.color === 'Default' ? '#000000' : m.color;
        const shape = L.polygon(pts, {
          color: shapeColor,
          fillColor: shapeColor,
          fillOpacity: 0.45,
          weight: 2,
        }).addTo(layer);

        shape.on('mouseover', () => {
          hoveredMarkerIdRef.current = m.id;
        });
        shape.on('mouseout', () => {
          if (hoveredMarkerIdRef.current === m.id) hoveredMarkerIdRef.current = null;
        });

        shape.on('mousedown', (ev: L.LeafletMouseEvent) => {
          if (ev.originalEvent.button !== 0) return;
          L.DomEvent.stopPropagation(ev);
          map.dragging.disable();
          const isRotating = ev.originalEvent.altKey;
          let lastLng = ev.latlng.lng;
          let lastLat = ev.latlng.lat;

          const onMove = (moveEv: L.LeafletMouseEvent) => {
            if (!moveEv.latlng) return;
            if (isRotating) {
              const dx = moveEv.latlng.lng - m.x;
              const dy = moveEv.latlng.lat - m.y;
              const newAngle = ((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 360;
              setPlanMarkers(prev =>
                  prev.map(item => (item.id === m.id ? { ...item, angle: newAngle } : item))
              );
            } else {
              const dx = moveEv.latlng.lng - lastLng;
              const dy = moveEv.latlng.lat - lastLat;
              lastLng = moveEv.latlng.lng;
              lastLat = moveEv.latlng.lat;
              setPlanMarkers(prev =>
                  prev.map(item =>
                      item.id === m.id ? { ...item, x: item.x + dx, y: item.y + dy } : item
                  )
              );
            }
          };

          const onUp = () => {
            map.off('mousemove', onMove);
            map.off('mouseup', onUp);
            map.dragging.enable();
          };

          map.on('mousemove', onMove);
          map.on('mouseup', onUp);
        });
        return;
      }

      const icon = L.divIcon({
        className: '',
        iconSize: [0, 0],
        iconAnchor: [0, 0],
        html: renderMarkerHtml(m.swtTypeIndex, m.swtColorIndex === 0 ? 'Default' : m.color, m.text, m.angle, m.scaleX || 1, markerCatalog),
      });

      const marker = L.marker([m.y, m.x], { icon }).addTo(layer);
      marker.on('dblclick', (e:L.LeafletMouseEvent)=>{
        L.DomEvent.stopPropagation(e);
        setPopupModal({x:m.x,y:m.y,screenX:e.originalEvent.clientX,screenY:e.originalEvent.clientY,marker:m});
      });

      marker.on('mouseover', () => {
        hoveredMarkerIdRef.current = m.id;
      });
      marker.on('mouseout', () => {
        if (hoveredMarkerIdRef.current === m.id) hoveredMarkerIdRef.current = null;
      });

      marker.on('mousedown', (ev: L.LeafletMouseEvent) => {
        if (ev.originalEvent.button !== 0) return;
        L.DomEvent.stopPropagation(ev);
        map.dragging.disable();
        const isRotating = ev.originalEvent.altKey;

        const onMove = (moveEv: L.LeafletMouseEvent) => {
          if (!moveEv.latlng) return;
          if (isRotating) {
            const dx = moveEv.latlng.lng - m.x;
            const dy = moveEv.latlng.lat - m.y;
            const newAngle = ((Math.atan2(dx, dy) * 180) / Math.PI + 360) % 360;
            setPlanMarkers(prev =>
                prev.map(item => (item.id === m.id ? { ...item, angle: newAngle } : item))
            );
          } else {
            setPlanMarkers(prev =>
                prev.map(item =>
                    item.id === m.id
                        ? { ...item, x: moveEv.latlng.lng, y: moveEv.latlng.lat }
                        : item
                )
            );
          }
        };

        const onUp = () => {
          map.off('mousemove', onMove);
          map.off('mouseup', onUp);
          map.dragging.enable();
        };

        map.on('mousemove', onMove);
        map.on('mouseup', onUp);
      });
    });
  }, [planMarkers, planning3d, activeTab, mapConfig, tileAlignMode, markerCatalog]);

  const confirmPopupMarker = (marker:SwtPlanMarker|null) => {
    if(marker){
      setPlanMarkers(prev=>prev.some(m=>m.id===marker.id)?prev.map(m=>m.id===marker.id?marker:m):[...prev,marker]);
      if(marker.swtTypeIndex>=0){setActiveTypeSwtIdx(marker.swtTypeIndex);setActiveMarkerScale(marker.scaleX);}
      setActiveColorSwtIdx(marker.swtColorIndex);
      setActiveMarkerAngle(marker.angle);
    }
    setPopupModal(null);
  };

  const getGroupAssignedSummary = (groupId: number) => {
    const group = sideGroups.find(g => g.id === groupId);
    if (!group) return '';
    const tags = new Set(group.units.map(u => unitAssignments[u.id] || '').filter(Boolean));
    if (tags.size === 0) return '';
    if (tags.size === 1) return Array.from(tags)[0];
    return Array.from(tags).join(' / ');
  };

  return (
      <div className="min-h-screen flex flex-col bg-slate-950 text-slate-100">
        {/* Верхняя панель */}
        <header className="border-b border-slate-800 bg-slate-900/80 px-6 py-4 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <Crosshair className="w-7 h-7 text-emerald-400" />
            <div>
              <h1 className="text-lg font-bold tracking-wide">
                {mission ? mission.name : 'WOG Arma 3 Mission Planner'}
              </h1>
              <p className="text-xs text-slate-400">
                {mission
                    ? `Остров: ${mission.worldName} (${mapConfig.worldSize}м) | Автор: ${mission.author} | ${mission.overview}`
                    : 'Загрузите .pbo файл миссии для начала планирования'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {mission && (
                <>
                  <button
                      onClick={exportFullSession}
                      className="inline-flex items-center gap-1.5 bg-sky-700 hover:bg-sky-600 text-white font-medium px-3 py-2 rounded-lg text-xs transition"
                      title="Сохранить всю сессию планировщика (расстановку отрядов, метки SWT, круги, маршруты 3D и настройки)"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>Сохранить сессию (.json)</span>
                  </button>
                  <label
                      className="cursor-pointer inline-flex items-center gap-1.5 bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 font-medium px-3 py-2 rounded-lg text-xs transition"
                      title="Восстановить сохранённую сессию планировщика (.json)"
                  >
                    <Upload className="w-3.5 h-3.5 text-sky-400" />
                    <span>Загрузить сессию</span>
                    <input type="file" accept=".json" onChange={importFullSessionFile} className="hidden" />
                  </label>
                  <button
                      onClick={resetCurrentSession}
                      className="inline-flex items-center gap-1 bg-slate-900 hover:bg-rose-950/70 border border-slate-800 hover:border-rose-700/60 text-slate-400 hover:text-rose-300 px-2.5 py-2 rounded-lg text-xs transition"
                      title="Очистить сохранённую сессию для этой миссии"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </>
            )}
            <label className="cursor-pointer inline-flex items-center gap-2 bg-emerald-600 hover:bg-emerald-500 text-white font-medium px-4 py-2 rounded-lg text-sm transition">
              <Upload className="w-4 h-4" />
              <span>{loading ? 'Разбор PBO...' : 'Загрузить .PBO'}</span>
              <input type="file" accept=".pbo" onChange={handleFileUpload} className="hidden" />
            </label>
          </div>
        </header>

        {/* Полоска параметров WMT и Разведки (Время и Погода) */}
        {mission && (
            <div className="bg-slate-900/50 border-b border-slate-800 px-6 py-2.5 flex flex-wrap items-center gap-5 text-xs text-slate-300">
              {mission.intel && (
                  <>
                    <div>
                      <span className="text-slate-500">Дата и время:</span>{' '}
                      <b className="text-emerald-400 font-mono">{mission.intel.formattedDateTime}</b>
                    </div>
                    <div>
                      <span className="text-slate-500">Погода (Старт → Прогноз):</span>{' '}
                      <span>Облака: <b>{mission.intel.startOvercastPercent}%→{mission.intel.forecastOvercastPercent}%</b></span>
                      {' | '}
                      <span>Дождь: <b className={mission.intel.startRainPercent > 40 || mission.intel.forecastRainPercent > 40 ? 'text-rose-400' : ''}>{mission.intel.startRainPercent}%→{mission.intel.forecastRainPercent}%</b></span>
                      {' | '}
                      <span>Туман: <b>{mission.intel.startFogPercent}%→{mission.intel.forecastFogPercent}%</b></span>
                      {' | '}
                      <span>Ветер: <b className={mission.intel.startWindPercent > 40 || mission.intel.forecastWindPercent > 40 ? 'text-rose-400' : ''}>{mission.intel.startWindPercent}%→{mission.intel.forecastWindPercent}%</b></span>
                    </div>
                  </>
              )}
              <div><span className="text-slate-500">Прорисовка:</span> <b>{mission.wmtSettings.viewDistance} м</b> (Земля: {mission.wmtSettings.terrainViewDistance} м)</div>
              <div><span className="text-slate-500">ТПВ:</span> <b className="text-amber-400">{mission.wmtSettings.thermalMode}</b></div>
              <div><span className="text-slate-500">Время:</span> <b>{mission.wmtSettings.missionTimeMinutes} мин</b> (Фриз: {mission.wmtSettings.freezeTimeMinutes} мин)</div>
              <div><span className="text-slate-500">Зона старта:</span> <b>{mission.wmtSettings.startZoneSize} м</b></div>
              <div><span className="text-slate-500">Потери:</span> <b>{(mission.wmtSettings.heavyLossesCoeff * 100).toFixed(1)}%</b></div>
            </div>
        )}

        {/* Навигация по вкладкам */}
        {mission && (
            <div className="border-b border-slate-800 px-6 flex items-center justify-between bg-slate-900/30">
              <div className="flex gap-2">
                <button
                    onClick={() => setActiveTab('booking')}
                    className={`flex items-center gap-2 px-4 py-3 text-sm font-medium border-b-2 transition ${
                        activeTab === 'booking'
                            ? 'border-emerald-500 text-emerald-400'
                            : 'border-transparent text-slate-400 hover:text-slate-200'
                    }`}
                >
                  <Users className="w-4 h-4" />
                  Расстановка и Снаряжение ({sideGroups.length} отд.)
                </button>
                <button
                    onClick={() => setActiveTab('map')}
                    className={`flex items-center gap-2 px-4 py-3 text-sm font-medium border-b-2 transition ${
                        activeTab === 'map'
                            ? 'border-emerald-500 text-emerald-400'
                            : 'border-transparent text-slate-400 hover:text-slate-200'
                    }`}
                >
                  <MapIcon className="w-4 h-4" />
                  Тактическая карта и Техника ({mission.vehicles.length})
                </button>
                <button
                    onClick={() => setActiveTab('briefing')}
                    className={`flex items-center gap-2 px-4 py-3 text-sm font-medium border-b-2 transition ${
                        activeTab === 'briefing'
                            ? 'border-emerald-500 text-emerald-400'
                            : 'border-transparent text-slate-400 hover:text-slate-200'
                    }`}
                >
                  <FileText className="w-4 h-4" />
                  Брифинг и Формы сторон ({mission.briefingImages.length})
                </button>
                <button
                    onClick={() => {
                      setActiveTab('scripts');
                      if (!selectedScriptPath && mission.scriptFiles && mission.scriptFiles.length > 0) {
                        setSelectedScriptPath(mission.scriptFiles[0].path);
                      }
                    }}
                    className={`flex items-center gap-2 px-4 py-3 text-sm font-medium border-b-2 transition ${
                        activeTab === 'scripts'
                            ? 'border-emerald-500 text-emerald-400'
                            : 'border-transparent text-slate-400 hover:text-slate-200'
                    }`}
                >
                  <FileText className="w-4 h-4" />
                  Скрипты SQF ({mission.scriptFiles?.length || 0})
                </button>
                <button
                    onClick={() => setActiveTab('validation')}
                    className={`flex items-center gap-2 px-4 py-3 text-sm font-medium border-b-2 transition ${
                        activeTab === 'validation'
                            ? 'border-emerald-500 text-emerald-400'
                            : 'border-transparent text-slate-400 hover:text-slate-200'
                    }`}
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>Валидатор WOG</span>
                  {mission.validationReport && (
                      <span className="flex items-center gap-1 ml-1">
                  {mission.validationReport.filter(x => x.severity === 'Error').length > 0 && (
                      <span className="bg-rose-600 text-white text-[11px] font-bold px-1.5 py-0.5 rounded">
                      {mission.validationReport.filter(x => x.severity === 'Error').length} ош.
                    </span>
                  )}
                        {mission.validationReport.filter(x => x.severity === 'Warning').length > 0 && (
                            <span className="bg-amber-600 text-white text-[11px] font-bold px-1.5 py-0.5 rounded">
                      {mission.validationReport.filter(x => x.severity === 'Warning').length} пред.
                    </span>
                        )}
                </span>
                  )}
                </button>
              </div>

              <div className="flex items-center gap-2 py-2">
                <span className="text-xs text-slate-400">Сторона:</span>
                {Array.from(new Set(mission.groups.map(g => g.side))).map(side => (
                    <button
                        key={side}
                        onClick={() => setSelectedSide(side)}
                        className={`px-3 py-1 rounded text-xs font-semibold transition ${
                            selectedSide === side
                                ? 'bg-emerald-600 text-white'
                                : 'bg-slate-800 text-slate-400 hover:bg-slate-700'
                        }`}
                    >
                      {side}
                    </button>
                ))}
              </div>
            </div>
        )}

        {/* Основной контент */}
        <main className="flex-1 p-6">
          {!mission ? (
              <div className="max-w-xl mx-auto mt-20 text-center border-2 border-dashed border-slate-800 rounded-2xl p-12 bg-slate-900/30">
                <Upload className="w-12 h-12 text-slate-500 mx-auto mb-4" />
                <h2 className="text-xl font-semibold mb-2">Закиньте PBO файл миссии</h2>
                <p className="text-sm text-slate-400 mb-6">
                  Парсер автоматически достанет отделения, вооружение из SQF, содержимое техники, настройки WMT и картинки форм сторон.
                </p>
                <label className="cursor-pointer inline-flex items-center gap-2 bg-emerald-600 hover:bg-emerald-500 text-white font-medium px-6 py-2.5 rounded-lg text-sm transition">
                  <span>Выбрать .pbo на диске</span>
                  <input type="file" accept=".pbo" onChange={handleFileUpload} className="hidden" />
                </label>
              </div>
          ) : (
              <>
                {/* ВКЛАДКА 1: РАССТАНОВКА И СНАРЯЖЕНИЕ */}
                {activeTab === 'booking' && (
                    <div className="space-y-4">
                      <div className="flex flex-wrap items-center justify-between gap-4">
                        <p className="text-xs text-slate-400">
                          Впишите тег отряда напротив отделения, чтобы отдать его целиком, или раскройте отделение, чтобы поделить слоты между несколькими отрядами.
                        </p>
                        <div className="flex flex-wrap gap-2">
                          <button
                              onClick={copyRosterForGoogleSheets}
                              className="flex items-center gap-1.5 bg-sky-800 hover:bg-sky-700 text-white px-3 py-1.5 rounded text-xs font-medium transition"
                              title="Скопировать таблицу слотов в буфер обмена для вставки Ctrl+V в Google Таблицы или Excel"
                          >
                            <Copy className="w-3.5 h-3.5" />
                            Для Google Таблиц
                          </button>
                          <button
                              onClick={exportRosterCsv}
                              className="flex items-center gap-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 px-3 py-1.5 rounded text-xs font-medium transition"
                          >
                            <Download className="w-3.5 h-3.5" />
                            Экспорт CSV
                          </button>
                          <button
                              onClick={() => setRosterImportModalOpen(true)}
                              className="flex items-center gap-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 px-3 py-1.5 rounded text-xs font-medium transition"
                          >
                            <Upload className="w-3.5 h-3.5" />
                            Импорт CSV / Таблиц
                          </button>
                          <button
                              onClick={copyBookingAsText}
                              className="flex items-center gap-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 px-3 py-1.5 rounded text-xs font-medium transition"
                          >
                            <Copy className="w-3.5 h-3.5" />
                            Для Discord
                          </button>
                          <button
                              onClick={exportTableToPng}
                              className="flex items-center gap-1.5 bg-emerald-600 hover:bg-emerald-500 text-white px-3 py-1.5 rounded text-xs font-medium transition"
                          >
                            <Download className="w-3.5 h-3.5" />
                            Скачать PNG
                          </button>
                        </div>
                      </div>

                      <div ref={bookingTableRef} className="grid grid-cols-1 lg:grid-cols-3 gap-6 p-4 rounded-xl bg-slate-950">
                        <div className="lg:col-span-2 space-y-2.5">
                          <h2 className="text-sm font-bold uppercase tracking-wider text-slate-400 mb-3">
                            Отделения стороны {selectedSide} ({mission.name})
                          </h2>
                          {sideGroups.map(group => {
                            const isExpanded = !!expandedGroups[group.id];
                            const groupSummary = getGroupAssignedSummary(group.id);

                            return (
                                <div key={group.id} className="border border-slate-800 rounded-lg bg-slate-900/60 overflow-hidden">
                                  <div className="px-4 py-2.5 flex items-center justify-between gap-4">
                                    <div
                                        onClick={() => setExpandedGroups(p => ({ ...p, [group.id]: !p[group.id] }))}
                                        className="flex items-center gap-3 cursor-pointer flex-1"
                                    >
                                      {isExpanded ? (
                                          <ChevronDown className="w-4 h-4 text-slate-400" />
                                      ) : (
                                          <ChevronRight className="w-4 h-4 text-slate-400" />
                                      )}
                                      <div>
                                        <div className="flex items-center gap-2">
                                          <span className="font-bold text-emerald-400">{group.callSign}</span>
                                          <span className="text-xs bg-slate-800 text-slate-300 px-2 py-0.5 rounded">
                                    {group.units.length} сл.
                                  </span>
                                          {group.squadDescription && (
                                              <span className="text-sm font-medium text-slate-200">
                                      {group.squadDescription}
                                    </span>
                                          )}
                                        </div>
                                      </div>
                                    </div>

                                    <div className="flex items-center gap-2">
                                      {groupSummary.includes('/') && (
                                          <span className="text-xs text-amber-400 font-medium">
                                  Поделено: {groupSummary}
                                </span>
                                      )}
                                      <input
                                          type="text"
                                          placeholder="Отряд (напр. COB)"
                                          value={groupSummary.includes('/') ? '' : groupSummary}
                                          onChange={e => assignSquadWholeGroup(group.id, e.target.value)}
                                          className="bg-slate-950 border border-slate-700 focus:border-emerald-500 rounded px-2.5 py-1 text-xs w-36 outline-none text-center font-semibold"
                                      />
                                    </div>
                                  </div>

                                  {isExpanded && (
                                      <div className="border-t border-slate-800 bg-slate-950/50 divide-y divide-slate-800/60">
                                        {group.units.map((u, idx) => {
                                          const hasRandomGear =
                                              (u.loadout.uniformVariants?.length ?? 0) > 1 ||
                                              (u.loadout.vestVariants?.length ?? 0) > 1 ||
                                              (u.loadout.backpackVariants?.length ?? 0) > 1 ||
                                              (u.loadout.headgearVariants?.length ?? 0) > 1 ||
                                              (u.loadout.primaryWeaponVariants?.length ?? 0) > 1;

                                          return (
                                            <div key={u.id} className="px-4 py-2 flex items-center justify-between gap-3 text-xs">
                                              <div className="flex items-center gap-2.5 min-w-0 flex-wrap">
                                                <span className="text-slate-500 w-4">{idx + 1}.</span>
                                                <span className="font-medium text-slate-200 truncate">
                                      {u.roleDescription || u.vehicleClass}
                                    </span>
                                                {u.primaryWeapon && (
                                                    <span className="inline-flex items-center gap-1.5 bg-slate-900 border border-slate-800 text-sky-300 px-2 py-0.5 rounded font-mono text-[11px]">
                                        <ClassIcon classNameStr={u.primaryWeapon} size="h-4 w-auto max-w-[38px]" />
                                        <span>{assetNames[u.primaryWeapon] || u.primaryWeapon}</span>
                                        {(u.loadout.primaryWeaponVariants?.length ?? 0) > 1 && (
                                            <span className="text-[10px] text-purple-300" title={u.loadout.primaryWeaponVariants?.join(', ')}>
                                              🎲x{u.loadout.primaryWeaponVariants?.length}
                                            </span>
                                        )}
                                      </span>
                                                )}
                                                {u.secondaryWeapon && (
                                                    <span className="inline-flex items-center gap-1.5 bg-amber-950/70 border border-amber-900/60 text-amber-300 px-2 py-0.5 rounded font-mono text-[11px]">
                                        <ClassIcon classNameStr={u.secondaryWeapon} size="h-4 w-auto max-w-[38px]" />
                                        <span>{assetNames[u.secondaryWeapon] || u.secondaryWeapon}</span>
                                      </span>
                                                )}
                                                {hasRandomGear && (
                                                    <span
                                                        className="inline-flex items-center gap-1 bg-purple-950/60 border border-purple-800/60 text-purple-300 px-1.5 py-0.5 rounded text-[10px]"
                                                        title="У юнита есть рандомизируемые скриптом элементы снаряжения (форма/шлем/разгрузка/рюкзак)"
                                                    >
                                                      🎲 Рандом
                                                    </span>
                                                )}
                                              </div>

                                              <div className="flex items-center gap-2 shrink-0">
                                                <button
                                                    onClick={() => setInspectedUnit(u)}
                                                    className="flex items-center gap-1 bg-slate-800 hover:bg-slate-700 text-slate-300 px-2 py-1 rounded transition"
                                                    title="Посмотреть полное снаряжение юнита"
                                                >
                                                  <Eye className="w-3.5 h-3.5" />
                                                  <span>Снаряга ({Object.values(u.loadout.itemsAndMagazines).reduce((a, b) => a + b, 0)})</span>
                                                </button>
                                                <input
                                                    type="text"
                                                    placeholder="Отряд слота"
                                                    value={unitAssignments[u.id] || ''}
                                                    onChange={e => assignSingleUnit(u.id, e.target.value)}
                                                    className="bg-slate-900 border border-slate-800 focus:border-emerald-500 rounded px-2 py-1 w-28 text-center font-semibold outline-none"
                                                />
                                              </div>
                                            </div>
                                          );
                                        })}
                                      </div>
                                  )}
                                </div>
                            );
                          })}
                        </div>

                        <div className="border border-slate-800 rounded-lg bg-slate-900/60 p-4 h-fit space-y-4">
                          <h3 className="text-sm font-bold uppercase tracking-wider text-slate-400">
                            Статистика бронирования
                          </h3>

                          <div className="grid grid-cols-3 gap-2 text-center">
                            <div className="bg-slate-950 p-2.5 rounded border border-slate-800">
                              <div className="text-lg font-bold text-slate-100">{clanStats.totalSideSlots}</div>
                              <div className="text-[11px] text-slate-400">Всего слотов</div>
                            </div>
                            <div className="bg-slate-950 p-2.5 rounded border border-slate-800">
                              <div className="text-lg font-bold text-emerald-400">{clanStats.bookedSlots}</div>
                              <div className="text-[11px] text-slate-400">Занято</div>
                            </div>
                            <div className="bg-slate-950 p-2.5 rounded border border-slate-800">
                              <div className="text-lg font-bold text-amber-400">{clanStats.freeSlots}</div>
                              <div className="text-[11px] text-slate-400">Свободно</div>
                            </div>
                          </div>

                          <div className="space-y-2">
                            {clanStats.clans.length === 0 ? (
                                <p className="text-xs text-slate-500 text-center py-6">
                                  Пока не назначен ни один отряд
                                </p>
                            ) : (
                                clanStats.clans.map(([clanName, info]) => (
                                    <div key={clanName} className="bg-slate-950 border border-slate-800 rounded p-2.5 text-xs">
                                      <div className="flex items-center justify-between font-bold text-sm mb-1">
                                        <span className="text-emerald-400">[{clanName}]</span>
                                        <span>{info.total} сл.</span>
                                      </div>
                                      <div className="text-slate-400 text-[11px]">
                                        {Object.entries(info.details)
                                            .map(([callSign, cnt]) => `${callSign} (${cnt})`)
                                            .join(', ')}
                                      </div>
                                    </div>
                                ))
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                )}

                {/* ВКЛАДКА 2: ТАКТИЧЕСКАЯ КАРТА, ТЕХНИКА И SWT MARKERS */}
                {activeTab === 'map' && (
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                      <div className="flex gap-2">
                        <button
                            className={`px-4 py-1.5 rounded text-sm font-medium transition ${!planning3d ? 'bg-emerald-700 text-white' : 'bg-slate-800 text-slate-300 hover:bg-slate-700'}`}
                            onClick={() => setPlanning3d(false)}
                        >
                          2D · тактическая карта
                        </button>
                        <button
                            className={`px-4 py-1.5 rounded text-sm font-medium transition ${planning3d ? 'bg-emerald-700 text-white' : 'bg-slate-800 text-slate-300 hover:bg-slate-700'}`}
                            onClick={() => {
                              setPlanningStarted(true);
                              setPlanning3d(true);
                            }}
                        >
                          3D · маршруты, компас и видимость
                        </button>
                      </div>

                      {!planning3d && (
                          <div className="flex flex-wrap items-center gap-2 text-xs bg-slate-900/90 border border-slate-800 rounded-lg px-2.5 py-1.5">
                            <button
                                onClick={() => setMapTool('pan')}
                                className={`px-2.5 py-1 rounded font-medium transition ${mapTool === 'pan' ? 'bg-emerald-600 text-white' : 'bg-slate-800 text-slate-300 hover:bg-slate-700'}`}
                            >
                              Курсор / Метки
                            </button>
                            <button
                                onClick={() => {
                                  setMapTool(t => (t === 'ruler' ? 'pan' : 'ruler'));
                                }}
                                className={`px-2.5 py-1 rounded font-medium transition ${mapTool === 'ruler' ? 'bg-amber-600 text-white' : 'bg-slate-800 text-slate-300 hover:bg-slate-700'}`}
                                title="Многосегментная линейка с азимутом (ЛКМ — точки, ПКМ — шаг назад, 2x ЛКМ / Enter — фиксация, Esc — сброс)"
                            >
                              📏 Линейка + Компас
                            </button>
                            {rulerPoints.length > 0 && (
                                <button
                                    onClick={() => {
                                      setRulerPoints([]);
                                      setRulerFinished(false);
                                    }}
                                    className="px-2 py-1 rounded bg-slate-800 hover:bg-rose-950 text-amber-300 hover:text-rose-300 transition"
                                >
                                  Сброс линейки
                                </button>
                            )}
                            <button
                                onClick={() => {
                                  setCircleCenter(null);
                                  setMapTool(t => (t === 'circle' ? 'pan' : 'circle'));
                                }}
                                className={`px-2.5 py-1 rounded font-medium transition ${mapTool === 'circle' ? 'bg-sky-600 text-white' : 'bg-slate-800 text-slate-300 hover:bg-slate-700'}`}
                                title="Круги по радиусу (ЛКМ — центр и край, либо укажите точный радиус в метрах; ПКМ по кругу — удалить)"
                            >
                              ⭕ Круг радиуса
                            </button>
                            {mapTool === 'circle' && (
                                <label className="flex items-center gap-1 text-slate-300">
                                  <span>R (м):</span>
                                  <input
                                      type="number"
                                      min={0}
                                      max={30000}
                                      step={50}
                                      value={fixedCircleRadius}
                                      onChange={e => setFixedCircleRadius(Math.max(0, Number(e.target.value) || 0))}
                                      placeholder="0 = мышью"
                                      className="w-20 bg-slate-950 border border-slate-700 rounded px-1.5 py-0.5 text-center text-sky-300 font-mono"
                                      title="0 — задать радиус мышью; >0 — ставить круг указанного радиуса в 1 клик"
                                  />
                                </label>
                            )}
                            {rangeCircles.length > 0 && (
                                <button
                                    onClick={() => {
                                      setRangeCircles([]);
                                      setCircleCenter(null);
                                    }}
                                    className="px-2 py-1 rounded bg-slate-800 hover:bg-rose-950 text-sky-300 hover:text-rose-300 transition"
                                >
                                  Очистить круги ({rangeCircles.length})
                                </button>
                            )}
                          </div>
                      )}
                    </div>
                )}
                <div style={{display: activeTab === 'map' && planning3d ? 'block' : 'none'}}>{planningStarted && <Planning3D key={mission.name + mission.worldName} mission={mission} assignments={unitAssignments} markers={planMarkers} circles={rangeCircles} markerCatalog={markerCatalog} colorCatalog={colorCatalog} command={planningCommand} onSnapshot={handleSnapshotUpdate} onMarkers={setPlanMarkers} onCircles={setRangeCircles} />}</div>
                {activeTab === 'map' && !planning3d && (
                    <div className="grid grid-cols-1 lg:grid-cols-4 gap-6">
                      <div className="lg:col-span-3 space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
                    <span>
                      Остров: <b className="text-slate-200">{mission.worldName}</b> ({mapConfig.worldSize} м, maxZoom: {mapConfig.maxZoom})
                      <span ref={cursorBadge} className="ml-3 font-mono text-emerald-400" />
                    </span>

                          <div className="flex flex-wrap items-center gap-3">
                            <label className="flex items-center gap-1">
                              <span>Слой карты:</span>
                              <select
                                  value={baseMapStyle}
                                  onChange={e => setBaseMapStyle(e.target.value as BaseMapStyle)}
                                  className="bg-slate-900 border border-slate-700 rounded px-2 py-0.5 text-slate-200"
                              >
                                <option value="topo">Топографическая (OCAP)</option>
                                {mapConfig.hasTopoRelief && <option value="topoRelief">Топо + Рельеф</option>}
                                {mapConfig.hasTopoDark && <option value="topoDark">Тёмная топо</option>}
                                {mapConfig.hasColorRelief && <option value="colorRelief">Карта высот</option>}
                                <option value="armaContour">Контур рельефа Arma</option>
                                <option value="satellite">Спутник</option>
                              </select>
                            </label>

                            <label className="flex items-center gap-1.5 cursor-pointer select-none text-slate-300">
                              <input
                                  type="checkbox"
                                  checked={showMapNames}
                                  onChange={e => setShowMapNames(e.target.checked)}
                                  className="accent-emerald-500"
                              />
                              <span>Названия ({mapLocations.names.length})</span>
                            </label>

                            <label className="flex items-center gap-1.5 cursor-pointer select-none text-slate-300">
                              <input
                                  type="checkbox"
                                  checked={showMapSymbols}
                                  onChange={e => setShowMapSymbols(e.target.checked)}
                                  className="accent-emerald-500"
                              />
                              <span>Объекты карты ({mapLocations.symbols.length})</span>
                            </label>

                            <label className="flex items-center gap-1">
                              <span>Привязка:</span>
                              <select
                                  value={tileAlignMode}
                                  onChange={e => setTileAlignMode(e.target.value as any)}
                                  className="bg-slate-900 border border-slate-700 rounded px-2 py-0.5 text-slate-200"
                              >
                                <option value="worldSize">OCAP (worldSize = {mapConfig.worldSize})</option>
                                <option value="imageSize">По полному тайлу 256px</option>
                                <option value="tms">TMS (Инверсия Y)</option>
                              </select>
                            </label>
                          </div>
                        </div>

                        <Planning2D map={planningMap} mission={mission} snapshot={planningSnapshot} assignments={unitAssignments} side={selectedSide} command={sendPlanningCommand} onInspect={id=>setInspectedVehicle(mission.vehicles.find(v=>v.id===id)||null)} />
                        <div className="relative w-full h-[680px]">
                          <div
                              ref={mapContainerRef}
                              className="relative z-0 w-full h-full rounded-xl border border-slate-800 overflow-hidden"
                          />

                          {popupModal && <SwtMarkerEditor marker={popupModal.marker||{x:popupModal.x,y:popupModal.y}} catalog={markerCatalog} colors={colorCatalog} anchor={[popupModal.screenX,popupModal.screenY]} onDone={confirmPopupMarker}/>}
                        </div>
                      </div>

                      {/* Боковая панель: SWT Маркеры и Список Техники */}
                      <div className="space-y-4">
                        <div className="border border-slate-800 rounded-xl bg-slate-900/60 p-4 space-y-3">
                          <h3 className="text-sm font-bold uppercase tracking-wider text-slate-300">
                            Управление SWT Markers
                          </h3>

                          <div className="bg-slate-950 border border-slate-800 rounded-lg p-2.5 text-[11px] text-slate-300 space-y-1">
                            <div><b className="text-emerald-400">2x ЛКМ</b> — Поставить метку (меню)</div>
                            <div><b className="text-emerald-400">Ctrl + ЛКМ</b> — Рисовать свободную линию</div>
                            <div><b className="text-emerald-400">Ctrl + Shift + ЛКМ</b> — Прямая линия</div>
                            <div><b className="text-emerald-400">Shift + ЛКМ</b> — Параллелограмм (<b>Alt</b> — шире)</div>
                            <div><b className="text-emerald-400">Shift + Alt + ЛКМ</b> — Нарисовать эллипс</div>
                            <div><b className="text-sky-400">ЛКМ (тянуть)</b> — Переместить метку/фигуру</div>
                            <div><b className="text-amber-400">Alt + ЛКМ (тянуть)</b> — Повернуть метку/фигуру</div>
                            <div><b className="text-rose-400">Delete (навести)</b> — Удалить метку под мышкой</div>
                          </div>

                          <div className="space-y-2 text-xs">
                            <label className="block text-slate-400">
                              Активный цвет (для линий, полос и эллипсов):
                            </label>
                            <select
                                value={activeColorSwtIdx}
                                onChange={e => setActiveColorSwtIdx(Number(e.target.value))}
                                className="w-full bg-slate-950 border border-slate-700 rounded px-2.5 py-1.5 outline-none"
                            >
                              {colorCatalog.map(c => (
                                  <option key={c.swtIdx} value={c.swtIdx}>
                                    {c.name}
                                  </option>
                              ))}
                            </select>
                          </div>

                          {planMarkers.length > 0 && (
                              <div className="max-h-36 overflow-y-auto divide-y divide-slate-800 border border-slate-800 rounded bg-slate-950 p-2 text-xs">
                                {planMarkers.map(m => {
                                  const def = markerCatalog.find(t => t.swtIdx === m.swtTypeIndex);
                                  let label = m.text || (def ? `${def.name} (#${m.swtTypeIndex})` : `Иконка #${m.swtTypeIndex}`);
                                  if (m.swtTypeIndex === -4) label = 'Линия';
                                  if (m.swtTypeIndex === -2) label = 'Параллелограмм';
                                  if (m.swtTypeIndex === -3) label = 'Эллипс';

                                  const dispColor = m.color === 'Default' ? (def?.defaultColorHex || '#94a3b8') : m.color;
                                  return (
                                      <div key={m.id} className="py-1 flex items-center justify-between gap-2">
                              <span style={{ color: dispColor }} className="font-semibold truncate">
                                {label} [{Math.round(m.x)}, {Math.round(m.y)}]
                              </span>
                                        <button
                                            onClick={() => setPlanMarkers(prev => prev.filter(x => x.id !== m.id))}
                                            className="text-slate-500 hover:text-rose-400 shrink-0"
                                        >
                                          <Trash2 className="w-3.5 h-3.5" />
                                        </button>
                                      </div>
                                  );
                                })}
                              </div>
                          )}

                          <div className="space-y-2 pt-2 border-t border-slate-800 text-xs">
                            <div className="flex gap-2">
                              <button
                                  onClick={exportSwtArray}
                                  className="flex-1 bg-emerald-600 hover:bg-emerald-500 text-white font-medium py-1.5 rounded transition"
                              >
                                Экспорт в SWT
                              </button>
                              <button
                                  onClick={importSwtArray}
                                  className="flex-1 bg-slate-800 hover:bg-slate-700 text-slate-200 font-medium py-1.5 rounded transition"
                              >
                                Импорт из SWT
                              </button>
                            </div>
                            <textarea
                                rows={3}
                                placeholder='Вставьте массив SWT: [["",[7636.48,15159.1],63,12,0,1,"",[]]]'
                                value={swtArrayText}
                                onChange={e => setSwtArrayText(e.target.value)}
                                className="w-full bg-slate-950 border border-slate-800 rounded p-2 font-mono text-[11px] outline-none"
                            />
                          </div>
                        </div>

                        <div className="border border-slate-800 rounded-xl bg-slate-900/60 p-4 space-y-3">
                          <h3 className="text-sm font-bold uppercase tracking-wider text-slate-300 flex items-center gap-2">
                            <Truck className="w-4 h-4 text-amber-400" />
                            Техника и Ящики ({mission.vehicles.length})
                          </h3>
                          <div className="max-h-72 overflow-y-auto space-y-1.5 pr-1 text-xs">
                            {mission.vehicles.map(v => (
                                <div
                                    key={v.id}
                                    onClick={() => setInspectedVehicle(v)}
                                    className="p-2 rounded bg-slate-950 hover:bg-slate-800/80 border border-slate-800 cursor-pointer flex items-center justify-between gap-2 transition"
                                >
                                  <div className="flex items-center gap-2 min-w-0">
                                    <ClassIcon classNameStr={v.vehicleClass} size="h-6 w-8" />
                                    <div className="truncate">
                                      <div className="font-mono text-slate-200 truncate">
                                        {assetNames[v.vehicleClass] || v.vehicleClass}
                                      </div>
                                      <div className="text-[10px] text-slate-500">
                                        X={v.position[0]?.toFixed(0)}, Y={v.position[2]?.toFixed(0)}
                                      </div>
                                    </div>
                                  </div>
                                  {v.cargo.hasAnyCargo && (
                                      <span className="shrink-0 bg-amber-950 text-amber-300 border border-amber-800 px-1.5 py-0.5 rounded text-[10px]">
                              Груз
                            </span>
                                  )}
                                </div>
                            ))}
                          </div>
                        </div>
                      </div>
                    </div>
                )}

                {/* ВКЛАДКА 3: БРИФИНГ И ФОРМЫ СТОРОН */}
                {activeTab === 'briefing' && (
                    <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                      <div className="lg:col-span-2 space-y-4">
                        {mission.briefing.map((b, idx) => {
                          const formattedHtml = (b.htmlText || '')
                              .replace(
                                  /<marker\s+name\s*=\s*['"]([^'"]+)['"]\s*>([\s\S]*?)<\/marker>/gi,
                                  '<span class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-950/80 border border-emerald-700/60 text-emerald-300 font-semibold text-xs" title="Маркер: $1">📍 $2</span>'
                              )
                              .replace(
                                  /<img\s+([^>]*?)image\s*=\s*['"]([^'"]+)['"]([^>]*?)\/?>/gi,
                                  (_match, pre, imgPath, post) => {
                                    const cleanPath = String(imgPath).replace(/^\//, '').replace(/^\\/, '');
                                    return `<img ${pre} src="/api/mission/image?path=${encodeURIComponent(cleanPath)}" class="inline-block max-w-full rounded my-1" ${post} />`;
                                  }
                              );

                          return (
                            <div key={idx} className="border border-slate-800 rounded-xl bg-slate-900/60 p-5">
                              <div className="flex items-center gap-2 mb-3">
                                <h3 className="text-base font-bold text-emerald-400">{b.title}</h3>
                                {b.side && (
                                    <span
                                        className={`text-[11px] font-bold px-2 py-0.5 rounded ${
                                            b.side === 'West'
                                                ? 'bg-blue-950 text-blue-300 border border-blue-800'
                                                : b.side === 'East'
                                                    ? 'bg-rose-950 text-rose-300 border border-rose-800'
                                                    : 'bg-emerald-950 text-emerald-300 border border-emerald-800'
                                        }`}
                                    >
                                      {b.side}
                                    </span>
                                )}
                              </div>
                              <div
                                  className="text-sm text-slate-300 leading-relaxed space-y-2 whitespace-pre-wrap"
                                  dangerouslySetInnerHTML={{ __html: formattedHtml }}
                              />
                            </div>
                          );
                        })}
                      </div>

                      <div className="space-y-4">
                        <h3 className="text-sm font-bold uppercase tracking-wider text-slate-400 flex items-center gap-2">
                          <Shield className="w-4 h-4 text-emerald-400" />
                          Формы сторон из PBO ({mission.briefingImages.length})
                        </h3>
                        {mission.briefingImages.map(img => (
                            <div key={img} className="border border-slate-800 rounded-xl bg-slate-900/60 p-3">
                              <div className="text-xs font-mono text-slate-400 mb-2">{img}</div>
                              <img
                                  src={`/api/mission/image?path=${encodeURIComponent(img)}`}
                                  alt={img}
                                  className="w-full rounded-lg border border-slate-800"
                              />
                            </div>
                        ))}
                      </div>
                    </div>
                )}

                {/* ВКЛАДКА 4: ПРОСМОТРЩИК SQF И КОНФИГОВ МИССИИ */}
                {activeTab === 'scripts' && mission.scriptFiles && (
                    <div className="grid grid-cols-1 lg:grid-cols-4 gap-6 h-[680px]">
                      <div className="border border-slate-800 rounded-xl bg-slate-900/60 flex flex-col overflow-hidden">
                        <div className="px-4 py-3 border-b border-slate-800 font-bold text-xs uppercase tracking-wider text-slate-300">
                          Файлы в PBO ({mission.scriptFiles.length})
                        </div>
                        <div className="flex-1 overflow-y-auto divide-y divide-slate-800/60 text-xs">
                          {mission.scriptFiles.map(sf => (
                              <button
                                  key={sf.path}
                                  onClick={() => setSelectedScriptPath(sf.path)}
                                  className={`w-full px-3.5 py-2.5 text-left font-mono flex items-center justify-between gap-2 transition ${
                                      selectedScriptPath === sf.path
                                          ? 'bg-emerald-950/60 text-emerald-300 border-l-2 border-emerald-400'
                                          : 'text-slate-300 hover:bg-slate-800/60'
                                  }`}
                              >
                                <span className="truncate">{sf.path}</span>
                                <span className="text-[10px] text-slate-500 shrink-0">
                          {(sf.sizeBytes / 1024).toFixed(1)} KB
                        </span>
                              </button>
                          ))}
                        </div>
                      </div>

                      <div className="lg:col-span-3 border border-slate-800 rounded-xl bg-slate-900/60 flex flex-col overflow-hidden">
                        {(() => {
                          const currentFile =
                              mission.scriptFiles.find(x => x.path === selectedScriptPath) ||
                              mission.scriptFiles[0];
                          if (!currentFile) {
                            return <div className="p-6 text-slate-500 text-sm">В PBO нет текстовых скриптов.</div>;
                          }
                          return (
                              <>
                                <div className="px-4 py-2.5 border-b border-slate-800 bg-slate-900 flex items-center justify-between">
                          <span className="font-mono text-xs font-bold text-emerald-400">
                            {currentFile.path}
                          </span>
                                  <button
                                      onClick={() => navigator.clipboard.writeText(currentFile.content)}
                                      className="flex items-center gap-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 px-2.5 py-1 rounded text-xs transition"
                                  >
                                    <Copy className="w-3.5 h-3.5" />
                                    Скопировать код
                                  </button>
                                </div>
                                <pre className="flex-1 p-4 overflow-auto bg-slate-950 text-slate-200 font-mono text-xs leading-relaxed">
                          {currentFile.content}
                        </pre>
                              </>
                          );
                        })()}
                      </div>
                    </div>
                )}

                {/* ВКЛАДКА 5: АВТОМАТИЧЕСКИЙ ВАЛИДАТОР ПРАВИЛ WOG */}
                {activeTab === 'validation' && mission.validationReport && (
                    <div className="max-w-5xl mx-auto space-y-5">
                      <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                        <button
                            onClick={() => setValidationFilter('ALL')}
                            className={`p-3.5 rounded-xl border text-left transition ${
                                validationFilter === 'ALL'
                                    ? 'bg-slate-800 border-slate-600'
                                    : 'bg-slate-900/60 border-slate-800 hover:bg-slate-900'
                            }`}
                        >
                          <div className="text-xl font-bold text-slate-100">{mission.validationReport.length}</div>
                          <div className="text-xs text-slate-400">Всего проверок</div>
                        </button>

                        <button
                            onClick={() => setValidationFilter('Error')}
                            className={`p-3.5 rounded-xl border text-left transition ${
                                validationFilter === 'Error'
                                    ? 'bg-rose-950/60 border-rose-500'
                                    : 'bg-slate-900/60 border-slate-800 hover:bg-slate-900'
                            }`}
                        >
                          <div className="text-xl font-bold text-rose-400">
                            {mission.validationReport.filter(x => x.severity === 'Error').length}
                          </div>
                          <div className="text-xs text-rose-300/80">Ошибок (Error)</div>
                        </button>

                        <button
                            onClick={() => setValidationFilter('Warning')}
                            className={`p-3.5 rounded-xl border text-left transition ${
                                validationFilter === 'Warning'
                                    ? 'bg-amber-950/60 border-amber-500'
                                    : 'bg-slate-900/60 border-slate-800 hover:bg-slate-900'
                            }`}
                        >
                          <div className="text-xl font-bold text-amber-400">
                            {mission.validationReport.filter(x => x.severity === 'Warning').length}
                          </div>
                          <div className="text-xs text-amber-300/80">Предупреждений (Warning)</div>
                        </button>

                        <button
                            onClick={() => setValidationFilter('Ok')}
                            className={`p-3.5 rounded-xl border text-left transition ${
                                validationFilter === 'Ok'
                                    ? 'bg-emerald-950/60 border-emerald-500'
                                    : 'bg-slate-900/60 border-slate-800 hover:bg-slate-900'
                            }`}
                        >
                          <div className="text-xl font-bold text-emerald-400">
                            {mission.validationReport.filter(x => x.severity === 'Ok').length}
                          </div>
                          <div className="text-xs text-emerald-300/80">Пройдено успешно (OK)</div>
                        </button>
                      </div>

                      <div className="space-y-4">
                        {Array.from(new Set(mission.validationReport.map(i => i.category))).map(category => {
                          const items = mission.validationReport!.filter(
                              i => i.category === category && (validationFilter === 'ALL' || i.severity === validationFilter)
                          );
                          if (items.length === 0) return null;

                          return (
                              <div key={category} className="border border-slate-800 rounded-xl bg-slate-900/60 overflow-hidden">
                                <div className="bg-slate-900 px-4 py-2.5 border-b border-slate-800 font-bold text-xs uppercase tracking-wider text-slate-300">
                                  {category}
                                </div>
                                <div className="divide-y divide-slate-800/70">
                                  {items.map((item, idx) => (
                                      <div key={idx} className="p-3.5 flex items-start gap-3 text-xs">
                                        {item.severity === 'Error' && (
                                            <XCircle className="w-5 h-5 text-rose-500 shrink-0 mt-0.5" />
                                        )}
                                        {item.severity === 'Warning' && (
                                            <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
                                        )}
                                        {item.severity === 'Ok' && (
                                            <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
                                        )}

                                        <div className="space-y-1 flex-1">
                                          <div className="flex items-center gap-2 flex-wrap">
                                  <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 border border-slate-700">
                                    {item.ruleNumber}
                                  </span>
                                            <span
                                                className={`font-bold text-sm ${
                                                    item.severity === 'Error'
                                                        ? 'text-rose-400'
                                                        : item.severity === 'Warning'
                                                            ? 'text-amber-300'
                                                            : 'text-emerald-300'
                                                }`}
                                            >
                                    {item.title}
                                  </span>
                                          </div>
                                          <p className="text-slate-400 leading-relaxed">{item.details}</p>
                                        </div>
                                      </div>
                                  ))}
                                </div>
                              </div>
                          );
                        })}
                      </div>
                    </div>
                )}
              </>
          )}
        </main>

        {/* МОДАЛКА: ИМПОРТ РАССТАНОВКИ ИЗ GOOGLE ТАБЛИЦ / CSV */}
        {rosterImportModalOpen && (
            <div
                onClick={() => setRosterImportModalOpen(false)}
                className="fixed inset-0 bg-black/70 flex items-center justify-center p-4 z-[2000]"
            >
              <div
                  onClick={e => e.stopPropagation()}
                  className="bg-slate-900 border border-slate-700 rounded-xl max-w-xl w-full p-5 space-y-4 text-xs"
              >
                <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                  <div>
                    <h3 className="text-base font-bold text-sky-400">Импорт расстановки (CSV / Google Таблицы)</h3>
                    <p className="text-slate-400 mt-0.5">
                      Скопируйте строки прямо из Google Таблиц / Excel (Ctrl+C → Ctrl+V) или выберите файл <code>.csv</code>.
                    </p>
                  </div>
                  <button onClick={() => setRosterImportModalOpen(false)} className="text-slate-400 hover:text-white text-sm">
                    ✕
                  </button>
                </div>

                <div className="space-y-2">
                  <label className="cursor-pointer inline-flex items-center gap-2 bg-slate-800 hover:bg-slate-700 border border-slate-700 px-3 py-1.5 rounded font-medium text-slate-200 transition">
                    <Upload className="w-3.5 h-3.5 text-sky-400" />
                    <span>Загрузить из файла .CSV / .TSV</span>
                    <input
                        type="file"
                        accept=".csv,.tsv,.txt"
                        className="hidden"
                        onChange={async e => {
                          const f = e.target.files?.[0];
                          e.target.value = '';
                          if (f) applyRosterImportText(await f.text());
                        }}
                    />
                  </label>

                  <textarea
                      rows={8}
                      value={rosterImportText}
                      onChange={e => setRosterImportText(e.target.value)}
                      placeholder={'Вставьте скопированные строки из Google Таблиц или формат:\nАльфа 1-1\tKND\nАльфа 1-2\tRSG'}
                      className="w-full bg-slate-950 border border-slate-800 rounded p-2.5 font-mono text-[11px] outline-none focus:border-sky-500"
                  />
                </div>

                <div className="flex justify-end gap-2">
                  <button
                      onClick={() => setRosterImportModalOpen(false)}
                      className="px-3 py-1.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-300"
                  >
                      Отмена
                  </button>
                  <button
                      onClick={() => applyRosterImportText(rosterImportText)}
                      className="px-4 py-1.5 rounded bg-sky-600 hover:bg-sky-500 text-white font-semibold"
                  >
                    Применить расстановку
                  </button>
                </div>
              </div>
            </div>
        )}

        {/* МОДАЛКА: СНАРЯЖЕНИЕ ЮНИТА */}
        {inspectedUnit && (
            <div
                onClick={() => setInspectedUnit(null)}
                className="fixed inset-0 bg-black/70 flex items-center justify-center p-4 z-[2000]"
            >
              <div
                  onClick={e => e.stopPropagation()}
                  className="bg-slate-900 border border-slate-700 rounded-xl max-w-2xl w-full max-h-[90vh] overflow-y-auto p-5 space-y-4 text-xs"
              >
                <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                  <div>
                    <h3 className="text-base font-bold text-emerald-400">
                      {inspectedUnit.roleDescription || inspectedUnit.vehicleClass}
                    </h3>
                    <p className="text-slate-400 font-mono">{inspectedUnit.vehicleClass}</p>
                  </div>
                  <button onClick={() => setInspectedUnit(null)} className="text-slate-400 hover:text-white text-sm">
                    ✕
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 bg-slate-950 p-3 rounded border border-slate-800">
                  {[
                    {
                      label: 'Основное',
                      val: inspectedUnit.primaryWeapon,
                      variants: inspectedUnit.loadout.primaryWeaponVariants,
                      color: 'text-sky-300',
                    },
                    {
                      label: 'Труба/ПТ',
                      val: inspectedUnit.secondaryWeapon,
                      variants: inspectedUnit.loadout.secondaryWeaponVariants,
                      color: 'text-amber-300',
                    },
                    {
                      label: 'Пистолет',
                      val: inspectedUnit.handgun,
                      variants: inspectedUnit.loadout.handgunVariants,
                      color: 'text-slate-200',
                    },
                    {
                      label: 'Форма',
                      val: inspectedUnit.loadout.uniform,
                      variants: inspectedUnit.loadout.uniformVariants,
                      load: inspectedUnit.loadout.uniformLoad,
                      maxLoad: inspectedUnit.loadout.uniformMaxLoad,
                      color: 'text-slate-200',
                    },
                    {
                      label: 'Разгрузка',
                      val: inspectedUnit.loadout.vest,
                      variants: inspectedUnit.loadout.vestVariants,
                      load: inspectedUnit.loadout.vestLoad,
                      maxLoad: inspectedUnit.loadout.vestMaxLoad,
                      color: 'text-slate-200',
                    },
                    {
                      label: 'Рюкзак',
                      val: inspectedUnit.loadout.backpack,
                      variants: inspectedUnit.loadout.backpackVariants,
                      load: inspectedUnit.loadout.backpackLoad,
                      maxLoad: inspectedUnit.loadout.backpackMaxLoad,
                      color: 'text-slate-200',
                    },
                    {
                      label: 'Шлем',
                      val: inspectedUnit.loadout.headgear,
                      variants: inspectedUnit.loadout.headgearVariants,
                      color: 'text-slate-200',
                    },
                    {
                      label: 'Очки/Маска',
                      val: inspectedUnit.loadout.goggles,
                      variants: inspectedUnit.loadout.gogglesVariants,
                      color: 'text-slate-200',
                    },
                  ].map(slot => {
                    const isRandom = (slot.variants?.length ?? 0) > 1;
                    return (
                        <div key={slot.label} className="bg-slate-900/70 p-2 rounded border border-slate-800/80 space-y-1.5">
                          <div className="flex items-center gap-2">
                            <ClassIcon classNameStr={slot.val} size="h-7 w-10" />
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center justify-between gap-1">
                                <span className="text-[10px] text-slate-500">{slot.label}:</span>
                                <div className="flex items-center gap-1">
                                  {(slot as any).maxLoad != null && slot.val && (
                                      <span
                                          className={`px-1.5 py-0.2 rounded text-[10px] font-mono ${
                                              ((slot as any).load ?? 0) > (slot as any).maxLoad + 0.5
                                                  ? 'bg-rose-950 text-rose-300 border border-rose-700/70'
                                                  : 'bg-slate-800 text-emerald-300 border border-slate-700'
                                          }`}
                                          title="Занятая / максимальная вместимость из конфигов Arma 3"
                                      >
                                        {Number((slot as any).load ?? 0).toFixed(0)} / {(slot as any).maxLoad}
                                      </span>
                                  )}
                                  {isRandom && (
                                      <span className="bg-purple-950 text-purple-300 border border-purple-700/70 px-1.5 py-0.2 rounded text-[10px] font-semibold">
                                        🎲 Рандом ({slot.variants!.length} вар.)
                                      </span>
                                  )}
                                </div>
                              </div>
                              <div className={`font-mono font-semibold truncate ${slot.color}`} title={slot.val}>
                                {formatClassTitle(slot.val)}
                              </div>
                            </div>
                          </div>

                          {isRandom && slot.variants && (
                              <div className="max-h-28 overflow-y-auto divide-y divide-slate-800/60 bg-slate-950/80 rounded border border-slate-800/80 px-2 py-1 space-y-0.5">
                                {slot.variants.map(vCls => (
                                    <div key={vCls} className="py-0.5 flex items-center gap-1.5 font-mono text-[11px] text-slate-300">
                                      <ClassIcon classNameStr={vCls} size="h-4 w-6" />
                                      <span className="truncate" title={vCls}>{formatClassTitle(vCls)}</span>
                                    </div>
                                ))}
                              </div>
                          )}
                        </div>
                    );
                  })}
                </div>

                {inspectedUnit.loadout.weaponAttachments.length > 0 && (
                    <div>
                      <div className="font-semibold text-slate-400 mb-1">Обвесы и прицелы:</div>
                      <div className="flex flex-wrap gap-1.5">
                        {inspectedUnit.loadout.weaponAttachments.map(a => (
                            <span key={a} className="inline-flex items-center gap-1.5 bg-slate-800 px-2 py-1 rounded font-mono">
                      <ClassIcon classNameStr={a} size="h-5 w-7" />
                      <span>{formatClassTitle(a)}</span>
                    </span>
                        ))}
                      </div>
                    </div>
                )}

                {inspectedUnit.loadout.linkedItems.length > 0 && (
                    <div>
                      <div className="font-semibold text-slate-400 mb-1">Спецсредства, бинокли и навигация:</div>
                      <div className="flex flex-wrap gap-1.5">
                        {inspectedUnit.loadout.linkedItems.map(item => (
                            <span key={item} className="inline-flex items-center gap-1.5 bg-slate-800/80 border border-slate-700/60 px-2 py-1 rounded font-mono text-slate-200">
                              <ClassIcon classNameStr={item} size="h-5 w-7" />
                              <span>{formatClassTitle(item)}</span>
                            </span>
                        ))}
                      </div>
                    </div>
                )}

                <div>
                  <div className="font-semibold text-slate-400 mb-1">Боекомплект и снаряжение в инвентаре:</div>
                  <div className="max-h-56 overflow-y-auto divide-y divide-slate-800 bg-slate-950 rounded border border-slate-800 px-3 py-1">
                    {Object.entries(inspectedUnit.loadout.itemsAndMagazines).map(([item, count]) => (
                        <div key={item} className="py-1.5 flex items-center justify-between gap-2 font-mono">
                          <div className="flex items-center gap-2 min-w-0">
                            <ClassIcon classNameStr={item} size="h-6 w-8" />
                            <span className="truncate">{formatClassTitle(item)}</span>
                          </div>
                          <span className="text-emerald-400 font-bold shrink-0">x{count}</span>
                        </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
        )}

        {/* МОДАЛКА: ИНВЕНТАРЬ ТЕХНИКИ / ЯЩИКА (С ИКОНКАМИ, СТАТУСОМ И ACE CARGO ВНУТРИ ПРОВЕРКИ inspectedVehicle!) */}
        {inspectedVehicle && (
            <div
                onClick={() => setInspectedVehicle(null)}
                className="fixed inset-0 bg-black/70 flex items-center justify-center p-4 z-[2000]"
            >
              <div
                  onClick={e => e.stopPropagation()}
                  className="bg-slate-900 border border-slate-700 rounded-xl max-w-xl w-full p-5 space-y-4 text-xs"
              >
                <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                  <div className="flex items-center gap-3">
                    <ClassIcon classNameStr={inspectedVehicle.vehicleClass} size="h-10 w-14" />
                    <div>
                      <h3 className="text-base font-bold text-amber-400">
                        {formatClassTitle(inspectedVehicle.vehicleClass)}
                      </h3>
                      <p className="text-slate-400">
                        Координаты: X={inspectedVehicle.position[0]?.toFixed(0)}, Y={inspectedVehicle.position[2]?.toFixed(0)}
                      </p>
                    </div>
                  </div>
                  <button onClick={() => setInspectedVehicle(null)} className="text-slate-400 hover:text-white text-sm">
                    ✕
                  </button>
                </div>

                {/* Статус блокировки, Топливо, БК и Прочность */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 bg-slate-950 p-2.5 rounded border border-slate-800 text-center">
                  <div>
                    <div className="text-[10px] text-slate-500">Статус:</div>
                    <div className={`font-bold ${inspectedVehicle.lockStatus === 'LOCKED' || inspectedVehicle.lockStatus === 'LOCKEDPLAYER' ? 'text-rose-400' : 'text-emerald-400'}`}>
                      {inspectedVehicle.lockStatus || 'UNLOCKED'}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500">Топливо:</div>
                    <div className="font-bold text-slate-200">{Math.round((inspectedVehicle.fuel ?? 1) * 100)}%</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500">Боекомплект турели:</div>
                    <div className="font-bold text-slate-200">{Math.round((inspectedVehicle.ammo ?? 1) * 100)}%</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500">Прочность:</div>
                    <div className="font-bold text-slate-200">{Math.round((inspectedVehicle.health ?? 1) * 100)}%</div>
                  </div>
                </div>

                {/* ACE Cargo (Колеса, гусеницы, канистры и т.д.) */}
                {inspectedVehicle.aceCargoItems && Object.keys(inspectedVehicle.aceCargoItems).length > 0 && (
                    <div>
                      <div className="font-semibold text-emerald-400 mb-1">
                        ACE Cargo (Колеса / Гусеницы / Канистры)
                        {inspectedVehicle.aceCargoSpace !== undefined && inspectedVehicle.aceCargoSpace >= 0 && (
                            <span className="text-slate-400 font-normal ml-2">(Вместимость: {inspectedVehicle.aceCargoSpace})</span>
                        )}:
                      </div>
                      <div className="divide-y divide-slate-800 bg-slate-950 rounded border border-slate-800 px-3 py-1 font-mono">
                        {Object.entries(inspectedVehicle.aceCargoItems).map(([k, v]) => (
                            <div key={k} className="py-1.5 flex items-center justify-between gap-2">
                              <div className="flex items-center gap-2 min-w-0">
                                <ClassIcon classNameStr={k} size="h-5 w-7" />
                                <span className="truncate">{formatClassTitle(k)}</span>
                              </div>
                              <span className="text-emerald-400 font-bold shrink-0">x{v}</span>
                            </div>
                        ))}
                      </div>
                    </div>
                )}

                {/* Атрибуты 3DEN (Инженерная/Мед техника, скрипты и др.) */}
                {inspectedVehicle.customAttributes && Object.keys(inspectedVehicle.customAttributes).filter(k => !k.toLowerCase().includes('ammobox')).length > 0 && (
                    <div>
                      <div className="font-semibold text-slate-400 mb-1">Атрибуты объекта в 3DEN:</div>
                      <div className="max-h-28 overflow-y-auto divide-y divide-slate-800 bg-slate-950 rounded border border-slate-800 px-3 py-1 font-mono text-[11px]">
                        {Object.entries(inspectedVehicle.customAttributes)
                            .filter(([k]) => !k.toLowerCase().includes('ammobox'))
                            .map(([k, v]) => (
                                <div key={k} className="py-1 flex justify-between gap-3">
                                  <span className="text-slate-400 truncate">{k}</span>
                                  <span className="text-sky-300 truncate">{v}</span>
                                </div>
                            ))}
                      </div>
                    </div>
                )}

                {!inspectedVehicle.cargo.hasAnyCargo ? (
                    <p className="text-slate-400 py-4 text-center">Кузов пуст (дополнительный лут через SQF не выдан)</p>
                ) : (
                    <div className="max-h-64 overflow-y-auto space-y-3">
                      {Object.entries({
                        'Оружие и ПТ-средства': inspectedVehicle.cargo.weapons,
                        'Боекомплект (Магазины / Снаряды / Гранаты)': inspectedVehicle.cargo.magazines,
                        'Медицина и Предметы': inspectedVehicle.cargo.items,
                        'Рюкзаки': inspectedVehicle.cargo.backpacks,
                      }).map(([category, dict]) =>
                          Object.keys(dict).length > 0 ? (
                              <div key={category}>
                                <div className="font-semibold text-slate-400 mb-1">{category}:</div>
                                <div className="divide-y divide-slate-800 bg-slate-950 rounded border border-slate-800 px-3 py-1 font-mono">
                                  {Object.entries(dict).map(([k, v]) => (
                                      <div key={k} className="py-1.5 flex items-center justify-between gap-2">
                                        <div className="flex items-center gap-2 min-w-0">
                                          <ClassIcon classNameStr={k} size="h-6 w-8" />
                                          <span className="truncate">{formatClassTitle(k)}</span>
                                        </div>
                                        <span className="text-amber-400 font-bold shrink-0">x{v}</span>
                                      </div>
                                  ))}
                                </div>
                              </div>
                          ) : null
                      )}
                    </div>
                )}
              </div>
            </div>
        )}
      </div>
  );
}
