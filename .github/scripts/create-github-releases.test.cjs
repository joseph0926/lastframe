const assert = require('node:assert/strict');
const test = require('node:test');

const {
  createGithubRelease,
  extractReleaseNotes,
  planRelease,
  releasableVersions,
  releasePublishedVersions,
} = require('./create-github-releases.cjs');

const RELEASE_SHA = '0123456789abcdef0123456789abcdef01234567';
const OTHER_SHA = 'abcdef0123456789abcdef0123456789abcdef01';
const CHANGELOG = '# lastframe\n\n## 1.2.3\n\n- Safe release\n\n## 1.2.2\n\n- Previous\n';

const RELEASE = {
  name: 'lastframe',
  version: '1.2.3',
  tag: 'lastframe@1.2.3',
  prerelease: false,
  notes: '- Safe release\n',
};

function createGit({
  ancestors = [RELEASE_SHA],
  workflowsChanged = [],
  files = {
    [`${RELEASE_SHA}:package.json`]: JSON.stringify({ name: 'lastframe', version: '1.2.3' }),
    [`${RELEASE_SHA}:CHANGELOG.md`]: CHANGELOG,
  },
} = {}) {
  return {
    isAncestorOfHead: (sha) => ancestors.includes(sha),
    readFile(sha, filePath) {
      const content = files[`${sha}:${filePath}`];
      if (content === undefined) {
        throw new Error(`missing ${sha}:${filePath}`);
      }
      return content;
    },
    workflowsMatchHead: (sha) => !workflowsChanged.includes(sha),
  };
}

function createApi({
  versions = ['1.2.3'],
  gitHeads = { '1.2.3': RELEASE_SHA },
  tags = {},
  releases = {},
} = {}) {
  const created = [];

  return {
    created,
    getPublishedVersions: () => versions,
    getGitHead: (name, version) => gitHeads[version] ?? null,
    getRelease: (tag) => releases[tag] ?? null,
    getTagTarget: (tag) => tags[tag] ?? null,
    createRelease(release, releaseSha) {
      created.push({ tag: release.tag, releaseSha });
      tags[release.tag] = releaseSha;
      releases[release.tag] = {
        tag_name: release.tag,
        draft: false,
        prerelease: release.prerelease,
      };
    },
  };
}

test('extracts only the requested changelog section', () => {
  const notes = extractReleaseNotes(
    '# Package\n\n## 1.2.3\n\n- Current\n\n## Unreleased\n\n- Future\n',
    '1.2.3',
  );

  assert.equal(notes, '- Current\n');
});

test('skips the trusted publisher placeholder and malformed versions', () => {
  assert.deepEqual(releasableVersions(['0.0.0-stage', '0.1.0', 'latest', '0.2.0-beta.1']), [
    '0.1.0',
    '0.2.0-beta.1',
  ]);
});

test('plans a release at the commit npm recorded', () => {
  assert.deepEqual(
    planRelease({ name: 'lastframe', version: '1.2.3', gitHead: RELEASE_SHA, git: createGit() }),
    { release: RELEASE, releaseSha: RELEASE_SHA },
  );
});

test('refuses a commit npm did not record, or one that is not on main', () => {
  const plan = (gitHead, git = createGit()) =>
    planRelease({ name: 'lastframe', version: '1.2.3', gitHead, git });

  assert.throws(() => plan(null), /npm records no commit/);
  assert.throws(() => plan('main'), /npm records no commit/);
  assert.throws(() => plan(RELEASE_SHA, createGit({ ancestors: [] })), /is not on main/);
});

test('refuses a commit whose package.json describes another version', () => {
  const git = createGit({
    files: {
      [`${RELEASE_SHA}:package.json`]: JSON.stringify({ name: 'lastframe', version: '1.2.2' }),
      [`${RELEASE_SHA}:CHANGELOG.md`]: CHANGELOG,
    },
  });

  assert.throws(
    () => planRelease({ name: 'lastframe', version: '1.2.3', gitHead: RELEASE_SHA, git }),
    /does not describe lastframe@1\.2\.3/,
  );
});

test('explains how to tag a commit whose workflow files differ from main', () => {
  const git = createGit({ workflowsChanged: [RELEASE_SHA] });

  assert.throws(
    () => planRelease({ name: 'lastframe', version: '1.2.3', gitHead: RELEASE_SHA, git }),
    /git tag lastframe@1\.2\.3 0123456/,
  );
});

test('creates and verifies a missing release', () => {
  const api = createApi();

  createGithubRelease({ release: RELEASE, releaseSha: RELEASE_SHA, api, log() {} });

  assert.deepEqual(api.created, [{ tag: 'lastframe@1.2.3', releaseSha: RELEASE_SHA }]);
});

test('creates a release for a tag a maintainer pushed at the same commit', () => {
  const api = createApi({ tags: { 'lastframe@1.2.3': RELEASE_SHA } });

  createGithubRelease({ release: RELEASE, releaseSha: RELEASE_SHA, api, log() {} });

  assert.equal(api.created.length, 1);
});

test('refuses a tag that points to another commit', () => {
  const api = createApi({ tags: { 'lastframe@1.2.3': OTHER_SHA } });

  assert.throws(
    () => createGithubRelease({ release: RELEASE, releaseSha: RELEASE_SHA, api, log() {} }),
    /points to/,
  );
  assert.equal(api.created.length, 0);
});

test('dry-run reports a missing release without creating it', () => {
  const api = createApi();
  const messages = [];

  createGithubRelease({
    release: RELEASE,
    releaseSha: RELEASE_SHA,
    api,
    dryRun: true,
    log: (message) => messages.push(message),
  });

  assert.equal(api.created.length, 0);
  assert.deepEqual(messages, [`Would create release lastframe@1.2.3 at ${RELEASE_SHA}`]);
});

test('releases only published versions that have no release', () => {
  const api = createApi({
    versions: ['0.0.0-stage', '1.2.2', '1.2.3'],
    gitHeads: { '1.2.3': RELEASE_SHA },
    releases: {
      'lastframe@1.2.2': { tag_name: 'lastframe@1.2.2', draft: false, prerelease: false },
    },
  });

  const failures = releasePublishedVersions({ name: 'lastframe', api, git: createGit(), log() {} });

  assert.deepEqual(failures, []);
  assert.deepEqual(api.created, [{ tag: 'lastframe@1.2.3', releaseSha: RELEASE_SHA }]);
});

test('keeps releasing other versions when one fails', () => {
  const api = createApi({
    versions: ['1.2.2', '1.2.3'],
    gitHeads: { '1.2.2': OTHER_SHA, '1.2.3': RELEASE_SHA },
  });

  const failures = releasePublishedVersions({ name: 'lastframe', api, git: createGit(), log() {} });

  assert.deepEqual(
    failures.map(({ tag }) => tag),
    ['lastframe@1.2.2'],
  );
  assert.deepEqual(api.created, [{ tag: 'lastframe@1.2.3', releaseSha: RELEASE_SHA }]);
});
