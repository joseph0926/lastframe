const assert = require('node:assert/strict');
const test = require('node:test');

const {
  approveStagedRelease,
  createCliGh,
  createCliNpm,
  createRunner,
  parseRequestedVersion,
  selectStagedItem,
  waitForGitHead,
} = require('./approve-staged-release.cjs');

const RELEASE_SHA = '0123456789abcdef0123456789abcdef01234567';
const STAGE_ID = '6f1c2d3e-4b5a-4c6d-8e7f-0123456789ab';

function stagedItem(version, packageName = 'lastframe', id = STAGE_ID) {
  return { id, packageName, version };
}

function createClock() {
  let time = 0;
  return {
    now: () => time,
    sleep: async (ms) => {
      time += ms;
    },
  };
}

function createNpm({ staged = [stagedItem('1.2.3')], gitHeads = [RELEASE_SHA] } = {}) {
  const calls = [];
  const remainingGitHeads = [...gitHeads];

  return {
    calls,
    listStaged(name) {
      calls.push(['list', name]);
      return staged;
    },
    approve(stageId) {
      calls.push(['approve', stageId]);
    },
    getGitHead(name, version) {
      calls.push(['view', `${name}@${version}`]);
      return remainingGitHeads.length > 1 ? remainingGitHeads.shift() : remainingGitHeads[0];
    },
  };
}

function createGh() {
  const dispatches = [];
  return { dispatches, dispatchRelease: () => dispatches.push('github-release.yml') };
}

test('selects the only staged version of the package', () => {
  const item = selectStagedItem(
    [stagedItem('9.9.9', 'other-package'), stagedItem('1.2.3')],
    'lastframe',
  );

  assert.equal(item.version, '1.2.3');
});

test('refuses to guess between several staged versions', () => {
  assert.throws(
    () => selectStagedItem([stagedItem('1.2.3'), stagedItem('1.2.4')], 'lastframe'),
    /Several versions of lastframe are staged \(1\.2\.3, 1\.2\.4\)/,
  );
});

test('selects the requested version and rejects one that is not staged', () => {
  const items = [stagedItem('1.2.3'), stagedItem('1.2.4')];

  assert.equal(selectStagedItem(items, 'lastframe', '1.2.4').version, '1.2.4');
  assert.throws(
    () => selectStagedItem(items, 'lastframe', '1.3.0'),
    /lastframe@1\.3\.0 is not staged \(staged: 1\.2\.3, 1\.2\.4\)/,
  );
});

test('rejects a stage id or version that could change the command line', () => {
  assert.throws(
    () => selectStagedItem([stagedItem('1.2.3', 'lastframe', `${STAGE_ID} & calc`)], 'lastframe'),
    /unexpected id or version/,
  );
  assert.throws(
    () => selectStagedItem([stagedItem('1.2.3 & calc')], 'lastframe'),
    /unexpected id or version/,
  );
});

test('reports when nothing is staged', () => {
  assert.throws(() => selectStagedItem([], 'lastframe'), /No staged version of lastframe/);
});

test('keeps polling until npm records a commit', async () => {
  const clock = createClock();
  const answers = [null, 'not-a-sha', RELEASE_SHA];

  const gitHead = await waitForGitHead({
    getGitHead: () => answers.shift(),
    ...clock,
    timeoutMs: 60_000,
    intervalMs: 10_000,
  });

  assert.equal(gitHead, RELEASE_SHA);
  assert.equal(clock.now(), 20_000);
});

test('gives up when npm shows no commit before the timeout', async () => {
  const clock = createClock();

  const gitHead = await waitForGitHead({
    getGitHead: () => null,
    ...clock,
    timeoutMs: 30_000,
    intervalMs: 10_000,
  });

  assert.equal(gitHead, null);
});

test('approves the staged version, waits for npm, then starts the release workflow', async () => {
  const npm = createNpm({ gitHeads: [null, RELEASE_SHA] });
  const gh = createGh();

  const result = await approveStagedRelease({
    name: 'lastframe',
    npm,
    gh,
    ...createClock(),
    log: () => {},
  });

  assert.deepEqual(result, { version: '1.2.3', gitHead: RELEASE_SHA });
  assert.deepEqual(npm.calls, [
    ['list', 'lastframe'],
    ['approve', STAGE_ID],
    ['view', 'lastframe@1.2.3'],
    ['view', 'lastframe@1.2.3'],
  ]);
  assert.deepEqual(gh.dispatches, ['github-release.yml']);
});

test('does not start the release workflow while npm does not show the version', async () => {
  const npm = createNpm({ gitHeads: [null] });
  const gh = createGh();

  await assert.rejects(
    approveStagedRelease({
      name: 'lastframe',
      npm,
      gh,
      ...createClock(),
      log: () => {},
      timeoutMs: 30_000,
      intervalMs: 10_000,
    }),
    /gh workflow run github-release\.yml --ref main/,
  );
  assert.deepEqual(gh.dispatches, []);
});

test('approves nothing when the staged version cannot be chosen', async () => {
  const npm = createNpm({ staged: [stagedItem('1.2.3'), stagedItem('1.2.4')] });
  const gh = createGh();

  await assert.rejects(
    approveStagedRelease({ name: 'lastframe', npm, gh, ...createClock(), log: () => {} }),
    /Several versions/,
  );
  assert.deepEqual(npm.calls, [['list', 'lastframe']]);
  assert.deepEqual(gh.dispatches, []);
});

test('retries a failed npm lookup and reports it', async () => {
  const clock = createClock();
  const errors = [];
  const answers = [
    () => {
      throw new Error('ETIMEDOUT');
    },
    () => RELEASE_SHA,
  ];

  const gitHead = await waitForGitHead({
    getGitHead: () => answers.shift()(),
    ...clock,
    timeoutMs: 60_000,
    intervalMs: 10_000,
    onError: (error) => errors.push(error.message),
  });

  assert.equal(gitHead, RELEASE_SHA);
  assert.deepEqual(errors, ['ETIMEDOUT']);
});

test('stops before waiting or starting the workflow when approval fails', async () => {
  const npm = createNpm();
  npm.approve = () => {
    throw new Error('npm stage approve failed: EOTP');
  };
  const gh = createGh();

  await assert.rejects(
    approveStagedRelease({ name: 'lastframe', npm, gh, ...createClock(), log: () => {} }),
    /EOTP/,
  );
  assert.deepEqual(npm.calls, [['list', 'lastframe']]);
  assert.deepEqual(gh.dispatches, []);
});

test('points to the manual command when starting the workflow fails', async () => {
  const gh = {
    dispatchRelease() {
      throw new Error('gh workflow run failed: HTTP 403');
    },
  };

  await assert.rejects(
    approveStagedRelease({
      name: 'lastframe',
      npm: createNpm(),
      gh,
      ...createClock(),
      log: () => {},
    }),
    /HTTP 403[\s\S]*gh workflow run github-release\.yml --ref main/,
  );
});

function createSpawn(results = []) {
  const calls = [];
  return {
    calls,
    // Mirrors spawnSync's signature: (command, options) or (command, args, options).
    spawn(command, ...rest) {
      const [args, options] = Array.isArray(rest[0]) ? rest : [undefined, rest[0]];
      calls.push({ command, args, options });
      return results.shift() ?? { status: 0, stdout: '', stderr: '' };
    },
  };
}

test('joins the command into one shell line on Windows', () => {
  const fake = createSpawn();
  createRunner({ spawn: fake.spawn, platform: 'win32' }).run(
    'npm',
    ['stage', 'approve', STAGE_ID],
    {
      interactive: true,
    },
  );

  assert.equal(fake.calls[0].command, `npm stage approve ${STAGE_ID}`);
  assert.equal(fake.calls[0].options.shell, true);
  assert.equal(fake.calls[0].options.stdio, 'inherit');
});

test('passes arguments without a shell elsewhere', () => {
  const fake = createSpawn();
  createRunner({ spawn: fake.spawn, platform: 'darwin' }).run('npm', [
    'stage',
    'list',
    'lastframe',
  ]);

  assert.equal(fake.calls[0].command, 'npm');
  assert.deepEqual(fake.calls[0].args, ['stage', 'list', 'lastframe']);
  assert.equal(fake.calls[0].options.shell, undefined);
});

test('fails when a required command exits non-zero or cannot start', () => {
  const failing = createRunner({
    spawn: createSpawn([{ status: 1, stdout: '', stderr: 'npm error code EOTP' }]).spawn,
    platform: 'linux',
  });
  assert.throws(
    () => createCliNpm(failing).approve(STAGE_ID),
    /stage approve .* failed: npm error code EOTP/,
  );

  const missing = createRunner({
    spawn: createSpawn([{ error: new Error('spawn gh ENOENT') }]).spawn,
    platform: 'linux',
  });
  assert.throws(() => createCliGh(missing).dispatchRelease(), /ENOENT/);
});

test('reads the recorded commit and treats only E404 as not published yet', () => {
  const npmFor = (result) =>
    createCliNpm(createRunner({ spawn: createSpawn([result]).spawn, platform: 'linux' }));

  assert.equal(
    npmFor({ status: 0, stdout: `"${RELEASE_SHA}"\n`, stderr: '' }).getGitHead(
      'lastframe',
      '1.2.3',
    ),
    RELEASE_SHA,
  );
  assert.equal(
    npmFor({
      status: 1,
      stdout: '{"error":{"code":"E404"}}',
      stderr: 'npm error code E404',
    }).getGitHead('lastframe', '1.2.3'),
    null,
  );
  assert.throws(
    () =>
      npmFor({ status: 1, stdout: '', stderr: 'npm error code E503' }).getGitHead(
        'lastframe',
        '1.2.3',
      ),
    /E503/,
  );
});

test('accepts at most one version argument', () => {
  assert.equal(parseRequestedVersion([]), undefined);
  assert.equal(parseRequestedVersion(['1.2.3']), '1.2.3');
  assert.throws(() => parseRequestedVersion(['1.x']), /Not a version: 1\.x/);
  assert.throws(() => parseRequestedVersion(['1.2.3', '1.2.4']), /Usage/);
});
