const { spawnSync } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');

// Approves a staged version from the maintainer's terminal and starts the
// "GitHub Release" workflow as soon as npm shows the version. npm sends no event
// on approval and GitHub may delay scheduled runs by hours, so approving on
// npmjs.com leaves the tag to wait-for-npm-approval.yml or the schedule.
//
// Usage: pnpm run release:approve [<version>]
// npm asks for the one-time password only when stdin and stdout are terminals;
// if it fails with EOTP in Git Bash (mintty), run it from PowerShell.

const PACKAGE_NAME = 'lastframe';
const RELEASE_WORKFLOW = 'github-release.yml';
const RELEASE_BRANCH = 'main';
const SHA_PATTERN = /^[0-9a-f]{40}$/;
const VERSION_PATTERN =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
const STAGE_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const POLL_INTERVAL_MS = 10_000;
const PUBLISH_TIMEOUT_MS = 10 * 60_000;

const MANUAL_RELEASE_COMMAND = `gh workflow run ${RELEASE_WORKFLOW} --ref ${RELEASE_BRANCH}`;

/** Picks the staged item to approve from `npm stage list --json`. */
function selectStagedItem(items, name, requestedVersion) {
  const item = findStagedItem(items, name, requestedVersion);

  // The id and version reach a shell command line on Windows.
  if (
    typeof item.id !== 'string' ||
    !STAGE_ID_PATTERN.test(item.id) ||
    typeof item.version !== 'string' ||
    !VERSION_PATTERN.test(item.version)
  ) {
    throw new Error(
      `npm listed a staged ${name} with an unexpected id or version: ` +
        JSON.stringify({ id: item.id, version: item.version }),
    );
  }

  return item;
}

function findStagedItem(items, name, requestedVersion) {
  const staged = items.filter((item) => item.packageName === name);
  const stagedVersions = staged.map((item) => item.version).join(', ');

  if (requestedVersion !== undefined) {
    const match = staged.find((item) => item.version === requestedVersion);

    if (match === undefined) {
      throw new Error(
        `${name}@${requestedVersion} is not staged` +
          (staged.length > 0 ? ` (staged: ${stagedVersions})` : ''),
      );
    }

    return match;
  }

  if (staged.length === 0) {
    throw new Error(`No staged version of ${name}`);
  }

  if (staged.length > 1) {
    throw new Error(
      `Several versions of ${name} are staged (${stagedVersions}). ` +
        'Pass the one to approve: pnpm run release:approve <version>',
    );
  }

  return staged[0];
}

/**
 * Polls npm until it records a commit for the version. Returns the commit, or
 * null when the timeout passes first. The version is already approved, so a
 * failed lookup (network, rate limit) is reported and retried, not fatal.
 */
async function waitForGitHead({ getGitHead, sleep, now, timeoutMs, intervalMs, onError }) {
  const deadline = now() + timeoutMs;

  while (true) {
    let gitHead = null;

    try {
      gitHead = getGitHead();
    } catch (error) {
      onError(error);
    }

    if (typeof gitHead === 'string' && SHA_PATTERN.test(gitHead)) {
      return gitHead;
    }

    if (now() >= deadline) {
      return null;
    }

    await sleep(intervalMs);
  }
}

async function approveStagedRelease({
  name,
  requestedVersion,
  npm,
  gh,
  sleep,
  now,
  log,
  timeoutMs = PUBLISH_TIMEOUT_MS,
  intervalMs = POLL_INTERVAL_MS,
}) {
  const item = selectStagedItem(npm.listStaged(name), name, requestedVersion);
  const spec = `${name}@${item.version}`;

  log(`Approving ${spec} (stage ${item.id}). npm asks for a one-time password.`);
  npm.approve(item.id);

  log(`Waiting for npm to show ${spec}...`);
  const gitHead = await waitForGitHead({
    getGitHead: () => npm.getGitHead(name, item.version),
    sleep,
    now,
    timeoutMs,
    intervalMs,
    onError: (error) => log(`npm lookup failed, retrying: ${error.message}`),
  });

  if (gitHead === null) {
    throw new Error(
      `${spec} was approved but npm did not show it within ${timeoutMs / 60_000} minutes. ` +
        `Run \`${MANUAL_RELEASE_COMMAND}\` once it appears.`,
    );
  }

  log(`npm recorded ${spec} at ${gitHead}. Starting the GitHub Release workflow.`);

  try {
    gh.dispatchRelease();
  } catch (error) {
    throw new Error(
      `${spec} is published, but starting the GitHub Release workflow failed: ${error.message}\n` +
        `Run \`${MANUAL_RELEASE_COMMAND}\`.`,
    );
  }
  log(`Started. Follow it with: gh run list --workflow ${RELEASE_WORKFLOW} --limit 1`);

  return { version: item.version, gitHead };
}

function createRunner({ spawn = spawnSync, platform = process.platform } = {}) {
  function run(command, args, { interactive = false } = {}) {
    const options = {
      encoding: 'utf8',
      stdio: interactive ? 'inherit' : ['ignore', 'pipe', 'pipe'],
    };
    // On Windows npm is a .cmd shim, which spawn cannot start without a shell.
    // Every argument is a fixed word, the package name, or a version and stage
    // id that selectStagedItem checked, so the joined line needs no quoting.
    const result =
      platform === 'win32'
        ? spawn([command, ...args].join(' '), { ...options, shell: true })
        : spawn(command, args, options);

    if (result.error) {
      throw result.error;
    }

    return result;
  }

  function runOrThrow(command, args, options) {
    const result = run(command, args, options);

    if (result.status !== 0) {
      const details = `${result.stderr ?? ''}${result.stdout ?? ''}`.trim();
      throw new Error(`${command} ${args.join(' ')} failed${details ? `: ${details}` : ''}`);
    }

    return result;
  }

  return { run, runOrThrow };
}

function createCliNpm({ run, runOrThrow }) {
  return {
    listStaged(name) {
      return JSON.parse(runOrThrow('npm', ['stage', 'list', name, '--json']).stdout);
    },
    approve(stageId) {
      runOrThrow('npm', ['stage', 'approve', stageId], { interactive: true });
    },
    getGitHead(name, version) {
      const result = run('npm', [
        'view',
        `${name}@${version}`,
        'gitHead',
        '--json',
        '--prefer-online',
      ]);

      if (result.status !== 0) {
        // Until npm shows the approved version, `npm view` fails with E404.
        if (`${result.stdout}${result.stderr}`.includes('E404')) {
          return null;
        }
        throw new Error(`npm view ${name}@${version} failed: ${result.stderr.trim()}`);
      }

      return result.stdout.trim() === '' ? null : JSON.parse(result.stdout);
    },
  };
}

function createCliGh({ runOrThrow }) {
  return {
    dispatchRelease() {
      runOrThrow('gh', ['workflow', 'run', RELEASE_WORKFLOW, '--ref', RELEASE_BRANCH], {
        interactive: true,
      });
    },
  };
}

/** Reads the optional version argument: `pnpm run release:approve [<version>]`. */
function parseRequestedVersion(args) {
  if (args.length > 1) {
    throw new Error('Usage: pnpm run release:approve [<version>]');
  }

  const [requestedVersion] = args;

  if (requestedVersion !== undefined && !VERSION_PATTERN.test(requestedVersion)) {
    throw new Error(`Not a version: ${requestedVersion}`);
  }

  return requestedVersion;
}

async function main() {
  const runner = createRunner();

  await approveStagedRelease({
    name: PACKAGE_NAME,
    requestedVersion: parseRequestedVersion(process.argv.slice(2)),
    npm: createCliNpm(runner),
    gh: createCliGh(runner),
    sleep: delay,
    now: Date.now,
    log: console.log,
  });
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

module.exports = {
  approveStagedRelease,
  createCliGh,
  createCliNpm,
  createRunner,
  parseRequestedVersion,
  selectStagedItem,
  waitForGitHead,
};
