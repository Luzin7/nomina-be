import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const script = resolve(__dirname, 'resolve-release-version.sh');

describe('release recovery version', () => {
  let directory: string;
  let sha: string;

  function git(...args: string[]): string {
    return execFileSync('git', args, {
      cwd: directory,
      encoding: 'utf8',
    }).trim();
  }

  function version(attempt: number, released = ''): string {
    return execFileSync('bash', [script], {
      cwd: directory,
      encoding: 'utf8',
      env: {
        ...process.env,
        GITHUB_SHA: sha,
        GITHUB_RUN_ATTEMPT: String(attempt),
        RELEASE_VERSION: released,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  }

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'nomina-release-test-'));
    git('init', '--quiet');
    git('config', 'user.name', 'Release Test');
    git('config', 'user.email', 'test@example.invalid');
    git('commit', '--quiet', '--allow-empty', '-m', 'fix: test');
    sha = git('rev-parse', 'HEAD');
    git('update-ref', 'refs/remotes/origin/main', sha);
  });

  afterEach(() => rmSync(directory, { recursive: true, force: true }));

  it('uses a newly created semantic release', () => {
    expect(version(1, '1.2.3')).toBe('1.2.3');
  });

  it('does nothing when no release was made', () => {
    expect(version(1)).toBe('');
  });

  it('recovers the same tagged version on an explicit rerun', () => {
    git('tag', 'v1.2.3', sha);
    expect(version(2)).toBe('1.2.3');
  });

  it('recovers a tag on the release commit directly after the source', () => {
    git('commit', '--quiet', '--allow-empty', '-m', 'chore: release');
    const release = git('rev-parse', 'HEAD');
    git('tag', 'v1.2.3', release);
    git('update-ref', 'refs/remotes/origin/main', release);
    expect(version(2)).toBe('1.2.3');
  });

  it('does not redeploy an old release after main advances', () => {
    git('tag', 'v1.2.3', sha);
    git('commit', '--quiet', '--allow-empty', '-m', 'fix: newer');
    git('update-ref', 'refs/remotes/origin/main', git('rev-parse', 'HEAD'));
    expect(() => version(2)).toThrow();
  });

  it('does not treat an ordinary new run as a recovery', () => {
    git('tag', 'v1.2.3', sha);
    expect(() => version(1)).toThrow();
  });
});
