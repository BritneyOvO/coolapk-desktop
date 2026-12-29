import { execFileSync } from 'node:child_process';

export const DEFAULT_UPDATE_REPO = 'daimiaopeng/coolapk-desktop';

/** 从 GitHub HTTPS / SSH 地址或 owner/repo 文本中提取规范的 owner/repo。 */
export function parseGitHubRepo(value?: string | null): string | null {
  if (!value) return null;
  const input = value.trim();
  if (!input) return null;

  let pathPart: string | null = null;
  const urlMatch = input.match(/^(?:https?:\/\/|git:\/\/|ssh:\/\/(?:git@)?|git@)github\.com[:/]([^?#\s]+)$/i);
  if (urlMatch) {
    pathPart = urlMatch[1];
  } else if (!input.includes(':') && !input.includes('://')) {
    pathPart = input;
  }
  if (!pathPart) return null;

  const segments = pathPart.replace(/\/+$/, '').split('/');
  if (segments.length !== 2) return null;
  const owner = segments[0];
  const repo = segments[1].replace(/\.git$/i, '');
  if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/.test(owner)) return null;
  if (!/^[A-Za-z0-9_.-]+$/.test(repo) || repo === '.' || repo === '..') return null;
  return `${owner}/${repo}`;
}

function runGit(args: string[], cwd: string): string | null {
  try {
    return execFileSync('git', args, {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 5000,
    }).trim() || null;
  } catch {
    return null;
  }
}

/** 获取当前分支跟踪的上游远程地址；无分支上游配置时回退 origin。 */
export function getUpstreamRemoteUrl(cwd = process.cwd()): string | null {
  const branch = runGit(['rev-parse', '--abbrev-ref', 'HEAD'], cwd)
    || runGit(['symbolic-ref', '--short', '-q', 'HEAD'], cwd);
  let remoteName: string | null = null;
  if (branch && branch !== 'HEAD') {
    remoteName = runGit(['config', '--get', `branch.${branch}.remote`], cwd);
  }
  if (!remoteName || remoteName === '.') remoteName = 'origin';
  return runGit(['remote', 'get-url', remoteName], cwd);
}

export type UpdateRepoInfo = {
  ownerRepo: string;
  webUrl: string;
  apiReleasesUrl: string;
  releasesPageUrl: string;
};

function toRepoInfo(ownerRepo: string): UpdateRepoInfo {
  return {
    ownerRepo,
    webUrl: `https://github.com/${ownerRepo}`,
    apiReleasesUrl: `https://api.github.com/repos/${ownerRepo}/releases`,
    releasesPageUrl: `https://github.com/${ownerRepo}/releases`,
  };
}

/**
 * 编译时解析用于检查更新的 GitHub 仓库：
 * 1. 显式环境变量 VITE_UPDATE_REPO_URL（可为完整 GitHub 地址或 owner/repo）
 * 2. 当前 git 分支的上游远程地址
 * 3. 默认官方仓库（源码压缩包等无 .git 场景兜底）
 */
export function resolveUpdateRepo(options: {
  cwd?: string;
  env?: Record<string, string | undefined>;
} = {}): UpdateRepoInfo {
  const env = options.env ?? process.env;
  const cwd = options.cwd ?? process.cwd();

  const envRepo = parseGitHubRepo(env.VITE_UPDATE_REPO_URL);
  if (envRepo) return toRepoInfo(envRepo);

  const remoteRepo = parseGitHubRepo(getUpstreamRemoteUrl(cwd));
  return toRepoInfo(remoteRepo || DEFAULT_UPDATE_REPO);
}
