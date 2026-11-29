import {
  DocumentaryAspectRatio,
  DocumentaryCustomPrimitive,
  DocumentaryElementAnimation,
} from './documentarySchema';

export interface XmlNode {
  tag: string; // full tag name (e.g. "p:sp")
  localName: string; // local name without prefix (e.g. "sp")
  attrs: Record<string, string>;
  children: XmlNode[];
  text: string;
}

export interface PptxMediaBinary {
  zipPath: string;
  fileName: string;
  mimeType: string;
  bytes: Uint8Array;
}

export interface PptxParsedSlide {
  slideNumber: number;
  slidePath: string;
  title: string;
  speakerNotes: string;
  backgroundColor?: string;
  backgroundGradient?: { from: string; to: string; angle?: number };
  backgroundImageZipPath?: string;
  defaultTextColor?: string;
  primitives: DocumentaryCustomPrimitive[];
  referencedMediaPaths: string[];
}

export interface PptxParsedArchive {
  title: string;
  aspectRatio: DocumentaryAspectRatio;
  slideWidthEmu: number;
  slideHeightEmu: number;
  slides: PptxParsedSlide[];
  mediaByZipPath: Record<string, PptxMediaBinary>;
}

const MIME_BY_EXT: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  svg: 'image/svg+xml',
};

function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => {
      const cp = Number.parseInt(hex, 16);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : '';
    })
    .replace(/&#(\d+);/g, (_m, dec) => {
      const cp = Number.parseInt(dec, 10);
      return Number.isFinite(cp) ? String.fromCodePoint(cp) : '';
    })
    .replace(/&amp;/g, '&');
}

export function parseXmlToAst(xml: string): XmlNode {
  const root: XmlNode = { tag: '#root', localName: '#root', attrs: {}, children: [], text: '' };
  const stack: XmlNode[] = [root];
  const s = String(xml || '');
  let i = 0;
  const len = s.length;

  while (i < len) {
    const lt = s.indexOf('<', i);
    if (lt < 0) {
      const tail = s.slice(i);
      if (tail) stack[stack.length - 1].text += decodeXmlEntities(tail);
      break;
    }
    if (lt > i) {
      const txt = s.slice(i, lt);
      stack[stack.length - 1].text += decodeXmlEntities(txt);
    }

    if (s.startsWith('<!--', lt)) {
      const end = s.indexOf('-->', lt + 4);
      i = end >= 0 ? end + 3 : len;
      continue;
    }
    if (s.startsWith('<![CDATA[', lt)) {
      const end = s.indexOf(']]>', lt + 9);
      if (end >= 0) {
        stack[stack.length - 1].text += s.slice(lt + 9, end);
        i = end + 3;
      } else {
        i = len;
      }
      continue;
    }
    if (s.startsWith('<?', lt) || s.startsWith('<!', lt)) {
      const end = s.indexOf('>', lt + 2);
      i = end >= 0 ? end + 1 : len;
      continue;
    }

    // Closing tag </...>
    if (s[lt + 1] === '/') {
      const end = s.indexOf('>', lt + 2);
      if (end < 0) break;
      const closeName = s.slice(lt + 2, end).trim();
      for (let k = stack.length - 1; k >= 1; k--) {
        if (stack[k].tag === closeName || stack[k].localName === closeName.split(':').pop()) {
          stack.length = k;
          break;
        }
      }
      i = end + 1;
      continue;
    }

    // Opening or self-closing tag (respect quotes inside attributes)
    let j = lt + 1;
    let quote: string | null = null;
    while (j < len) {
      const ch = s[j];
      if (quote) {
        if (ch === quote) quote = null;
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === '>') {
        break;
      }
      j++;
    }
    if (j >= len) break;

    const rawTag = s.slice(lt + 1, j);
    const selfClosing = rawTag.endsWith('/');
    const body = selfClosing ? rawTag.slice(0, -1).trim() : rawTag.trim();
    const firstSpace = body.search(/[\s\r\n\t]/);
    const tagName = firstSpace >= 0 ? body.slice(0, firstSpace) : body;
    const attrPart = firstSpace >= 0 ? body.slice(firstSpace + 1) : '';
    const attrs: Record<string, string> = {};

    const attrRegex = /([^\s=/>]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
    let m: RegExpExecArray | null;
    while ((m = attrRegex.exec(attrPart)) !== null) {
      attrs[m[1]] = decodeXmlEntities(m[2] ?? m[3] ?? '');
    }

    const node: XmlNode = {
      tag: tagName,
      localName: tagName.includes(':') ? tagName.split(':').pop() || tagName : tagName,
      attrs,
      children: [],
      text: '',
    };
    stack[stack.length - 1].children.push(node);
    if (!selfClosing) {
      stack.push(node);
    }
    i = j + 1;
  }

  return root;
}

function findChild(node: XmlNode | undefined, localName: string): XmlNode | undefined {
  return node?.children.find((c) => c.localName === localName);
}

function findChildren(node: XmlNode | undefined, localName: string): XmlNode[] {
  return node ? node.children.filter((c) => c.localName === localName) : [];
}

function findAllDesc(node: XmlNode | undefined, localName: string, out: XmlNode[] = []): XmlNode[] {
  if (!node) return out;
  for (const ch of node.children) {
    if (ch.localName === localName) out.push(ch);
    findAllDesc(ch, localName, out);
  }
  return out;
}

function findFirstDesc(node: XmlNode | undefined, localName: string): XmlNode | undefined {
  if (!node) return undefined;
  for (const ch of node.children) {
    if (ch.localName === localName) return ch;
    const found = findFirstDesc(ch, localName);
    if (found) return found;
  }
  return undefined;
}

function normalizeZipPath(rawPath: string): string {
  const clean = String(rawPath || '').replace(/\\/g, '/').replace(/^\/+/, '');
  const parts = clean.split('/');
  const resolved: string[] = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') {
      resolved.pop();
    } else {
      resolved.push(part);
    }
  }
  return resolved.join('/');
}

function resolveRelTarget(sourceXmlPath: string, target: string): string {
  if (!target) return '';
  if (target.startsWith('/')) return normalizeZipPath(target);
  const slash = sourceXmlPath.lastIndexOf('/');
  const dir = slash >= 0 ? sourceXmlPath.slice(0, slash + 1) : '';
  return normalizeZipPath(dir + target);
}

function getRelsPathForXml(xmlPath: string): string {
  const norm = normalizeZipPath(xmlPath);
  const slash = norm.lastIndexOf('/');
  const dir = slash >= 0 ? norm.slice(0, slash + 1) : '';
  const base = slash >= 0 ? norm.slice(slash + 1) : norm;
  return `${dir}_rels/${base}.rels`;
}

function decodeUtf8(bytes: Uint8Array): string {
  if (typeof TextDecoder !== 'undefined') {
    return new TextDecoder('utf-8').decode(bytes);
  }
  return Buffer.from(bytes).toString('utf8');
}

function clampHexColor(r: number, g: number, b: number): string {
  const toHex = (n: number) =>
    Math.max(0, Math.min(255, Math.round(n)))
      .toString(16)
      .padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`.toUpperCase();
}

function applyColorModifiers(hex: string, colorNode: XmlNode): string {
  if (!/^#[0-9A-F]{6}$/i.test(hex)) return hex;
  let r = Number.parseInt(hex.slice(1, 3), 16);
  let g = Number.parseInt(hex.slice(3, 5), 16);
  let b = Number.parseInt(hex.slice(5, 7), 16);

  const lumModNode = findChild(colorNode, 'lumMod');
  const lumOffNode = findChild(colorNode, 'lumOff');
  const tintNode = findChild(colorNode, 'tint');
  const shadeNode = findChild(colorNode, 'shade');

  if (lumModNode?.attrs.val) {
    const f = Number(lumModNode.attrs.val) / 100000;
    if (Number.isFinite(f)) {
      r *= f;
      g *= f;
      b *= f;
    }
  }
  if (lumOffNode?.attrs.val) {
    const off = (Number(lumOffNode.attrs.val) / 100000) * 255;
    if (Number.isFinite(off)) {
      r += off;
      g += off;
      b += off;
    }
  }
  if (tintNode?.attrs.val) {
    const t = Number(tintNode.attrs.val) / 100000;
    if (Number.isFinite(t)) {
      r = r * t + 255 * (1 - t);
      g = g * t + 255 * (1 - t);
      b = b * t + 255 * (1 - t);
    }
  }
  if (shadeNode?.attrs.val) {
    const sh = Number(shadeNode.attrs.val) / 100000;
    if (Number.isFinite(sh)) {
      r *= sh;
      g *= sh;
      b *= sh;
    }
  }

  return clampHexColor(r, g, b);
}

const DEFAULT_THEME_COLORS: Record<string, string> = {
  dk1: '#1E293B',
  lt1: '#FFFFFF',
  dk2: '#334155',
  lt2: '#F1F5F9',
  tx1: '#1E293B',
  tx2: '#475569',
  bg1: '#FFFFFF',
  bg2: '#F8FAFC',
  accent1: '#2563EB',
  accent2: '#EA580C',
  accent3: '#64748B',
  accent4: '#EAB308',
  accent5: '#0EA5E9',
  accent6: '#16A34A',
};

function parseThemeColors(themeAst: XmlNode): Record<string, string> {
  const palette: Record<string, string> = { ...DEFAULT_THEME_COLORS };
  const clrScheme = findFirstDesc(themeAst, 'clrScheme');
  if (!clrScheme) return palette;

  for (const slot of clrScheme.children) {
    const srgb = findChild(slot, 'srgbClr');
    const sysClr = findChild(slot, 'sysClr');
    const val = srgb?.attrs.val || sysClr?.attrs.lastClr || sysClr?.attrs.val;
    if (val && /^[0-9a-f]{6}$/i.test(val)) {
      palette[slot.localName] = `#${val.toUpperCase()}`;
    }
  }
  palette.tx1 = palette.dk1 || palette.tx1;
  palette.tx2 = palette.dk2 || palette.tx2;
  palette.bg1 = palette.lt1 || palette.bg1;
  palette.bg2 = palette.lt2 || palette.bg2;
  return palette;
}

function resolveColorNode(
  fillOrColorContainer: XmlNode | undefined,
  themeColors: Record<string, string>,
): { color?: string; opacity?: number } {
  if (!fillOrColorContainer) return {};
  const srgb = findChild(fillOrColorContainer, 'srgbClr');
  if (srgb?.attrs.val && /^[0-9a-f]{6}$/i.test(srgb.attrs.val)) {
    const alphaNode = findChild(srgb, 'alpha');
    const opacity = alphaNode?.attrs.val ? Number(alphaNode.attrs.val) / 100000 : undefined;
    return {
      color: applyColorModifiers(`#${srgb.attrs.val.toUpperCase()}`, srgb),
      ...(typeof opacity === 'number' && Number.isFinite(opacity) ? { opacity } : {}),
    };
  }
  const scheme = findChild(fillOrColorContainer, 'schemeClr');
  if (scheme?.attrs.val) {
    const mapped = themeColors[scheme.attrs.val];
    if (mapped) {
      const alphaNode = findChild(scheme, 'alpha');
      const opacity = alphaNode?.attrs.val ? Number(alphaNode.attrs.val) / 100000 : undefined;
      return {
        color: applyColorModifiers(mapped, scheme),
        ...(typeof opacity === 'number' && Number.isFinite(opacity) ? { opacity } : {}),
      };
    }
  }
  const prst = findChild(fillOrColorContainer, 'prstClr');
  if (prst?.attrs.val) {
    const named: Record<string, string> = {
      white: '#FFFFFF',
      black: '#000000',
      red: '#EF4444',
      blue: '#2563EB',
      green: '#16A34A',
      yellow: '#EAB308',
      gray: '#64748B',
    };
    const hex = named[prst.attrs.val.toLowerCase()];
    if (hex) return { color: hex };
  }
  return {};
}

function parseRelsXml(relsAst: XmlNode, ownerXmlPath: string): Record<string, { target: string; type: string }> {
  const map: Record<string, { target: string; type: string }> = {};
  for (const rel of findAllDesc(relsAst, 'Relationship')) {
    const id = rel.attrs.Id;
    const rawTarget = rel.attrs.Target;
    const targetMode = rel.attrs.TargetMode;
    if (!id || !rawTarget) continue;
    if (targetMode === 'External') {
      map[id] = { target: rawTarget, type: rel.attrs.Type || '' };
    } else {
      map[id] = {
        target: resolveRelTarget(ownerXmlPath, rawTarget),
        type: rel.attrs.Type || '',
      };
    }
  }
  return map;
}

interface XfrmBox {
  x: number;
  y: number;
  w: number;
  h: number;
  rotDeg?: number;
  flipH?: boolean;
  flipV?: boolean;
}

function readXfrm(xfrmNode: XmlNode | undefined): XfrmBox | null {
  if (!xfrmNode) return null;
  const off = findChild(xfrmNode, 'off');
  const ext = findChild(xfrmNode, 'ext');
  if (!off || !ext) return null;
  const x = Number(off.attrs.x);
  const y = Number(off.attrs.y);
  const w = Number(ext.attrs.cx);
  const h = Number(ext.attrs.cy);
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(w) || !Number.isFinite(h)) {
    return null;
  }
  const rotRaw = Number(xfrmNode.attrs.rot);
  const rotDeg = Number.isFinite(rotRaw) ? Math.round((rotRaw / 60000) * 10) / 10 : undefined;
  return {
    x,
    y,
    w,
    h,
    ...(rotDeg && Math.abs(rotDeg) > 0.2 ? { rotDeg } : {}),
    flipH: xfrmNode.attrs.flipH === '1',
    flipV: xfrmNode.attrs.flipV === '1',
  };
}

interface GroupTransform {
  xOffset: number;
  yOffset: number;
  xScale: number;
  yScale: number;
}

function applyGroupTransform(box: XfrmBox, grp?: GroupTransform): XfrmBox {
  if (!grp) return box;
  return {
    ...box,
    x: grp.xOffset + box.x * grp.xScale,
    y: grp.yOffset + box.y * grp.yScale,
    w: box.w * grp.xScale,
    h: box.h * grp.yScale,
  };
}

interface ParsedTextSummary {
  text: string;
  bullets?: string[];
  fontSizePx?: number;
  fontWeight?: number | string;
  fontStyle?: 'normal' | 'italic';
  fontFamily?: string;
  align?: 'left' | 'center' | 'right';
  verticalAlign?: 'top' | 'middle' | 'bottom';
  textColor?: string;
}

function extractTxBody(
  txBody: XmlNode | undefined,
  themeColors: Record<string, string>,
  ptToStageScale: number,
  defaultTextColor: string,
  defaultFontSizePx?: number,
): ParsedTextSummary | null {
  if (!txBody) return null;
  const paragraphs = findChildren(txBody, 'p');
  if (paragraphs.length === 0) return null;

  const bodyPr = findChild(txBody, 'bodyPr');
  const anchorAttr = bodyPr?.attrs.anchor;
  const verticalAlign: 'top' | 'middle' | 'bottom' | undefined =
    anchorAttr === 'ctr' ? 'middle' : anchorAttr === 'b' ? 'bottom' : anchorAttr === 't' ? 'top' : undefined;

  // PowerPoint auto-shrink percentage (e.g. fontScale="80000" => 0.80)
  const normAutofit = findChild(bodyPr, 'normAutofit');
  const fontScaleRaw = normAutofit?.attrs.fontScale ? Number(normAutofit.attrs.fontScale) : 100000;
  const autofitScale =
    Number.isFinite(fontScaleRaw) && fontScaleRaw > 0
      ? Math.max(0.4, Math.min(1.0, fontScaleRaw / 100000))
      : 1.0;

  const lstStyle = findChild(txBody, 'lstStyle');
  const lvl1pPr = findChild(lstStyle, 'lvl1pPr');
  const lvl1DefRPr = findChild(lvl1pPr, 'defRPr');
  const lstDefColor = resolveColorNode(findChild(lvl1DefRPr, 'solidFill'), themeColors).color;
  const lstDefSzPx =
    lvl1DefRPr?.attrs.sz && Number.isFinite(Number(lvl1DefRPr.attrs.sz))
      ? Math.max(11, Math.min(160, Math.round((Number(lvl1DefRPr.attrs.sz) / 100) * ptToStageScale)))
      : undefined;

  const lines: string[] = [];
  let chosenFontSize: number | undefined;
  let chosenWeight: number | string | undefined;
  let chosenItalic = false;
  let chosenFamily: string | undefined;
  let chosenAlign: 'left' | 'center' | 'right' | undefined;
  let chosenColor: string | undefined;

  for (let pi = 0; pi < paragraphs.length; pi++) {
    const p = paragraphs[pi];
    const pPr = findChild(p, 'pPr');
    const pDefRPr = findChild(pPr, 'defRPr');
    if (pPr?.attrs.algn && !chosenAlign) {
      if (pPr.attrs.algn === 'ctr') chosenAlign = 'center';
      else if (pPr.attrs.algn === 'r') chosenAlign = 'right';
      else chosenAlign = 'left';
    }
    const buChar = findChild(pPr, 'buChar')?.attrs.char;
    const buAuto = findChild(pPr, 'buAutoNum');
    const prefix = buAuto ? `${pi + 1}. ` : buChar ? `${buChar} ` : '';

    let pText = '';
    for (const child of p.children) {
      if (child.localName === 'r' || child.localName === 'fld') {
        const rPr = findChild(child, 'rPr');
        const tNode = findChild(child, 't');
        const chunk = tNode?.text ?? '';
        if (!chunk) continue;
        pText += chunk;

        const szStr = rPr?.attrs.sz || pDefRPr?.attrs.sz;
        if (!chosenFontSize && szStr) {
          const pt = Number(szStr) / 100;
          if (Number.isFinite(pt) && pt > 0) {
            chosenFontSize = Math.max(11, Math.min(160, Math.round(pt * ptToStageScale * autofitScale)));
          }
        }
        if (!chosenWeight && (rPr?.attrs.b === '1' || pDefRPr?.attrs.b === '1')) {
          chosenWeight = 700;
        }
        if (!chosenItalic && (rPr?.attrs.i === '1' || pDefRPr?.attrs.i === '1')) {
          chosenItalic = true;
        }
        if (!chosenFamily) {
          const latin = findChild(rPr, 'latin') || findChild(rPr, 'ea') || findChild(pDefRPr, 'latin');
          if (latin?.attrs.typeface && !latin.attrs.typeface.startsWith('+')) {
            chosenFamily = latin.attrs.typeface;
          }
        }
        if (!chosenColor) {
          const c =
            resolveColorNode(findChild(rPr, 'solidFill'), themeColors).color ||
            resolveColorNode(findChild(pDefRPr, 'solidFill'), themeColors).color;
          if (c) chosenColor = c;
        }
      } else if (child.localName === 'br') {
        pText += '\n';
      }
    }

    const trimmed = pText.trim();
    if (trimmed) {
      lines.push(`${prefix}${trimmed}`);
    }
  }

  if (lines.length === 0) return null;

  const resolvedFontSize =
    chosenFontSize ||
    (lstDefSzPx ? Math.round(lstDefSzPx * autofitScale) : defaultFontSizePx ? Math.round(defaultFontSizePx * autofitScale) : undefined);

  return {
    text: lines.join('\n'),
    ...(lines.length > 1 ? { bullets: lines } : {}),
    ...(resolvedFontSize ? { fontSizePx: Math.max(11, resolvedFontSize) } : {}),
    ...(chosenWeight ? { fontWeight: chosenWeight } : {}),
    ...(chosenItalic ? { fontStyle: 'italic' } : {}),
    ...(chosenFamily ? { fontFamily: chosenFamily } : {}),
    ...(chosenAlign ? { align: chosenAlign } : {}),
    ...(verticalAlign ? { verticalAlign } : {}),
    textColor: chosenColor || lstDefColor || defaultTextColor,
  };
}

function mapPptxPrstToShape(
  prst: string | undefined,
  hasText: boolean,
): DocumentaryCustomPrimitive['shape'] {
  const k = String(prst || '').toLowerCase();
  if (k === 'ellipse' || k === 'oval') return 'ellipse';
  if (k === 'rightarrow' || k === 'leftarrow' || k === 'uparrow' || k === 'downarrow' || k === 'line') {
    return 'arrow';
  }
  if (k === 'roundrect') return hasText ? 'card' : 'rect';
  return hasText && k === '' ? 'text' : 'rect';
}

function extractGradFillFromSpPr(
  spPr: XmlNode | undefined,
  themeColors: Record<string, string>,
): { from: string; to: string; angle?: number } | undefined {
  const gradFill = findChild(spPr, 'gradFill');
  if (!gradFill) return undefined;
  const stops = findAllDesc(gradFill, 'gs');
  const colors = stops
    .map((gs) => resolveColorNode(gs, themeColors).color)
    .filter((c): c is string => Boolean(c));
  if (colors.length < 2) return undefined;
  const lin = findChild(gradFill, 'lin');
  const ang = lin?.attrs.ang ? Math.round(Number(lin.attrs.ang) / 60000) : 135;
  return { from: colors[0], to: colors[colors.length - 1], angle: ang };
}

function parsePptxTimingAnimations(
  sldAst: XmlNode,
): Map<string, DocumentaryElementAnimation> {
  const animMap = new Map<string, DocumentaryElementAnimation>();
  const timing = findFirstDesc(sldAst, 'timing');
  if (!timing) return animMap;

  const nodes = findAllDesc(timing, 'cTn');
  const totalEntr = nodes.filter((c) => c.attrs.presetClass === 'entr').length;
  const stepStride = totalEntr > 0 ? Math.min(0.1, 0.68 / totalEntr) : 0.08;
  let entrOrder = 0;
  let exitOrder = 0;

  for (const cTn of nodes) {
    const presetClass = cTn.attrs.presetClass;
    if (presetClass !== 'entr' && presetClass !== 'exit' && presetClass !== 'emph') continue;
    const presetId = Number(cTn.attrs.presetID || 0);
    const spTgt = findFirstDesc(cTn, 'spTgt');
    const spid = spTgt?.attrs.spid;
    if (!spid) continue;

    const existing: DocumentaryElementAnimation = animMap.get(spid) || {
      entrance: 'fade',
      exit: 'none',
    };

    if (presetClass === 'entr') {
      let entrance: DocumentaryElementAnimation['entrance'] = 'fade';
      if (presetId === 2) entrance = 'slide-up'; // Fly In
      else if (presetId === 22) entrance = 'draw'; // Wipe
      else if (presetId === 23 || presetId === 53) entrance = 'scale-pop'; // Zoom / Grow
      else if (presetId === 10) entrance = 'fade';
      existing.entrance = entrance;
      existing.enterAt = Number(Math.min(0.72, entrOrder * stepStride).toFixed(3));
      entrOrder += 1;
    } else if (presetClass === 'exit') {
      let exit: DocumentaryElementAnimation['exit'] = 'fade';
      if (presetId === 2 || presetId === 23) exit = 'scale-out';
      existing.exit = exit;
      const baseEnter = typeof existing.enterAt === 'number' ? existing.enterAt : 0.1;
      existing.exitAt = Number(Math.max(baseEnter + 0.18, Math.min(0.96, 0.86 + exitOrder * 0.02)).toFixed(3));
      exitOrder += 1;
    } else if (presetClass === 'emph') {
      const baseEnter = typeof existing.enterAt === 'number' ? existing.enterAt : 0.1;
      existing.highlightAt = Number(Math.min(0.85, Math.max(baseEnter + 0.1, 0.25)).toFixed(3));
    }

    animMap.set(spid, existing);
  }

  return animMap;
}

function extractBackgroundFromXml(
  ast: XmlNode | undefined,
  rels: Record<string, { target: string; type: string }>,
  themeColors: Record<string, string>,
): {
  backgroundColor?: string;
  backgroundGradient?: { from: string; to: string; angle?: number };
  backgroundImageZipPath?: string;
} {
  if (!ast) return {};
  const cSld = findFirstDesc(ast, 'cSld');
  const bg = findChild(cSld, 'bg');
  if (!bg) return {};

  const bgRef = findChild(bg, 'bgRef');
  if (bgRef) {
    const col = resolveColorNode(bgRef, themeColors).color;
    if (col) return { backgroundColor: col };
  }

  const bgPr = findChild(bg, 'bgPr');
  if (!bgPr) return {};

  const solidFill = findChild(bgPr, 'solidFill');
  if (solidFill) {
    const col = resolveColorNode(solidFill, themeColors).color;
    if (col) return { backgroundColor: col };
  }

  const gradFill = findChild(bgPr, 'gradFill');
  if (gradFill) {
    const stops = findAllDesc(gradFill, 'gs');
    const colors = stops
      .map((gs) => resolveColorNode(gs, themeColors).color)
      .filter((c): c is string => Boolean(c));
    if (colors.length >= 2) {
      const lin = findChild(gradFill, 'lin');
      const ang = lin?.attrs.ang ? Math.round(Number(lin.attrs.ang) / 60000) : 135;
      return {
        backgroundColor: colors[0],
        backgroundGradient: { from: colors[0], to: colors[colors.length - 1], angle: ang },
      };
    }
    if (colors.length === 1) return { backgroundColor: colors[0] };
  }

  const blipFill = findChild(bgPr, 'blipFill');
  const blip = findChild(blipFill, 'blip');
  const embedId = blip?.attrs['r:embed'] || blip?.attrs.embed;
  if (embedId && rels[embedId]) {
    return { backgroundImageZipPath: normalizeZipPath(rels[embedId].target) };
  }

  return {};
}

function inferAspectRatio(widthEmu: number, heightEmu: number): DocumentaryAspectRatio {
  if (!widthEmu || !heightEmu) return '16:9';
  const ratio = widthEmu / heightEmu;
  if (ratio < 0.72) return '9:16';
  if (ratio < 0.92) return '4:5';
  if (ratio <= 1.15) return '1:1';
  return '16:9';
}

function getContrastFallbackTextColor(bgHex?: string): string {
  if (!bgHex || !/^#[0-9A-F]{6}$/i.test(bgHex)) return '#0F172A';
  const r = Number.parseInt(bgHex.slice(1, 3), 16);
  const g = Number.parseInt(bgHex.slice(3, 5), 16);
  const b = Number.parseInt(bgHex.slice(5, 7), 16);
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return lum < 0.45 ? '#F8FAFC' : '#0F172A';
}

export function isPptxZipArchive(entries: Record<string, Uint8Array>): boolean {
  const keys = Object.keys(entries).map((k) => normalizeZipPath(k).toLowerCase());
  return keys.includes('ppt/presentation.xml');
}

export function parsePptxArchiveEntries(entries: Record<string, Uint8Array>): PptxParsedArchive {
  const fileLookup = new Map<string, Uint8Array>();
  const mediaByZipPath: Record<string, PptxMediaBinary> = {};

  for (const [rawKey, bytes] of Object.entries(entries)) {
    const norm = normalizeZipPath(rawKey);
    fileLookup.set(norm.toLowerCase(), bytes);
    if (norm.toLowerCase().startsWith('ppt/media/')) {
      const fileName = norm.split('/').pop() || 'media.png';
      const ext = fileName.includes('.') ? fileName.split('.').pop()!.toLowerCase() : 'png';
      mediaByZipPath[norm.toLowerCase()] = {
        zipPath: norm,
        fileName,
        mimeType: MIME_BY_EXT[ext] || 'application/octet-stream',
        bytes,
      };
    }
  }

  const readAst = (zipPath: string): XmlNode | undefined => {
    const bytes = fileLookup.get(normalizeZipPath(zipPath).toLowerCase());
    if (!bytes) return undefined;
    return parseXmlToAst(decodeUtf8(bytes));
  };

  const readRels = (xmlPath: string): Record<string, { target: string; type: string }> => {
    const relsAst = readAst(getRelsPathForXml(xmlPath));
    return relsAst ? parseRelsXml(relsAst, xmlPath) : {};
  };

  // Theme colors
  const themeAst = readAst('ppt/theme/theme1.xml');
  const themeColors = themeAst ? parseThemeColors(themeAst) : { ...DEFAULT_THEME_COLORS };

  // Presentation order + slide dimensions
  const presPath = 'ppt/presentation.xml';
  const presAst = readAst(presPath);
  const presRels = readRels(presPath);
  const sldSz = presAst ? findFirstDesc(presAst, 'sldSz') : undefined;
  const slideWidthEmu = Math.max(1000, Number(sldSz?.attrs.cx) || 12192000);
  const slideHeightEmu = Math.max(1000, Number(sldSz?.attrs.cy) || 6858000);
  const aspectRatio = inferAspectRatio(slideWidthEmu, slideHeightEmu);

  // Stage renders at 1920x1080 for 16:9 (height 1080 -> slideHeightPt * scale = 1080)
  const slideHeightPt = slideHeightEmu / 12700;
  const stageHeightPx = aspectRatio === '16:9' ? 1080 : aspectRatio === '9:16' ? 1920 : aspectRatio === '4:5' ? 1350 : 1080;
  const ptToStageScale = stageHeightPx / Math.max(120, slideHeightPt);

  const orderedSlidePaths: string[] = [];
  if (presAst) {
    for (const sldId of findAllDesc(presAst, 'sldId')) {
      const rid = sldId.attrs['r:id'] || sldId.attrs.id;
      if (rid && presRels[rid]) {
        orderedSlidePaths.push(normalizeZipPath(presRels[rid].target));
      }
    }
  }
  if (orderedSlidePaths.length === 0) {
    // Fallback numerical sort of ppt/slides/slide*.xml
    for (const k of Array.from(fileLookup.keys()).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))) {
      if (/^ppt\/slides\/slide\d+\.xml$/i.test(k)) {
        orderedSlidePaths.push(k);
      }
    }
  }

  // Core metadata title if present
  const coreAst = readAst('docProps/core.xml');
  const coreTitle = coreAst ? findFirstDesc(coreAst, 'title')?.text.trim() : undefined;

  const slides: PptxParsedSlide[] = [];

  for (let idx = 0; idx < orderedSlidePaths.length; idx++) {
    const slidePath = orderedSlidePaths[idx];
    const sldAst = readAst(slidePath);
    if (!sldAst) continue;

    const sldRels = readRels(slidePath);
    const animMap = parsePptxTimingAnimations(sldAst);

    // Resolve layout + master inheritance for background
    let layoutAst: XmlNode | undefined;
    let layoutRels: Record<string, { target: string; type: string }> = {};
    let masterAst: XmlNode | undefined;
    let masterRels: Record<string, { target: string; type: string }> = {};

    for (const rel of Object.values(sldRels)) {
      if (rel.type.includes('/slideLayout')) {
        layoutAst = readAst(rel.target);
        layoutRels = readRels(rel.target);
        for (const lRel of Object.values(layoutRels)) {
          if (lRel.type.includes('/slideMaster')) {
            masterAst = readAst(lRel.target);
            masterRels = readRels(lRel.target);
          }
        }
      }
    }

    const sldBg = extractBackgroundFromXml(sldAst, sldRels, themeColors);
    const layoutBg = extractBackgroundFromXml(layoutAst, layoutRels, themeColors);
    const masterBg = extractBackgroundFromXml(masterAst, masterRels, themeColors);

    const backgroundColor =
      sldBg.backgroundColor || layoutBg.backgroundColor || masterBg.backgroundColor || '#FFFFFF';
    const backgroundGradient =
      sldBg.backgroundGradient || layoutBg.backgroundGradient || masterBg.backgroundGradient;
    const backgroundImageZipPath =
      sldBg.backgroundImageZipPath || layoutBg.backgroundImageZipPath || masterBg.backgroundImageZipPath;
    const defaultTextColor = getContrastFallbackTextColor(backgroundColor);

    const referencedMediaPaths: string[] = [];
    if (backgroundImageZipPath) {
      referencedMediaPaths.push(backgroundImageZipPath);
    }

    const primitives: DocumentaryCustomPrimitive[] = [];
    let layerCounter = 1;
    let detectedTitle = '';

    const toPctBox = (box: XfrmBox) => ({
      x: Number(((box.x / slideWidthEmu) * 100).toFixed(2)),
      y: Number(((box.y / slideHeightEmu) * 100).toFixed(2)),
      w: Number(Math.max(1, (box.w / slideWidthEmu) * 100).toFixed(2)),
      h: Number(Math.max(1, (box.h / slideHeightEmu) * 100).toFixed(2)),
    });

    // Build placeholder geometry lookup & default text style sizes from layout + master
    const placeholderBoxes = new Map<string, XfrmBox>();
    const collectPlaceholders = (ast: XmlNode | undefined) => {
      const tree = findFirstDesc(ast, 'spTree');
      if (!tree) return;
      for (const sp of findAllDesc(tree, 'sp')) {
        const ph = findFirstDesc(findChild(sp, 'nvSpPr'), 'ph');
        if (!ph) continue;
        const box = readXfrm(findChild(findChild(sp, 'spPr'), 'xfrm'));
        if (!box) continue;
        const pType = ph.attrs.type || 'body';
        const pIdx = ph.attrs.idx || '';
        const keyExact = `${pType}:${pIdx}`;
        if (!placeholderBoxes.has(keyExact)) placeholderBoxes.set(keyExact, box);
        if (!placeholderBoxes.has(pType)) placeholderBoxes.set(pType, box);
      }
    };
    collectPlaceholders(masterAst);
    collectPlaceholders(layoutAst);

    const resolveTxStyleDefaults = (phType?: string): { fontSizePx?: number; color?: string } => {
      const txStyles = findFirstDesc(masterAst, 'txStyles');
      if (!txStyles) return {};
      const styleNode =
        phType === 'title' || phType === 'ctrTitle'
          ? findChild(txStyles, 'titleStyle')
          : phType === 'body' || phType === 'subTitle'
            ? findChild(txStyles, 'bodyStyle')
            : findChild(txStyles, 'otherStyle');
      const lvl1 = findChild(styleNode, 'lvl1pPr');
      const defRPr = findChild(lvl1, 'defRPr');
      const szRaw = Number(defRPr?.attrs.sz);
      const fontSizePx =
        Number.isFinite(szRaw) && szRaw > 0
          ? Math.max(12, Math.min(180, Math.round((szRaw / 100) * ptToStageScale)))
          : undefined;
      const color = resolveColorNode(findChild(defRPr, 'solidFill'), themeColors).color;
      return { fontSizePx, color };
    };

    const walkSpTree = (
      container: XmlNode | undefined,
      activeRels: Record<string, { target: string; type: string }>,
      skipPlaceholders: boolean,
      grp?: GroupTransform,
    ) => {
      if (!container) return;
      for (const ch of container.children) {
        if (ch.localName === 'grpSp') {
          const grpSpPr = findChild(ch, 'grpSpPr');
          const xfrmNode = findChild(grpSpPr, 'xfrm');
          const box = readXfrm(xfrmNode);
          const chOff = findChild(xfrmNode, 'chOff');
          const chExt = findChild(xfrmNode, 'chExt');
          if (box && chOff && chExt) {
            const cx = Number(chOff.attrs.x) || 0;
            const cy = Number(chOff.attrs.y) || 0;
            const cw = Math.max(1, Number(chExt.attrs.cx) || box.w);
            const chh = Math.max(1, Number(chExt.attrs.cy) || box.h);
            const outer = applyGroupTransform(box, grp);
            const xScale = outer.w / cw;
            const yScale = outer.h / chh;
            walkSpTree(ch, activeRels, skipPlaceholders, {
              xOffset: outer.x - cx * xScale,
              yOffset: outer.y - cy * yScale,
              xScale,
              yScale,
            });
          } else {
            walkSpTree(ch, activeRels, skipPlaceholders, grp);
          }
          continue;
        }

        if (ch.localName === 'pic') {
          const nv = findChild(findChild(ch, 'nvPicPr'), 'cNvPr');
          const spid = nv?.attrs.id || '';
          const name = nv?.attrs.name || '';
          const blipFill = findChild(ch, 'blipFill');
          const blip = findChild(blipFill, 'blip');
          const embedId = blip?.attrs['r:embed'] || blip?.attrs.embed;
          const spPr = findChild(ch, 'spPr');
          const rawBox = readXfrm(findChild(spPr, 'xfrm'));
          if (!embedId || !activeRels[embedId] || !rawBox) continue;

          const mediaPath = normalizeZipPath(activeRels[embedId].target);
          referencedMediaPaths.push(mediaPath);
          const absBox = applyGroupTransform(rawBox, grp);
          const pct = toPctBox(absBox);

          primitives.push({
            id: `pptx-s${idx + 1}-pic-${layerCounter}`,
            pptxShapeName: name || undefined,
            shape: 'image',
            coordSystem: 'percent',
            x: pct.x,
            y: pct.y,
            w: pct.w,
            h: pct.h,
            rotation: absBox.rotDeg,
            assetPath: mediaPath,
            imageFit: 'contain',
            fill: 'transparent',
            stroke: 'none',
            layerOrder: layerCounter++,
            animation: animMap.get(spid) || { entrance: 'fade', exit: 'none', enterAt: 0 },
          });
          continue;
        }

        if (ch.localName === 'cxnSp') {
          const nv = findChild(findChild(ch, 'nvCxnSpPr'), 'cNvPr');
          const spid = nv?.attrs.id || '';
          const spPr = findChild(ch, 'spPr');
          const xfrmNode = findChild(spPr, 'xfrm');
          const rawBox = readXfrm(xfrmNode);
          if (!rawBox) continue;
          const absBox = applyGroupTransform(rawBox, grp);
          const pct = toPctBox(absBox);

          const ln = findChild(spPr, 'ln');
          const strokeCol = resolveColorNode(findChild(ln, 'solidFill'), themeColors).color || '#F59E0B';
          const lnWidthPx = ln?.attrs.w ? Math.max(1.5, Math.min(10, Number(ln.attrs.w) / 12700)) : 3;
          const prstDash = findChild(ln, 'prstDash')?.attrs.val;
          const dashArray = prstDash && prstDash !== 'solid' ? '8 5' : undefined;
          const tailEnd = findChild(ln, 'tailEnd');
          const hasArrow = Boolean(tailEnd && tailEnd.attrs.type && tailEnd.attrs.type !== 'none');

          const x1 = absBox.flipH ? pct.x + pct.w : pct.x;
          const y1 = absBox.flipV ? pct.y + pct.h : pct.y;
          const x2 = absBox.flipH ? pct.x : pct.x + pct.w;
          const y2 = absBox.flipV ? pct.y : pct.y + pct.h;

          primitives.push({
            id: `pptx-s${idx + 1}-conn-${layerCounter}`,
            pptxShapeName: nv?.attrs.name || undefined,
            shape: hasArrow ? 'arrow' : 'line',
            coordSystem: 'percent',
            x: x1,
            y: y1,
            x2,
            y2,
            stroke: strokeCol,
            ...(dashArray ? { dashArray } : {}),
            lineWidth: lnWidthPx,
            layerOrder: layerCounter++,
            animation: animMap.get(spid) || { entrance: 'draw', exit: 'none', enterAt: 0.08 },
          });
          continue;
        }

        if (ch.localName === 'sp') {
          const nvPr = findChild(ch, 'nvSpPr');
          const cNvPr = findChild(nvPr, 'cNvPr');
          const ph = findFirstDesc(nvPr, 'ph');
          if (skipPlaceholders && ph) continue;

          const spid = cNvPr?.attrs.id || '';
          const spPr = findChild(ch, 'spPr');
          let rawBox = readXfrm(findChild(spPr, 'xfrm'));
          if (!rawBox && ph) {
            const pType = ph.attrs.type || 'body';
            const pIdx = ph.attrs.idx || '';
            rawBox =
              placeholderBoxes.get(`${pType}:${pIdx}`) ||
              placeholderBoxes.get(pType) ||
              null;
          }
          if (!rawBox) continue;

          const absBox = applyGroupTransform(rawBox, grp);
          const pct = toPctBox(absBox);
          const prstGeom = findChild(spPr, 'prstGeom');
          const prst = prstGeom?.attrs.prst;

          // Read roundRect corner radius adjustment if present
          let cornerRadius: number | undefined;
          if (prst === 'roundRect') {
            const gd = findFirstDesc(prstGeom, 'gd');
            const fmla = gd?.attrs.fmla || '';
            const valMatch = fmla.match(/val\s+(\d+)/);
            const adj = valMatch ? Number(valMatch[1]) / 100000 : 0.16667;
            const minSidePx = Math.min(
              (pct.w / 100) * (aspectRatio === '16:9' ? 1920 : 1080),
              (pct.h / 100) * stageHeightPx,
            );
            cornerRadius = Math.max(4, Math.min(48, Math.round(minSidePx * adj)));
          } else if (prst === 'rect') {
            cornerRadius = 0;
          }

          const noFill = Boolean(findChild(spPr, 'noFill'));
          const gradFill = noFill ? undefined : extractGradFillFromSpPr(spPr, themeColors);
          const solidFillNode = findChild(spPr, 'solidFill');
          const fillResolved = noFill ? {} : resolveColorNode(solidFillNode, themeColors);
          const lnNode = findChild(spPr, 'ln');
          const noLn = Boolean(findChild(lnNode, 'noFill'));
          const strokeResolved = noLn ? {} : resolveColorNode(findChild(lnNode, 'solidFill'), themeColors);
          const prstDash = !noLn ? findChild(lnNode, 'prstDash')?.attrs.val : undefined;
          const dashArray = prstDash && prstDash !== 'solid' ? '8 5' : undefined;

          const styleNode = findChild(ch, 'style');
          const styleFillColor =
            !noFill && !fillResolved.color && !gradFill
              ? resolveColorNode(findChild(styleNode, 'fillRef'), themeColors).color
              : undefined;
          const fillColor = fillResolved.color || gradFill?.from || styleFillColor || 'transparent';

          const txDefaults = resolveTxStyleDefaults(ph?.attrs.type);
          const txSummary = extractTxBody(
            findChild(ch, 'txBody'),
            themeColors,
            ptToStageScale,
            txDefaults.color ||
              (fillColor !== 'transparent' ? getContrastFallbackTextColor(fillColor) : defaultTextColor),
            txDefaults.fontSizePx,
          );

          if (ph?.attrs.type === 'title' || ph?.attrs.type === 'ctrTitle') {
            if (!detectedTitle && txSummary?.text) detectedTitle = txSummary.text.split('\n')[0];
          } else if (!detectedTitle && txSummary?.text && pct.y < 28) {
            detectedTitle = txSummary.text.split('\n')[0];
          }

          // Skip completely empty transparent placeholder frames
          if (!txSummary && fillColor === 'transparent' && !strokeResolved.color && !gradFill) {
            continue;
          }

          const shape = mapPptxPrstToShape(prst, Boolean(txSummary));
          const isTransparentText =
            shape === 'text' || (fillColor === 'transparent' && !strokeResolved.color && !gradFill);
          const prstLower = String(prst || '').toLowerCase();
          const arrowDir: DocumentaryCustomPrimitive['arrowDirection'] | undefined =
            prstLower === 'rightarrow'
              ? 'right'
              : prstLower === 'leftarrow'
                ? 'left'
                : prstLower === 'uparrow'
                  ? 'up'
                  : prstLower === 'downarrow'
                    ? 'down'
                    : undefined;

          primitives.push({
            id: `pptx-s${idx + 1}-sp-${layerCounter}`,
            pptxShapeName: cNvPr?.attrs.name || undefined,
            shape: isTransparentText && txSummary ? 'text' : shape,
            coordSystem: 'percent',
            x: pct.x,
            y: pct.y,
            w: pct.w,
            h: pct.h,
            ...(shape === 'ellipse' ? { rx: pct.w / 2, ry: pct.h / 2 } : {}),
            ...(shape === 'arrow'
              ? arrowDir === 'up' || arrowDir === 'down'
                ? {
                    x: Number((pct.x + pct.w / 2).toFixed(2)),
                    y: arrowDir === 'down' ? pct.y : Number((pct.y + pct.h).toFixed(2)),
                    x2: Number((pct.x + pct.w / 2).toFixed(2)),
                    y2: arrowDir === 'down' ? Number((pct.y + pct.h).toFixed(2)) : pct.y,
                    arrowDirection: arrowDir,
                  }
                : {
                    x: arrowDir === 'left' ? Number((pct.x + pct.w).toFixed(2)) : pct.x,
                    y: Number((pct.y + pct.h / 2).toFixed(2)),
                    x2: arrowDir === 'left' ? pct.x : Number((pct.x + pct.w).toFixed(2)),
                    y2: Number((pct.y + pct.h / 2).toFixed(2)),
                    ...(arrowDir ? { arrowDirection: arrowDir } : {}),
                  }
              : {}),
            fill: fillColor,
            ...(gradFill ? { backgroundGradient: gradFill } : {}),
            stroke:
              strokeResolved.color ||
              (shape === 'arrow' && fillColor !== 'transparent' ? fillColor : 'none'),
            ...(dashArray ? { dashArray } : {}),
            ...(cornerRadius !== undefined ? { cornerRadius, radius: cornerRadius } : {}),
            lineWidth: lnNode?.attrs.w ? Math.max(1, Math.min(8, Number(lnNode.attrs.w) / 12700)) : 2,
            ...(fillResolved.opacity !== undefined ? { opacity: fillResolved.opacity } : {}),
            rotation: absBox.rotDeg,
            ...(txSummary
              ? {
                  text: txSummary.text,
                  ...(txSummary.bullets ? { bullets: txSummary.bullets } : {}),
                  textColor: txSummary.textColor,
                  fontSize: txSummary.fontSizePx || 24,
                  fontWeight: txSummary.fontWeight || (ph?.attrs.type === 'title' ? 700 : 500),
                  ...(txSummary.fontStyle ? { fontStyle: txSummary.fontStyle } : {}),
                  ...(txSummary.fontFamily ? { fontFamily: txSummary.fontFamily } : {}),
                  align: txSummary.align || (ph?.attrs.type === 'ctrTitle' ? 'center' : 'left'),
                  ...(txSummary.verticalAlign ? { verticalAlign: txSummary.verticalAlign } : {}),
                  maxLines: 14,
                }
              : {}),
            layerOrder: layerCounter++,
            animation: animMap.get(spid) || {
              entrance: 'fade',
              exit: 'none',
              enterAt: Math.min(0.65, (layerCounter - 1) * 0.04),
            },
          });
          continue;
        }

        if (ch.localName === 'graphicFrame') {
          const xfrmNode = findChild(ch, 'xfrm');
          const rawBox = readXfrm(xfrmNode);
          const tbl = findFirstDesc(ch, 'tbl');
          if (!rawBox || !tbl) continue;

          const absBox = applyGroupTransform(rawBox, grp);
          const tblGrid = findChild(tbl, 'tblGrid');
          const gridCols = findChildren(tblGrid, 'gridCol').map((gc) => Math.max(1, Number(gc.attrs.w) || 1));
          const totalColW = gridCols.reduce((a, b) => a + b, 0) || 1;
          const rows = findChildren(tbl, 'tr');
          const rowHeights = rows.map((tr) => Math.max(1, Number(tr.attrs.h) || 1));
          const totalRowH = rowHeights.reduce((a, b) => a + b, 0) || 1;

          let curY = absBox.y;
          for (let ri = 0; ri < rows.length; ri++) {
            const rowH = (rowHeights[ri] / totalRowH) * absBox.h;
            const cells = findChildren(rows[ri], 'tc');
            let curX = absBox.x;
            for (let ci = 0; ci < cells.length; ci++) {
              const colW = ((gridCols[ci] ?? totalColW / Math.max(1, cells.length)) / totalColW) * absBox.w;
              const tc = cells[ci];
              const tcPr = findChild(tc, 'tcPr');
              const tcFill = resolveColorNode(findChild(tcPr, 'solidFill'), themeColors).color;
              const cellBg = tcFill || (ri === 0 ? themeColors.accent1 || '#1E293B' : ri % 2 === 1 ? '#F8FAFC' : '#FFFFFF');
              const tx = extractTxBody(
                findChild(tc, 'txBody'),
                themeColors,
                ptToStageScale,
                getContrastFallbackTextColor(cellBg),
              );
              const pct = toPctBox({ x: curX, y: curY, w: colW, h: rowH });
              primitives.push({
                id: `pptx-s${idx + 1}-tbl-${ri}-${ci}-${layerCounter}`,
                shape: 'rect',
                coordSystem: 'percent',
                x: pct.x,
                y: pct.y,
                w: pct.w,
                h: pct.h,
                cornerRadius: 0,
                radius: 0,
                fill: cellBg,
                stroke: 'rgba(148, 163, 184, 0.45)',
                lineWidth: 1,
                text: tx?.text || '',
                textColor: tx?.textColor || getContrastFallbackTextColor(cellBg),
                fontSize: tx?.fontSizePx || 18,
                fontWeight: ri === 0 ? 700 : 500,
                align: tx?.align || 'left',
                verticalAlign: tx?.verticalAlign || 'middle',
                maxLines: 4,
                layerOrder: layerCounter++,
                animation: { entrance: 'fade', exit: 'none', enterAt: Math.min(0.6, ri * 0.06) },
              });
              curX += colW;
            }
            curY += rowH;
          }
        }
      }
    };

    // Walk decorative master & layout elements (unless slide explicitly hides master/layout graphics)
    const showMasterSp = sldAst.attrs.showMasterSp !== '0';
    if (showMasterSp) {
      walkSpTree(findFirstDesc(masterAst, 'spTree'), masterRels, true);
      walkSpTree(findFirstDesc(layoutAst, 'spTree'), layoutRels, true);
    }
    const spTree = findFirstDesc(sldAst, 'spTree');
    walkSpTree(spTree, sldRels, false);

    // Speaker notes
    let speakerNotes = '';
    for (const rel of Object.values(sldRels)) {
      if (rel.type.includes('/notesSlide')) {
        const noteAst = readAst(rel.target);
        const noteSpTree = findFirstDesc(noteAst, 'spTree');
        if (noteSpTree) {
          const texts: string[] = [];
          for (const sp of findAllDesc(noteSpTree, 'sp')) {
            const ph = findFirstDesc(sp, 'ph');
            if (ph?.attrs.type === 'sldNum') continue;
            const summary = extractTxBody(findChild(sp, 'txBody'), themeColors, ptToStageScale, '#000000');
            if (summary?.text) texts.push(summary.text);
          }
          speakerNotes = texts.join(' ').trim();
        }
      }
    }

    slides.push({
      slideNumber: idx + 1,
      slidePath,
      title: detectedTitle || `Slide ${idx + 1}`,
      speakerNotes,
      backgroundColor,
      ...(backgroundGradient ? { backgroundGradient } : {}),
      ...(backgroundImageZipPath ? { backgroundImageZipPath } : {}),
      defaultTextColor,
      primitives,
      referencedMediaPaths: Array.from(new Set(referencedMediaPaths)),
    });
  }

  return {
    title: coreTitle || slides[0]?.title || 'PowerPoint Presentation',
    aspectRatio,
    slideWidthEmu,
    slideHeightEmu,
    slides,
    mediaByZipPath,
  };
}
