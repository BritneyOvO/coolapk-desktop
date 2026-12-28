import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  CAPTCHA_VERIFY_TIMEOUT_MS,
  DEFAULT_COOLAPK_CAPTCHA_ID,
  extractCaptchaParamsFromError,
  loadNECaptchaScript,
  verifyWithCaptcha,
} from '../neteaseCaptcha';

async function flushMicrotasks(times = 5) {
  for (let index = 0; index < times; index += 1) await Promise.resolve();
}

describe('neteaseCaptcha', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    document.head.innerHTML = '';
    document.querySelectorAll('.yidun_popup').forEach((node) => node.remove());
    delete (window as any).initNECaptcha;
  });

  afterEach(() => {
    vi.useRealTimers();
    document.querySelectorAll('.yidun_popup').forEach((node) => node.remove());
    delete window.initNECaptcha;
  });

  it('exports default coolapk captcha id', () => {
    expect(DEFAULT_COOLAPK_CAPTCHA_ID).toBe('5fc4c10eccd64d178982bc560da43a91');
  });

  it('解析仅返回 403 的验证码响应，且不误判普通 403', () => {
    expect(extractCaptchaParamsFromError(JSON.stringify({ code: 403, messageStatus: 'err_request_captcha_v2' }))).toEqual({ captchaId: DEFAULT_COOLAPK_CAPTCHA_ID, captchaField: '' });
    expect(extractCaptchaParamsFromError(JSON.stringify({ code: 403, message: '无权访问' }))).toBeNull();
  });

  it('保留服务端下发的空 captchaField，避免误走 POST 表单注入', () => {
    const response = {
      code: 403,
      messageStatus: 'err_request_captcha_v2',
      messageExtra: JSON.stringify({
        captchaId: 'captcha-id',
        captchaField: '',
      }),
    };
    expect(extractCaptchaParamsFromError(JSON.stringify(response))).toEqual({
      captchaId: 'captcha-id',
      captchaField: '',
    });
  });

  it('loads the script tag into DOM', async () => {
    const promise = loadNECaptchaScript();
    const script = document.querySelector('script[src*="load.min.js"]');
    expect(script).toBeTruthy();

    (window as any).initNECaptcha = vi.fn();
    script?.dispatchEvent(new Event('load'));
    await promise;
  });

  it('脚本失败后移除标签，并让并发调用共享失败后重新加载', async () => {
    const first = loadNECaptchaScript();
    expect(loadNECaptchaScript()).toBe(first);
    const failure = expect(first).rejects.toThrow('脚本加载失败');
    const failedScript = document.querySelector('script')!;
    failedScript.dispatchEvent(new Event('error'));
    await failure;
    expect(failedScript.isConnected).toBe(false);

    const retry = loadNECaptchaScript();
    const newScript = document.querySelector('script')!;
    expect(newScript).not.toBe(failedScript);
    window.initNECaptcha = vi.fn();
    newScript.dispatchEvent(new Event('load'));
    await retry;
  });

  it.each([false, true])('脚本无事件时超时清理，已有标签=%s', async (existing) => {
    vi.useFakeTimers();
    if (existing) {
      // 模拟旧代码遗留的失败标签，历史 error 事件不会再次触发。
      const script = document.createElement('script');
      script.src = 'https://cstaticdun.126.net/load.min.js';
      document.head.appendChild(script);
      script.dispatchEvent(new Event('error'));
    }
    const failure = expect(loadNECaptchaScript()).rejects.toThrow('脚本加载超时');
    await vi.advanceTimersByTimeAsync(15_000);
    await failure;
    expect(document.querySelector('script')).toBeNull();
    expect(vi.getTimerCount()).toBe(0);

    const retry = loadNECaptchaScript();
    window.initNECaptcha = vi.fn();
    document.querySelector('script')!.dispatchEvent(new Event('load'));
    await retry;
    expect(vi.getTimerCount()).toBe(0);
  });

  it('脚本加载后没有初始化函数也会清理标签并允许重试', async () => {
    const failure = expect(loadNECaptchaScript()).rejects.toThrow('初始化函数不可用');
    document.querySelector('script')!.dispatchEvent(new Event('load'));
    await failure;
    expect(document.querySelector('script')).toBeNull();
  });

  it('resolves formatted token on successful validation', async () => {
    const verify = vi.fn();
    (window as any).initNECaptcha = vi.fn((config, onLoad) => {
      const mockInstance = {
        verify,
        refresh: vi.fn(),
        destroy: vi.fn(),
      };
      if (onLoad) onLoad(mockInstance);
      if (config.onReady) config.onReady(mockInstance);
      // Simulate verify success
      if (config.onVerify) {
        config.onVerify(null, { validate: 'mock_validate_hash_12345' });
      }
    });

    const token = await verifyWithCaptcha('5fc4c10eccd64d178982bc560da43a91');
    expect(token).toBe('NEC:5fc4c10e:mock_validate_hash_12345');
    expect(verify).toHaveBeenCalledOnce();
    expect(window.initNECaptcha).toHaveBeenCalledWith(
      expect.objectContaining({
        mode: 'popup',
        apiVersion: 2,
        element: document.body,
        popupStyles: expect.objectContaining({ position: 'fixed' }),
      }),
      expect.any(Function),
      expect.any(Function),
    );
    // 弹窗必须挂载在 document.body，不能放在隐藏小容器里
    expect(document.querySelector('[id^="ne-captcha-"]')).toBeNull();
  });

  it('rejects on user cancellation', async () => {
    (window as any).initNECaptcha = vi.fn((config, onLoad) => {
      const mockInstance = {
        verify: vi.fn(),
        refresh: vi.fn(),
        destroy: vi.fn(),
      };
      if (onLoad) onLoad(mockInstance);
      if (config.onClose) {
        config.onClose();
      }
    });

    await expect(verifyWithCaptcha()).rejects.toThrow('用户取消了人机验证');
  });

  it('弹窗挂载到 document.body，单次滑错不关闭弹窗且验证成功后清理 DOM', async () => {
    let savedConfig: any;
    const destroy = vi.fn();
    const verify = vi.fn();
    (window as any).initNECaptcha = vi.fn((config, onLoad) => {
      savedConfig = config;
      // 模拟易盾 SDK 把 popup 根节点挂进 config.element（appendTo）
      const popup = document.createElement('div');
      popup.className = 'yidun_popup';
      config.element.appendChild(popup);
      onLoad?.({ verify, refresh: vi.fn(), destroy });
    });

    const promise = verifyWithCaptcha('5fc4c10eccd64d178982bc560da43a91');
    await flushMicrotasks();
    expect(verify).toHaveBeenCalledOnce();
    expect(document.querySelectorAll('.yidun_popup')).toHaveLength(1);

    // 滑错一次：Promise 仍然 pending，弹窗未被销毁
    savedConfig.onVerify?.(new Error('滑块位置错误'));
    await flushMicrotasks();
    expect(destroy).not.toHaveBeenCalled();
    expect(document.querySelector('.yidun_popup')).not.toBeNull();

    // 再次滑对后 resolve，并销毁实例、移除残留 DOM
    savedConfig.onVerify?.(null, { validate: 'ok-token' });
    await expect(promise).resolves.toBe('NEC:5fc4c10e:ok-token');
    expect(destroy).toHaveBeenCalledOnce();
    expect(document.querySelector('.yidun_popup')).toBeNull();
  });

  it('点击关闭按钮时即使 SDK 不回调 onClose 也立即拒绝并移除遮罩 DOM', async () => {
    const destroy = vi.fn();
    (window as any).initNECaptcha = vi.fn((_config, onLoad) => {
      const popup = document.createElement('div');
      popup.className = 'yidun_popup';
      popup.innerHTML = '<div class="yidun_popup__mask"></div><div class="yidun_modal"><button class="yidun_modal__close" type="button"></button></div>';
      document.body.appendChild(popup);
      onLoad?.({ verify: vi.fn(), refresh: vi.fn(), destroy });
    });

    const promise = verifyWithCaptcha('5fc4c10eccd64d178982bc560da43a91');
    const assertion = expect(promise).rejects.toThrow('用户取消了人机验证');
    await flushMicrotasks();
    document.querySelector<HTMLButtonElement>('.yidun_modal__close')!.click();
    await assertion;
    expect(destroy).toHaveBeenCalledOnce();
    expect(document.querySelector('.yidun_popup')).toBeNull();
  });

  it('按 Escape 键或点击遮罩立即取消并清理', async () => {
    (window as any).initNECaptcha = vi.fn((_config, onLoad) => {
      const popup = document.createElement('div');
      popup.className = 'yidun_popup';
      popup.innerHTML = '<div class="yidun_popup__mask"></div>';
      document.body.appendChild(popup);
      onLoad?.({ verify: vi.fn(), refresh: vi.fn(), destroy: vi.fn() });
    });

    const first = verifyWithCaptcha('5fc4c10eccd64d178982bc560da43a91');
    const firstAssert = expect(first).rejects.toThrow('用户取消了人机验证');
    await flushMicrotasks();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    await firstAssert;

    const second = verifyWithCaptcha('5fc4c10eccd64d178982bc560da43a91');
    const secondAssert = expect(second).rejects.toThrow('用户取消了人机验证');
    await flushMicrotasks();
    document.querySelector<HTMLElement>('.yidun_popup__mask')!.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await secondAssert;
    expect(document.querySelector('.yidun_popup')).toBeNull();
  });

  it('弹窗阶段超过整体超时后自动拒绝并清理，不会永久挂起', async () => {
    vi.useFakeTimers();
    const destroy = vi.fn();
    (window as any).initNECaptcha = vi.fn((_config, onLoad) => {
      const popup = document.createElement('div');
      popup.className = 'yidun_popup';
      document.body.appendChild(popup);
      onLoad?.({ verify: vi.fn(), refresh: vi.fn(), destroy });
    });

    const promise = verifyWithCaptcha('5fc4c10eccd64d178982bc560da43a91');
    const assertion = expect(promise).rejects.toThrow('人机验证超时');
    await vi.advanceTimersByTimeAsync(0);
    expect(document.querySelector('.yidun_popup')).not.toBeNull();
    await vi.advanceTimersByTimeAsync(CAPTCHA_VERIFY_TIMEOUT_MS);
    await assertion;
    expect(destroy).toHaveBeenCalledOnce();
    expect(document.querySelector('.yidun_popup')).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
    vi.useRealTimers();
  });

  it('并发相同 captchaId 的验证共享同一次弹窗', async () => {
    let savedConfig: any;
    (window as any).initNECaptcha = vi.fn((config, onLoad) => {
      savedConfig = config;
      onLoad?.({ verify: vi.fn(), refresh: vi.fn(), destroy: vi.fn() });
    });

    const first = verifyWithCaptcha('captcha-shared-1');
    const second = verifyWithCaptcha('captcha-shared-1');
    await flushMicrotasks();
    expect(window.initNECaptcha).toHaveBeenCalledTimes(1);

    savedConfig.onVerify(null, { validate: 'shared-validate' });
    await expect(Promise.all([first, second])).resolves.toEqual(['NEC:captcha-:shared-validate', 'NEC:captcha-:shared-validate']);
  });

  it('从拼接错误文本与 messageStatus 中解析验证码配置', () => {
    const payload = JSON.stringify({
      code: 403,
      messageStatus: 'err_request_captcha_v2',
      messageExtra: JSON.stringify({ captchaId: 'real-captcha-id', captchaField: '_token_field' }),
    });
    expect(extractCaptchaParamsFromError(new Error(`动态详情加载失败：${payload}；游客接口：timeout`))).toEqual({
      captchaId: 'real-captcha-id',
      captchaField: '_token_field',
    });
    expect(extractCaptchaParamsFromError({ messageStatus: 'err_request_captcha' })).toEqual({
      captchaId: DEFAULT_COOLAPK_CAPTCHA_ID,
      captchaField: '',
    });
  });
});
