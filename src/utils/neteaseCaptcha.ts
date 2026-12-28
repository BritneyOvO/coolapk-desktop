/**
 * 网易易盾滑块人机验证集成模块
 * 对应酷安官方 APK 中的 NetEaseProtectSDKManager / wn.java 逻辑
 */

declare global {
  interface Window {
    initNECaptcha?: (
      config: NECaptchaConfig,
      onload?: (instance: NECaptchaInstance) => void,
      onerror?: (err: any) => void
    ) => void;
  }
}

export interface NECaptchaConfig {
  captchaId: string;
  element?: string | HTMLElement;
  appendTo?: string | HTMLElement;
  mode?: 'float' | 'embed' | 'popup';
  apiVersion?: 2;
  width?: string | number;
  lang?: string;
  popupStyles?: Record<string, unknown>;
  closeEnable?: boolean;
  onReady?: (instance: NECaptchaInstance) => void;
  onVerify?: (err: any, data?: { validate?: string; [key: string]: any }) => void;
  onClose?: () => void;
  [key: string]: any;
}

export interface NECaptchaInstance {
  verify: () => void;
  refresh: () => void;
  destroy: () => void;
}

/**
 * 酷安网易易盾默认 Captcha ID：仅在服务端响应未下发 messageExtra.captchaId 时兜底使用，
 * 正常流程始终以服务端下发的 captchaId 为准。
 */
export const DEFAULT_COOLAPK_CAPTCHA_ID = '5fc4c10eccd64d178982bc560da43a91';

/**
 * 从酷安服务端响应中解析动态下发的 Captcha 配置（对应 APK C2143.java / wn.java）
 */
export function extractCaptchaParamsFromResponse(data: any): { captchaId?: string; captchaField?: string } | null {
  if (!data) return null;
  const normalizeCaptchaField = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
  let extraStr = data.messageExtra || data.extra;
  if (!extraStr && typeof data === 'object') {
    if (data.captchaId) {
      return {
        captchaId: data.captchaId,
        captchaField: normalizeCaptchaField(data.captchaField),
      };
    }
  }
  if (typeof extraStr === 'string' && extraStr.trim().startsWith('{')) {
    try {
      const obj = JSON.parse(extraStr);
      if (obj.captchaId) {
        return {
          captchaId: obj.captchaId,
          captchaField: normalizeCaptchaField(obj.captchaField),
        };
      }
    } catch (e) {
      // ignore
    }
  }
  return null;
}

function parseCaptchaErrorObject(response: any): { captchaId: string; captchaField: string } | null {
  if (!response || typeof response !== 'object' || Array.isArray(response)) return null;
  const params = extractCaptchaParamsFromResponse(response);
  if (params?.captchaId) return { captchaId: params.captchaId, captchaField: params.captchaField || '' };
  const msgStatus = typeof response.messageStatus === 'string' ? response.messageStatus : '';
  const reason = [msgStatus, response.message, response.error].filter((value) => typeof value === 'string').join(' ');
  if (msgStatus.startsWith('err_request_captcha')) {
    return { captchaId: DEFAULT_COOLAPK_CAPTCHA_ID, captchaField: '' };
  }
  if (Number(response.code) === 403 && /(captcha|验证码)/i.test(reason)) {
    return { captchaId: DEFAULT_COOLAPK_CAPTCHA_ID, captchaField: '' };
  }
  return null;
}

/** 从可能混入其他错误文本的内容里提取花括号配对的 JSON 片段。 */
function extractEmbeddedJsonObjects(text: string): unknown[] {
  const results: unknown[] = [];
  let attempts = 0;
  for (let start = 0; start < text.length && attempts < 20; start += 1) {
    if (text[start] !== '{') continue;
    attempts += 1;
    let depth = 0;
    let inString = false;
    let escaped = false;
    for (let index = start; index < text.length; index += 1) {
      const char = text[index];
      if (inString) {
        if (escaped) escaped = false;
        else if (char === '\\') escaped = true;
        else if (char === '"') inString = false;
        continue;
      }
      if (char === '"') { inString = true; continue; }
      if (char === '{') depth += 1;
      else if (char === '}') {
        depth -= 1;
        if (depth === 0) {
          try { results.push(JSON.parse(text.slice(start, index + 1))); } catch { /* ignore */ }
          break;
        }
      }
    }
  }
  return results;
}

/** 从原生接口抛出的验证码响应中提取配置，兼容纯 JSON、Error 实例及拼接错误文本。 */
export function extractCaptchaParamsFromError(error: unknown): { captchaId: string; captchaField: string } | null {
  const raw: unknown = error instanceof Error ? error.message : error;
  if (typeof raw !== 'string') return parseCaptchaErrorObject(raw);
  const text = raw.trim();
  if (!text) return null;
  try {
    const direct = parseCaptchaErrorObject(JSON.parse(text));
    if (direct) return direct;
  } catch {
    // 继续尝试从文本中解析内嵌的 JSON 响应
  }
  for (const candidate of extractEmbeddedJsonObjects(text)) {
    const params = parseCaptchaErrorObject(candidate);
    if (params) return params;
  }
  return null;
}

let scriptLoadingPromise: Promise<void> | null = null;
const SCRIPT_LOAD_TIMEOUT_MS = 15_000;

/**
 * 动态加载网易易盾 Web JS SDK
 */
export function loadNECaptchaScript(): Promise<void> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('易盾验证码只能在浏览器环境运行'));
  }
  if (window.initNECaptcha) {
    return Promise.resolve();
  }
  if (scriptLoadingPromise) {
    return scriptLoadingPromise;
  }

  scriptLoadingPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>('script[src*="cstaticdun.126.net/load.min.js"]');
    const script = existing || document.createElement('script');
    let settled = false;
    // 旧标签可能已经触发过事件，统一设置超时，避免永远占用全文请求槽。
    const timeout = window.setTimeout(() => fail(new Error('网易易盾验证码脚本加载超时')), SCRIPT_LOAD_TIMEOUT_MS);
    const cleanup = () => {
      window.clearTimeout(timeout);
      script.removeEventListener('load', onLoad);
      script.removeEventListener('error', onError);
    };
    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      // 失败标签必须移除，下次调用才会发起新的脚本请求。
      script.remove();
      reject(error);
    };
    const onLoad = () => {
      if (settled) return;
      if (!window.initNECaptcha) {
        fail(new Error('网易易盾初始化函数不可用'));
        return;
      }
      settled = true;
      cleanup();
      resolve();
    };
    const onError = () => fail(new Error('网易易盾验证码脚本加载失败'));
    script.addEventListener('load', onLoad);
    script.addEventListener('error', onError);
    if (!existing) {
      script.src = 'https://cstaticdun.126.net/load.min.js';
      script.async = true;
      script.charset = 'utf-8';
      document.head.appendChild(script);
    }
  }).then(() => {
    scriptLoadingPromise = null;
  }, (error) => {
    scriptLoadingPromise = null;
    throw error;
  });

  return scriptLoadingPromise;
}

/** 用户完成滑块验证的整体超时（脚本加载另有 15s 超时），避免弹窗异常时请求永久挂起。 */
export const CAPTCHA_VERIFY_TIMEOUT_MS = 90_000;
const CAPTCHA_POPUP_Z_INDEX = '100000';

// 相同 captchaId 的并发请求共享同一次验证；不同 captchaId 串行弹窗，避免多个验证码叠屏。
let captchaQueue: Promise<unknown> = Promise.resolve();
const activeCaptchaTasks = new Map<string, Promise<string>>();

/**
 * 唤起网易易盾滑块弹窗并完成验证
 * @param captchaId 易盾业务 ID，优先使用服务端下发的 captchaId
 * @returns 返回拼装后的官方标准 Token，格式为 `NEC:{captchaId前8位}:{validate}`
 */
export function verifyWithCaptcha(captchaId = DEFAULT_COOLAPK_CAPTCHA_ID): Promise<string> {
  const key = captchaId?.trim() || DEFAULT_COOLAPK_CAPTCHA_ID;
  const inFlight = activeCaptchaTasks.get(key);
  if (inFlight) return inFlight;

  const run = () => runCaptchaVerification(key);
  const task = captchaQueue.then(run, run);
  captchaQueue = task.then(() => undefined, () => undefined);
  activeCaptchaTasks.set(key, task);
  const release = () => {
    if (activeCaptchaTasks.get(key) === task) activeCaptchaTasks.delete(key);
  };
  void task.then(release, release);
  return task;
}

async function runCaptchaVerification(captchaId: string): Promise<string> {
  await loadNECaptchaScript();

  if (!window.initNECaptcha) {
    throw new Error('网易易盾初始化函数不可用');
  }

  return new Promise<string>((resolve, reject) => {
    // apiVersion=2 会把 element 作为弹窗挂载容器（appendTo）：
    // 直接挂到 document.body，不能放进无尺寸/固定在文档流末尾的隐藏 div，
    // 否则 SDK 会按 absolute 定位把弹窗渲染到视口之外，用户看不到也关不掉。
    const preExistingPopups = new Set<HTMLElement>(
      Array.from(document.querySelectorAll<HTMLElement>('.yidun_popup')),
    );
    let captchaInstance: NECaptchaInstance | null = null;
    let settled = false;
    let timer: number | undefined;

    const removeNewPopups = () => {
      for (const popup of Array.from(document.querySelectorAll<HTMLElement>('.yidun_popup'))) {
        if (!preExistingPopups.has(popup)) popup.remove();
      }
    };

    const elevateNewPopups = () => {
      for (const popup of Array.from(document.querySelectorAll<HTMLElement>('.yidun_popup'))) {
        if (!preExistingPopups.has(popup)) popup.style.zIndex = CAPTCHA_POPUP_Z_INDEX;
      }
    };

    const cleanup = () => {
      if (timer !== undefined) {
        window.clearTimeout(timer);
        timer = undefined;
      }
      document.removeEventListener('click', onDocumentClick, true);
      document.removeEventListener('keydown', onDocumentKeydown, true);
      try {
        captchaInstance?.destroy();
      } catch {
        // ignore
      }
      // SDK 的 destroy 不会移除已挂载的 .yidun_popup 根节点，必须手动清理本次新增的节点。
      removeNewPopups();
    };

    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error);
    };

    const succeed = (token: string) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(token);
    };

    // 不依赖 SDK 内部 CSS transitionend 回调（afterLeave 才会触发 onClose），
    // 点击关闭按钮、遮罩或按 Escape 时由我们在捕获阶段直接销毁并 reject，
    // 防止动画回调丢失时留下全屏透明遮罩或永久等待。
    const onDocumentClick = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (!target || typeof target.closest !== 'function') return;
      const popup = target.closest('.yidun_popup') as HTMLElement | null;
      if (!popup || preExistingPopups.has(popup)) return;
      if (!target.closest('.yidun_modal__close') && !target.closest('.yidun_popup__mask')) return;
      event.preventDefault();
      event.stopPropagation();
      fail(new Error('用户取消了人机验证'));
    };

    const onDocumentKeydown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        fail(new Error('用户取消了人机验证'));
      }
    };

    timer = window.setTimeout(() => {
      fail(new Error('人机验证超时，请重试'));
    }, CAPTCHA_VERIFY_TIMEOUT_MS);

    document.addEventListener('click', onDocumentClick, true);
    document.addEventListener('keydown', onDocumentKeydown, true);

    const handleInstance = (instance: NECaptchaInstance, callVerify: boolean) => {
      captchaInstance = instance;
      if (settled) {
        try { instance.destroy(); } catch { /* ignore */ }
        removeNewPopups();
        return;
      }
      if (!callVerify) return;
      if (typeof instance.verify !== 'function') {
        fail(new Error('易盾验证码实例不支持弹出验证'));
        return;
      }
      try {
        instance.verify();
        elevateNewPopups();
      } catch (error) {
        fail(error instanceof Error ? error : new Error('唤起易盾验证码失败'));
      }
    };

    try {
      window.initNECaptcha!(
        {
          captchaId,
          element: document.body,
          mode: 'popup',
          apiVersion: 2,
          width: '320px',
          lang: 'zh-CN',
          // appendTo 模式下 SDK 默认给 top:auto 并附加 position:absolute，
          // 显式固定为视口定位与非 auto 的 top，保证弹窗在可视区域内居中偏上显示。
          popupStyles: { position: 'fixed', top: '20%' },
          onReady: (instance) => {
            handleInstance(instance, false);
          },
          onVerify: (err, data) => {
            // 与官方 APK 一致：单次滑错不关闭弹窗，由易盾内部自动刷新供用户重试；
            // 用户长时间未完成时由整体超时兜底关闭。
            if (err) return;
            if (data && data.validate) {
              succeed(`NEC:${captchaId.slice(0, 8)}:${data.validate}`);
            } else {
              fail(new Error('验证码凭证无效'));
            }
          },
          onClose: () => {
            fail(new Error('用户取消了人机验证'));
          },
        },
        (instance) => {
          handleInstance(instance, true);
        },
        (err) => {
          fail(new Error(typeof err === 'string' ? err : err?.message || '初始化易盾滑块失败'));
        },
      );
    } catch (error) {
      fail(error instanceof Error ? error : new Error('初始化易盾滑块失败'));
    }
  });
}
