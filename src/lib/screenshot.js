import { domToBlob } from 'modern-screenshot';

// Google Fonts の CSS は別オリジンで、ライブラリからは読めない（cssRules が参照できない）。
// 全部を埋め込むと数 MB になるので、画面の文字を含む分割だけを取り出して渡す
const FONT_LINK_SELECTOR = 'link[rel="stylesheet"][href^="https://fonts.googleapis.com/"]';

function inUnicodeRange(code, range) {
  return range.split(',').some((part) => {
    const [from, to = from] = part.trim().replace(/^U\+/i, '').split('-');
    return code >= parseInt(from.replace(/\?/g, '0'), 16) && code <= parseInt(to.replace(/\?/g, 'F'), 16);
  });
}

export function pickFontFaces(css, text) {
  const codes = [...new Set(text)].map((c) => c.codePointAt(0));
  return (css.match(/@font-face\s*{[^}]*}/g) ?? []).filter((face) => {
    const range = face.match(/unicode-range:\s*([^;}]+)/)?.[1];
    return !range || codes.some((code) => inUnicodeRange(code, range));
  });
}

async function fetchOk(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return res;
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

async function embedFontFace(face) {
  const url = face.match(/url\(["']?([^"')]+)/)?.[1];
  if (!url) return '';
  const blob = await (await fetchOk(url)).blob();
  return face.replace(url, await blobToDataUrl(blob));
}

// 取れなければ端末の書体で画像にする（オフラインでもコピーできるように）
async function buildFontCss(text) {
  const link = document.querySelector(FONT_LINK_SELECTOR);
  if (!link) return '';
  try {
    const css = await (await fetchOk(link.href)).text();
    return (await Promise.all(pickFontFaces(css, text).map(embedFontFace))).join('\n');
  } catch {
    return '';
  }
}

const SHARE_PADDING = 48; // 画像の四辺の余白（px）

// 画面を変えずにボタン類を外すため、画面の外に複製を作って撮る。
// 描画時に間引く方法（modern-screenshot の filter）は、高さが元のままで空きが残る
function mountShareCopy(node) {
  const copy = node.cloneNode(true);
  copy.querySelectorAll('[data-share-hide]').forEach((el) => el.remove());
  copy.querySelectorAll('[data-share-only]').forEach((el) => { el.hidden = false; });
  // 点が変わった直後に撮っても、ふくらむ途中の大きさで写らないようにする
  copy.querySelectorAll('.score-pop').forEach((el) => el.classList.remove('score-pop'));
  // 並び替えのアニメーション中でも、動き終わった位置で撮る
  copy.querySelectorAll('[data-player-id]').forEach((el) => {
    el.style.transform = '';
    el.style.transition = '';
  });
  // SNS で見やすい形にする。横は中身の幅だけにして左右の空きを除き、四辺に同じ余白を付ける
  // 横長すぎると縮んで読みにくいので、高さは横幅の 9/16 以上にして中身を上下の真ん中に置く
  const inner = node.firstElementChild;
  const contentWidth = inner ? inner.getBoundingClientRect().width : node.offsetWidth;
  const width = Math.round(contentWidth + SHARE_PADDING * 2);
  copy.style.minHeight = `${Math.round((width * 9) / 16)}px`;
  copy.style.padding = `${SHARE_PADDING}px`;
  copy.style.boxSizing = 'border-box';
  copy.style.display = 'flex';
  copy.style.flexDirection = 'column';
  copy.style.justifyContent = 'center';
  const copyInner = copy.firstElementChild;
  if (copyInner) {
    copyInner.style.margin = '0';
    copyInner.style.padding = '0';
    copyInner.style.width = `${contentWidth}px`;
    copyInner.style.maxWidth = 'none';
  }

  const holder = document.createElement('div');
  holder.inert = true;
  holder.style.cssText = `position:fixed;top:0;left:-99999px;width:${width}px`;
  holder.append(copy);
  document.body.append(holder);
  return { copy, unmount: () => holder.remove() };
}

async function renderPng(node) {
  const { copy, unmount } = mountShareCopy(node);
  try {
    const cssText = await buildFontCss(copy.innerText);
    return await domToBlob(copy, {
      type: 'image/png',
      scale: Math.max(2, window.devicePixelRatio || 1),
      font: cssText ? { cssText } : false,
    });
  } finally {
    unmount();
  }
}

// Safari はクリック直後でないとクリップボードへ書けないため、画像の完成を待たずに Promise のまま渡す
export async function copyScreenshot(node) {
  if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') {
    throw new Error('clipboard image is not supported');
  }
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': renderPng(node) })]);
}
