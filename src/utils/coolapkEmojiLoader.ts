import { CoolapkTauriAPI } from '../api/coolapk';
import { getMemoryCachedResourceSync, loadImageResource } from './resourceCache';

const TRANSPARENT_IMAGE_DATA_URL = 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
const REMOTE_EMOJI_SRC_RE = /^https?:\/\/(?:[^/]+\.)?coolapk\.com\/emoticons\//i;
let installed = false;
let observer: MutationObserver | null = null;

/**
 * static.coolapk.com 的 EdgeOne 节点会拒绝 WebView 图片请求携带的
 * `Accept: image/...` 与本地 Referer，返回 567 HTML 导致表情显示为破图。
 * 统一把远程酷安表情改走 Rust 图片代理并转成 data URL，保留原始内存缓存去重。
 */
export async function hydrateCoolapkEmojiImage(img: HTMLImageElement): Promise<void> {
  if (!img.classList.contains('coolapk-emoji')) return;
  const source = img.getAttribute('src') || '';
  if (!REMOTE_EMOJI_SRC_RE.test(source)) return;
  if (img.dataset.coolapkEmojiLoading === source || img.dataset.coolapkEmojiFailed === source) return;

  const cached = getMemoryCachedResourceSync(source);
  if (cached) {
    img.src = cached;
    delete img.dataset.coolapkEmojiFailed;
    return;
  }

  img.dataset.coolapkEmojiLoading = source;
  img.src = TRANSPARENT_IMAGE_DATA_URL;
  try {
    const dataUrl = await loadImageResource(source, (url) => CoolapkTauriAPI.getImageDataUrl(url));
    if (img.dataset.coolapkEmojiLoading !== source) return;
    if (!dataUrl) throw new Error('empty emoji data');
    img.src = dataUrl;
    delete img.dataset.coolapkEmojiLoading;
    delete img.dataset.coolapkEmojiFailed;
  } catch {
    if (img.dataset.coolapkEmojiLoading !== source) return;
    delete img.dataset.coolapkEmojiLoading;
    img.dataset.coolapkEmojiFailed = source;
    img.src = source;
  }
}

function hydrateWithin(root: ParentNode): void {
  root.querySelectorAll<HTMLImageElement>('img.coolapk-emoji').forEach((img) => {
    void hydrateCoolapkEmojiImage(img);
  });
}

function handleNode(node: Node): void {
  if (node.nodeType === Node.ELEMENT_NODE) {
    const element = node as Element;
    if (element instanceof HTMLImageElement && element.classList.contains('coolapk-emoji')) {
      void hydrateCoolapkEmojiImage(element);
      return;
    }
    hydrateWithin(element);
  } else if (node.nodeType === Node.DOCUMENT_FRAGMENT_NODE || node.nodeType === Node.DOCUMENT_NODE) {
    hydrateWithin(node as ParentNode);
  }
}

/** 全局监听富文本与输入框中的酷安表情图片，包括 v-html 动态插入的节点。 */
export function installCoolapkEmojiLoader(): () => void {
  if (installed || typeof document === 'undefined' || typeof MutationObserver === 'undefined') {
    return () => {};
  }
  installed = true;
  const root = document.documentElement;
  hydrateWithin(root);
  observer = new MutationObserver((mutations) => {
    for (const mutation of mutations) {
      if (mutation.type === 'attributes') {
        if (mutation.target instanceof HTMLImageElement) {
          void hydrateCoolapkEmojiImage(mutation.target);
        }
        continue;
      }
      mutation.addedNodes.forEach(handleNode);
    }
  });
  observer.observe(root, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['src'],
  });
  return () => {
    observer?.disconnect();
    observer = null;
    installed = false;
  };
}
