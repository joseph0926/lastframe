const { spawnSync } = require('node:child_process');

// The repository root is the only published package.
const PACKAGE_NAME = 'lastframe';
const VERSION_PATTERN =
  /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
const SHA_PATTERN = /^[0-9a-f]{40}$/;
// npm keeps this version from the trusted publisher setup. It has no commit and
// no changelog entry, so it never gets a release.
const PLACEHOLDER_VERSIONS = new Set(['0.0.0-stage']);
const WORKFLOWS_PATH = '.github/workflows';

function extractReleaseNotes(changelog, version) {
  const lines = changelog.split(/\r?\n/);
  const heading = `## ${version}`;
  const start = lines.findIndex((line) => line.trim() === heading);

  if (start === -1) {
    throw new Error(`Could not find changelog entry for version ${version}`);
  }

  const nextHeading = lines.findIndex((line, index) => index > start && /^##\s+\S/.test(line));
  const notes = lines
    .slice(start + 1, nextHeading === -1 ? undefined : nextHeading)
    .join('\n')
    .trim();

  if (notes.length === 0) {
    throw new Error(`Changelog entry for version ${version} is empty`);
  }

  if (notes.length > 60_000) {
    throw new Error(`Changelog entry for version ${version} exceeds 60000 characters`);
  }

  return `${notes}\n`;
}

function releasableVersions(versions) {
  return versions.filter(
    (version) => VERSION_PATTERN.test(version) && !PLACEHOLDER_VERSIONS.has(version),
  );
}

/**
 * Checks the commit npm recorded for a published version and builds its release.
 * npm records the commit the package was built from, which is the revision the
 * maintainer approved, not whatever main points to when this runs.
 */
function planRelease({ name, version, gitHead, git }) {
  const tag = `${name}@${version}`;

  if (typeof gitHead !== 'string' || !SHA_PATTERN.test(gitHead)) {
    throw new Error(`npm records no commit for ${tag}`);
  }

  if (!git.isAncestorOfHead(gitHead)) {
    throw new Error(`Commit ${gitHead} of ${tag} is not on main`);
  }

  const manifest = JSON.parse(git.readFile(gitHead, 'package.json'));

  if (manifest.name !== name || manifest.version !== version || manifest.private === true) {
    throw new Error(`package.json at ${gitHead} does not describe ${tag}`);
  }

  // GITHUB_TOKEN has no `workflows` permission, and GitHub refuses to create a
  // tag at a commit whose workflow files differ from main (403 "Resource not
  // accessible by integration").
  if (!git.workflowsMatchHead(gitHead)) {
    throw new Error(
      `Workflow files changed on main since ${gitHead}, so GITHUB_TOKEN cannot tag ${tag}. ` +
        `Push the tag from a maintainer account (git tag ${tag} ${gitHead} && git push origin ${tag}); ` +
        'the next run creates the release.',
    );
  }

  return {
    release: {
      name,
      version,
      tag,
      prerelease: version.includes('-'),
      notes: extractReleaseNotes(git.readFile(gitHead, 'CHANGELOG.md'), version),
    },
    releaseSha: gitHead,
  };
}

function validateRelease(release, planned) {
  if (
    release.tag_name !== planned.tag ||
    release.draft !== false ||
    release.prerelease !== planned.prerelease
  ) {
    throw new Error(`Release ${planned.tag} does not match the release plan`);
  }
}

function createGithubRelease({ release, releaseSha, api, dryRun = false, log = console.log }) {
  const existingTarget = api.getTagTarget(release.tag);

  if (existingTarget !== null && existingTarget !== releaseSha) {
    throw new Error(`Existing tag ${release.tag} points to ${existingTarget}, expected ${releaseSha}`);
  }

  if (dryRun) {
    log(`Would create release ${release.tag} at ${releaseSha}`);
    return;
  }

  api.createRelease(release, releaseSha);

  const createdRelease = api.getRelease(release.tag);

  if (createdRelease === null || api.getTagTarget(release.tag) !== releaseSha) {
    throw new Error(`Failed to verify created release ${release.tag}`);
  }

  validateRelease(createdRelease, release);
  log(`Created release ${release.tag} at ${releaseSha}`);
}

/**
 * Creates a release for every published version that has none. A version that
 * fails is reported and left for the next run; the others still go ahead.
 */
function releasePublishedVersions({ name, api, git, dryRun = false, log = console.log }) {
  const failures = [];

  for (const version of releasableVersions(api.getPublishedVersions(name))) {
    const tag = `${name}@${version}`;

    try {
      if (api.getRelease(tag) !== null) {
        continue;
      }

      const { release, releaseSha } = planRelease({
        name,
        version,
        gitHead: api.getGitHead(name, version),
        git,
      });
      createGithubRelease({ release, releaseSha, api, dryRun, log });
    } catch (error) {
      failures.push({ tag, error });
      log(`Could not release ${tag}: ${error.message}`);
    }
  }

  return failures;
}

function commandError(command, result) {
  const details = `${result.stderr || result.stdout || ''}`.trim();
  const error = new Error(`${command} failed${details ? `: ${details}` : ''}`);
  const statusMatch = details.match(/HTTP (\d{3})/);

  if (statusMatch) {
    error.httpStatus = Number(statusMatch[1]);
  }

  return error;
}

function spawn(command, args, input) {
  const result = spawnSync(command, args, {
    encoding: 'utf8',
    input,
    stdio: ['pipe', 'pipe', 'pipe'],
  });

  if (result.error) {
    throw result.error;
  }

  return result;
}

function runCommand(command, args, input) {
  const result = spawn(command, args, input);

  if (result.status !== 0) {
    throw commandError(`${command} ${args.join(' ')}`, result);
  }

  return result.stdout.trim();
}

/** Runs a git command whose exit status 0 or 1 is the answer. */
function gitCondition(args) {
  const result = spawn('git', args);

  if (result.status === 0 || result.status === 1) {
    return result.status === 0;
  }

  throw commandError(`git ${args.join(' ')}`, result);
}

function createGit() {
  return {
    isAncestorOfHead(sha) {
      return gitCondition(['merge-base', '--is-ancestor', sha, 'HEAD']);
    },
    readFile(sha, filePath) {
      return runCommand('git', ['show', `${sha}:${filePath}`]);
    },
    workflowsMatchHead(sha) {
      return gitCondition(['diff', '--quiet', sha, 'HEAD', '--', WORKFLOWS_PATH]);
    },
  };
}

function parseNpmJson(output) {
  return output === '' ? null : JSON.parse(output);
}

function createCliApi(repository) {
  function request(method, endpoint, body) {
    const args = [
      'api',
      '--method',
      method,
      '-H',
      'Accept: application/vnd.github+json',
      '-H',
      'X-GitHub-Api-Version: 2022-11-28',
      endpoint,
    ];

    if (body !== undefined) {
      args.push('--input', '-');
    }

    const output = runCommand('gh', args, body === undefined ? undefined : JSON.stringify(body));
    return output === '' ? null : JSON.parse(output);
  }

  function optionalRequest(endpoint) {
    try {
      return request('GET', endpoint);
    } catch (error) {
      if (error.httpStatus === 404) {
        return null;
      }
      throw error;
    }
  }

  function resolveTagTarget(tag) {
    const ref = optionalRequest(`repos/${repository}/git/ref/${encodeURIComponent(`tags/${tag}`)}`);

    if (ref === null) {
      return null;
    }

    let object = ref.object;

    for (let depth = 0; depth < 5; depth += 1) {
      if (object.type === 'commit') {
        return object.sha;
      }

      if (object.type !== 'tag') {
        throw new Error(`Tag ${tag} points to unsupported object type ${object.type}`);
      }

      object = request('GET', `repos/${repository}/git/tags/${object.sha}`).object;
    }

    throw new Error(`Tag ${tag} contains too many nested tag objects`);
  }

  return {
    getPublishedVersions(name) {
      const versions = parseNpmJson(runCommand('npm', ['view', name, 'versions', '--json']));
      // npm prints a bare string when the package has a single version.
      return Array.isArray(versions) ? versions : [versions];
    },
    getGitHead(name, version) {
      return parseNpmJson(runCommand('npm', ['view', `${name}@${version}`, 'gitHead', '--json']));
    },
    getRelease(tag) {
      return optionalRequest(`repos/${repository}/releases/tags/${encodeURIComponent(tag)}`);
    },
    getTagTarget: resolveTagTarget,
    createRelease(release, releaseSha) {
      return request('POST', `repos/${repository}/releases`, {
        tag_name: release.tag,
        target_commitish: releaseSha,
        name: release.tag,
        body: release.notes,
        draft: false,
        prerelease: release.prerelease,
        generate_release_notes: false,
      });
    },
  };
}

function main() {
  const repository = process.env.GITHUB_REPOSITORY;

  if (typeof repository !== 'string' || !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository)) {
    throw new Error('GITHUB_REPOSITORY is invalid');
  }

  const failures = releasePublishedVersions({
    name: PACKAGE_NAME,
    api: createCliApi(repository),
    git: createGit(),
    dryRun: process.env.RELEASE_DRY_RUN === 'true',
  });

  if (failures.length > 0) {
    process.exitCode = 1;
  }
}

if (require.main === module) {
  main();
}

module.exports = {
  createGithubRelease,
  extractReleaseNotes,
  planRelease,
  releasableVersions,
  releasePublishedVersions,
};
