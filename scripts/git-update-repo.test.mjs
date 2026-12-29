import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import {
  DEFAULT_UPDATE_REPO,
  getUpstreamRemoteUrl,
  parseGitHubRepo,
  resolveUpdateRepo,
} from './git-update-repo.ts';

test('parseGitHubRepo 支持 HTTPS、SSH、git@ 和 owner/repo 格式', () => {
  assert.equal(parseGitHubRepo('https://github.com/BritneyOvO/coolapk-desktop'), 'BritneyOvO/coolapk-desktop');
  assert.equal(parseGitHubRepo('https://github.com/BritneyOvO/coolapk-desktop.git'), 'BritneyOvO/coolapk-desktop');
  assert.equal(parseGitHubRepo('https://github.com/BritneyOvO/coolapk-desktop/'), 'BritneyOvO/coolapk-desktop');
  assert.equal(parseGitHubRepo('git@github.com:BritneyOvO/coolapk-desktop.git'), 'BritneyOvO/coolapk-desktop');
  assert.equal(parseGitHubRepo('ssh://git@github.com/BritneyOvO/coolapk-desktop.git'), 'BritneyOvO/coolapk-desktop');
  assert.equal(parseGitHubRepo('BritneyOvO/coolapk-desktop'), 'BritneyOvO/coolapk-desktop');
});

test('parseGitHubRepo 拒绝非 GitHub 地址与非法仓库名', () => {
  assert.equal(parseGitHubRepo('https://cnb.cool/foo/bar'), null);
  assert.equal(parseGitHubRepo('https://github.com/only-owner'), null);
  assert.equal(parseGitHubRepo('https://github.com/a/b/c'), null);
  assert.equal(parseGitHubRepo('https://github.com/a/..'), null);
  assert.equal(parseGitHubRepo('not a repo'), null);
  assert.equal(parseGitHubRepo(''), null);
  assert.equal(parseGitHubRepo(null), null);
});

test('resolveUpdateRepo 读取当前分支上游远程而非 origin 默认值', () => {
  const dir = mkdtempSync(join(tmpdir(), 'update-repo-test-'));
  try {
    const git = (args) => execFileSync('git', args, { cwd: dir, stdio: 'ignore' });
    git(['init', '-b', 'main']);
    git(['-c', 'user.name=test', '-c', 'user.email=test@example.com', 'commit', '--allow-empty', '-m', 'init']);
    git(['remote', 'add', 'origin', 'https://github.com/fork-owner/coolapk-desktop.git']);
    git(['remote', 'add', 'upstream', 'git@github.com:upstream-owner/coolapk-desktop.git']);
    git(['config', 'branch.main.remote', 'upstream']);
    git(['config', 'branch.main.merge', 'refs/heads/main']);

    assert.equal(getUpstreamRemoteUrl(dir), 'git@github.com:upstream-owner/coolapk-desktop.git');
    const info = resolveUpdateRepo({ cwd: dir, env: {} });
    assert.equal(info.ownerRepo, 'upstream-owner/coolapk-desktop');
    assert.equal(info.webUrl, 'https://github.com/upstream-owner/coolapk-desktop');
    assert.equal(info.apiReleasesUrl, 'https://api.github.com/repos/upstream-owner/coolapk-desktop/releases');
    assert.equal(info.releasesPageUrl, 'https://github.com/upstream-owner/coolapk-desktop/releases');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('resolveUpdateRepo 支持环境变量覆盖并在非 git 目录回退默认仓库', () => {
  const dir = mkdtempSync(join(tmpdir(), 'update-repo-nogit-'));
  try {
    const fallback = resolveUpdateRepo({ cwd: dir, env: {} });
    assert.equal(fallback.ownerRepo, DEFAULT_UPDATE_REPO);

    const fromEnv = resolveUpdateRepo({ cwd: dir, env: { VITE_UPDATE_REPO_URL: 'https://github.com/EnvUser/Repo.git' } });
    assert.equal(fromEnv.ownerRepo, 'EnvUser/Repo');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
