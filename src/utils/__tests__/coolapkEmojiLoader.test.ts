import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ getImageDataUrl: vi.fn() }));
vi.mock('../../api/coolapk', () => ({ CoolapkTauriAPI: { getImageDataUrl: mocks.getImageDataUrl } }));

import { hydrateCoolapkEmojiImage, installCoolapkEmojiLoader } from '../coolapkEmojiLoader';
import { clearResourceMemoryCache } from '../resourceCache';

const EMOJI_URL = 'https://static.coolapk.com/emoticons/v9/coolapk_emotion_64_shounuehuaji.png';
const EMOJI_DATA_URL = 'data:image/png;base64,AAAA';

describe('酷安表情图片代理加载', () => {
  beforeEach(() => {
    mocks.getImageDataUrl.mockReset();
    clearResourceMemoryCache();
  });

  afterEach(() => {
    clearResourceMemoryCache();
  });

  it('远程表情通过 Rust 图片代理转为 data URL，避免 WebView 直连被 EdgeOne 拦截', async () => {
    mocks.getImageDataUrl.mockResolvedValue(EMOJI_DATA_URL);
    const img = document.createElement('img');
    img.className = 'coolapk-emoji';
    img.src = EMOJI_URL;

    await hydrateCoolapkEmojiImage(img);

    expect(mocks.getImageDataUrl).toHaveBeenCalledWith(EMOJI_URL);
    expect(img.getAttribute('src')).toBe(EMOJI_DATA_URL);
    expect(img.dataset.coolapkEmojiLoading).toBeUndefined();
  });

  it('相同表情复用内存缓存，不重复请求原生代理', async () => {
    mocks.getImageDataUrl.mockResolvedValue(EMOJI_DATA_URL);
    const first = document.createElement('img');
    const second = document.createElement('img');
    for (const img of [first, second]) {
      img.className = 'coolapk-emoji';
      img.src = EMOJI_URL;
    }

    await hydrateCoolapkEmojiImage(first);
    await hydrateCoolapkEmojiImage(second);

    expect(mocks.getImageDataUrl).toHaveBeenCalledTimes(1);
    expect(second.getAttribute('src')).toBe(EMOJI_DATA_URL);
  });

  it('自动处理 v-html 后插入的远程表情节点', async () => {
    mocks.getImageDataUrl.mockResolvedValue(EMOJI_DATA_URL);
    const cleanup = installCoolapkEmojiLoader();
    try {
      const container = document.createElement('div');
      container.innerHTML = `<p>来了来了<img class="coolapk-emoji" src="${EMOJI_URL}" alt="[受虐滑稽]"></p>`;
      document.body.appendChild(container);

      await vi.waitFor(() => {
        expect(container.querySelector('img')?.getAttribute('src')).toBe(EMOJI_DATA_URL);
      });
      expect(mocks.getImageDataUrl).toHaveBeenCalledWith(EMOJI_URL);
    } finally {
      cleanup();
    }
  });
});
