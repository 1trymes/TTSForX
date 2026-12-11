// Keeps the published release, README, and changelog in step with the code.
//
//   node scripts/check-release.mjs          Verify release metadata (CI).
//   node scripts/check-release.mjs --notes  Print release notes for the
//                                           current package version.
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import process from 'node:process';

// Paths whose changes alter the shipped extension.
const SHIPPED_PATHS = ['src', 'public', 'wxt.config.ts'];

const packageJson = JSON.parse(await readFile('package.json', 'utf8'));
const version = packageJson.version;
const readme = await readFile('README.md', 'utf8');
const changelog = await readFile('CHANGELOG.md', 'utf8');

function parseVersion(text) {
  const match = /^v?(\d+)\.(\d+)\.(\d+)$/u.exec(text);
  return match ? match.slice(1).map(Number) : null;
}

function compareVersions(a, b) {
  for (let index = 0; index < 3; index += 1) {
    if (a[index] !== b[index]) return a[index] - b[index];
  }
  return 0;
}

function changelogSection(target) {
  const lines = changelog.split(/\r?\n/u);
  const start = lines.findIndex((line) => line.trim() === `## ${target}`);
  if (start === -1) return null;
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => /^## /u.test(line));
  return (end === -1 ? rest : rest.slice(0, end)).join('\n').trim();
}

function git(...args) {
  return execFileSync('git', args, { encoding: 'utf8' }).trim();
}

if (process.argv.includes('--notes')) {
  const section = changelogSection(version);
  if (!section) throw new Error(`CHANGELOG.md has no "## ${version}" section.`);
  const zip = `tts-for-x-${version}-chrome.zip`;
  process.stdout.write(
    [
      'TTSForX reads posts on X aloud in Chrome. Speech runs locally with Supertonic 3 through WebGPU, and karaoke captions follow the generated audio.',
      '',
      '## Install',
      '',
      `1. Download and extract \`${zip}\`.`,
      '2. Open `chrome://extensions`.',
      '3. Turn on Developer mode.',
      '4. Click Load unpacked and choose the extracted folder.',
      '',
      'The first use downloads the pinned model files from Hugging Face and caches them in Chrome.',
      '',
      section,
      '',
    ].join('\n'),
  );
  process.exit(0);
}

const problems = [];
const current = parseVersion(version);
if (!current) problems.push(`package.json version "${version}" is not x.y.z.`);

// README must point at the current release asset and nothing older.
const zipNames = [...readme.matchAll(/tts-for-x-(\d+\.\d+\.\d+)-chrome\.zip/gu)];
if (!zipNames.some((match) => match[1] === version)) {
  problems.push(`README.md must reference tts-for-x-${version}-chrome.zip.`);
}
for (const match of zipNames) {
  if (match[1] !== version) {
    problems.push(`README.md still references ${match[0]}.`);
  }
}

// The newest changelog entry documents the current version.
const firstHeading = /^## (.+)$/mu.exec(changelog)?.[1]?.trim();
if (firstHeading !== version) {
  problems.push(
    `CHANGELOG.md must start with a "## ${version}" section (found "${firstHeading ?? 'none'}").`,
  );
} else if (!changelogSection(version)) {
  problems.push(`CHANGELOG.md "## ${version}" section is empty.`);
}

// Shipped changes since the latest release require a version bump, which in
// turn publishes a new release from main.
let tags = [];
try {
  tags = git('tag', '--list', 'v*')
    .split(/\r?\n/u)
    .map((tag) => ({ tag, parsed: parseVersion(tag) }))
    .filter((entry) => entry.parsed)
    .sort((a, b) => compareVersions(b.parsed, a.parsed));
} catch {
  problems.push('Could not list git tags. Check out with full history (fetch-depth: 0).');
}

const latest = tags[0];
if (latest && current) {
  const order = compareVersions(current, latest.parsed);
  if (order < 0) {
    problems.push(`package.json version ${version} is older than the latest release ${latest.tag}.`);
  } else if (order === 0) {
    const changed = git('diff', '--name-only', latest.tag, 'HEAD', '--', ...SHIPPED_PATHS);
    if (changed) {
      problems.push(
        [
          `Shipped files changed since ${latest.tag}, but package.json is still ${version}.`,
          'Bump the version (npm version <patch|minor|major> --no-git-tag-version),',
          'add a CHANGELOG.md section, and update README.md. Changed files:',
          ...changed.split(/\r?\n/u).map((file) => `  ${file}`),
        ].join('\n'),
      );
    }
  }
}

if (problems.length > 0) {
  console.error(`Release check failed:\n- ${problems.join('\n- ')}`);
  process.exit(1);
}

console.log(
  latest && current && compareVersions(current, latest.parsed) > 0
    ? `Release check passed. Version ${version} will be released from main (latest is ${latest.tag}).`
    : `Release check passed for ${version}.`,
);
