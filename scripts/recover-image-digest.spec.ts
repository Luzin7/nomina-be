import { execFileSync } from 'node:child_process';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const script = resolve(__dirname, 'recover-image-digest.sh');
const digest = `sha256:${'a'.repeat(64)}`;

describe('recovery image digest', () => {
  let directory: string;

  function run(versionDigest = digest): string {
    return execFileSync('bash', [script], {
      encoding: 'utf8',
      env: {
        ...process.env,
        PATH: `${directory}:${process.env.PATH}`,
        IMAGE_NAME: 'registry.example/test',
        GITHUB_SHA: 'source',
        VERSION: '1.2.3',
        SOURCE_DIGEST: digest,
        VERSION_DIGEST: versionDigest,
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    }).trim();
  }

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), 'nomina-image-test-'));
    const docker = join(directory, 'docker');
    writeFileSync(
      docker,
      '#!/usr/bin/env bash\nif [[ "$*" == *sha-source* ]]; then d="$SOURCE_DIGEST"; else d="$VERSION_DIGEST"; fi\nprintf "{\\"digest\\":\\"%s\\"}\\n" "$d"\n',
    );
    chmodSync(docker, 0o755);
  });

  afterEach(() => rmSync(directory, { recursive: true, force: true }));

  it('uses the existing image only when source and version tags agree', () => {
    expect(run()).toBe(digest);
  });

  it('refuses mismatched tags', () => {
    expect(() => run(`sha256:${'b'.repeat(64)}`)).toThrow();
  });

  it('refuses malformed digests', () => {
    expect(() => run('bad')).toThrow();
  });
});
