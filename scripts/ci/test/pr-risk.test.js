// Runs the merge decision from .github/workflows/pr-risk.yml against a stand-in for `gh`, because
// the workflow itself only runs from main.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const workflow = readFileSync(new URL('../../../.github/workflows/pr-risk.yml', import.meta.url), 'utf8');
const config = readFileSync(new URL('../../../.github/pr-risk-instructions.yml', import.meta.url), 'utf8');
const mayMerge = workflow.match(/MAY_MERGE: >-\n((?: {12}\S+\n)+)/)[1].trim().split(/\s+/);
const script = workflow
  .slice(workflow.lastIndexOf('run: |\n') + 'run: |\n'.length)
  .replace(/^ {10}/gm, '');

const FAKE_GH = `#!/usr/bin/env node
const { readFileSync, writeFileSync, appendFileSync } = require('node:fs');
const file = process.env.STATE;
const s = JSON.parse(readFileSync(file, 'utf8'));
const args = process.argv.slice(2).join(' ');
const name = args.includes('enablePullRequest') ? 'enable' : args.includes('disablePullRequest') ? 'disable'
  : args.includes('/files') ? 'files' : args.includes('/rules/') ? 'rules' : args.includes('/check-runs') ? 'checks' : 'pr';
appendFileSync(process.env.CALLS, name + ' ' + args.replace(/\\s+/g, ' ') + '\\n');
if (s.fail.includes(name)) { console.error('HTTP 500'); process.exit(1); }
if (name === 'enable') s.pr.auto_merge = {};
if (name === 'disable' && !s.disableIgnored) s.pr.auto_merge = null;
writeFileSync(file, JSON.stringify(s));
const files = args.includes('--paginate') ? s.pages : s.pages.slice(0, 1);
const replies = { files, rules: s.rules, checks: { check_runs: s.checks }, pr: s.pr };
console.log(JSON.stringify(replies[name] ?? {}));
`;

function decide({ files = [{ filename: 'docs/cost-model.md' }], pages = [files], on = false, pr = {}, fail = [],
  checks = [{ id: 1, conclusion: 'skipped' }, { id: 2, conclusion: null }], required = ['Quality gate', 'pr-risk'], tier = 'low', eligible = true, scored = 'success', result, disableIgnored = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'pr-risk-'));
  const [STATE, CALLS] = [join(dir, 'state.json'), join(dir, 'calls')];
  writeFileSync(join(dir, 'gh'), FAKE_GH, { mode: 0o755 });
  writeFileSync(STATE, JSON.stringify({
    pr: { node_id: 'PR_1', draft: false, base: { ref: 'main' }, head: { sha: 'abc' }, auto_merge: on ? {} : null,
      changed_files: pages.flat().length, additions: 50, deletions: 40, labels: [{ name: 'risk:low' }], ...pr },
    pages: pages.map((page) => page.map((file) => ({ status: 'modified', ...file }))), checks, fail, disableIgnored,
    rules: [{ type: 'deletion' }, { type: 'required_status_checks',
      parameters: { required_status_checks: required.map((context) => ({ context })) } }],
  }));
  const run = spawnSync('bash', ['-c', script], {
    encoding: 'utf8',
    env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, STATE, CALLS, REPO: 'o/r', NUMBER: '1', HEAD_SHA: 'abc',
      MAY_MERGE: mayMerge.join(' '), SCORE_OUTCOME: scored, SCORE_JSON: result ?? JSON.stringify({ tier, auto_merge_eligible: eligible }) },
  });
  return {
    passed: run.status === 0,
    autoMerge: JSON.parse(readFileSync(STATE, 'utf8')).pr.auto_merge !== null,
    calls: existsSync(CALLS) ? readFileSync(CALLS, 'utf8').trim().split('\n') : [],
    output: run.stdout + run.stderr,
  };
}
const outcome = (options) => {
  const { passed, autoMerge } = decide(options);
  return { passed, autoMerge };
};
const ON = { passed: true, autoMerge: true };
const OFF = { passed: true, autoMerge: false };

describe('pr-risk merge decision', () => {
  test('switches auto-merge on for low-risk docs', () => {
    const { passed, autoMerge, calls } = decide();
    assert.deepEqual({ passed, autoMerge }, ON);
    assert.deepEqual(calls, [
      'pr api repos/o/r/pulls/1',
      'files api --paginate --slurp repos/o/r/pulls/1/files?per_page=100',
      'checks api repos/o/r/commits/abc/check-runs?check_name=Quality%20gate&app_id=15368&filter=all&per_page=100',
      'rules api repos/o/r/rules/branches/main',
      'enable api graphql -f id=PR_1 -f sha=abc -f query=mutation($id: ID!, $sha: GitObjectID!) { enablePullRequestAutoMerge(input: {pullRequestId: $id, expectedHeadOid: $sha, mergeMethod: MERGE}) { clientMutationId } }',
    ]);
  });
  test('switches it off with the right call', () => assert.deepEqual(decide({ tier: 'high', on: true }).calls, [
    'pr api repos/o/r/pulls/1',
    'disable api graphql -f id=PR_1 -f query=mutation($id: ID!) { disablePullRequestAutoMerge(input: {pullRequestId: $id}) { clientMutationId } }',
    'pr api repos/o/r/pulls/1',
  ]));
  test('allows a quality gate that has finished', () => assert.deepEqual(outcome({ checks: [{ id: 1, conclusion: 'success' }] }), ON));
  test('allows every listed file', () => assert.deepEqual(outcome({ files: mayMerge.map((filename) => ({ filename })) }), ON));
  test('leaves it on when rescored low', () => {
    const { calls, autoMerge } = decide({ on: true });
    assert.ok(autoMerge);
    assert.ok(!calls.some((call) => /^(enable|disable) /.test(call)));
  });
  test('reads every page of changed files', () => {
    const listed = [{ filename: 'docs/sources.md' }];
    assert.deepEqual(outcome({ pages: [listed, listed] }), ON);
    assert.deepEqual(outcome({ pages: [listed, [{ filename: 'contracts/x.aes' }]] }), OFF);
  });

  // Each of these must end with auto-merge off, whether or not it was on before.
  const refused = {
    'medium risk': { tier: 'medium', eligible: false },
    'high risk': { tier: 'high', eligible: false },
    'a tier the scorer calls eligible but not low': { tier: 'medium' },
    'low but not eligible': { eligible: false },
    'a result that is not JSON': { result: 'oops' },
    'an empty result': { result: '' },
    'a draft': { pr: { draft: true } },
    'another target branch': { pr: { base: { ref: 'release' } } },
    'a commit pushed since scoring': { pr: { head: { sha: 'def' } } },
    'code the scorer called low': { files: [{ filename: 'docs/sources.md' }, { filename: 'contracts/x.aes' }] },
    'a file renamed onto a listed one': { files: [{ filename: 'docs/sources.md', previous_filename: 'AGENTS.md', status: 'renamed' }] },
    'a listed doc being deleted': { files: [{ filename: 'docs/sources.md', status: 'removed' }] },
    'a name with a trailing line break': { files: [{ filename: 'docs/sources.md\n' }] },
    'more than 90 lines': { pr: { additions: 0, deletions: 91 } },
    'the needs-review label, even with a stale low score': { pr: { labels: [{ name: 'risk:low' }, { name: 'needs-review' }] } },
    'a PR in a native stack': { pr: { stack: {} } },
    'a quality gate that has not started': { checks: [] },
    'a quality gate that was only skipped': { checks: [{ id: 1, conclusion: 'skipped' }] },
    'a quality gate skipped again since it ran': { checks: [{ id: 2, conclusion: 'skipped' }, { id: 1, conclusion: 'success' }] },
    'quality gate results that cannot be read': { fail: ['checks'] },
    'a name that only looks like docs': { files: [{ filename: 'docs/../AGENTS.md' }] },
    'a name with a line break': { files: [{ filename: 'contracts/x.aes\ndocs/sources.md' }] },
    'a doc that is not on the list': { files: [{ filename: 'docs/hld.md' }] },
    'docs that are not Markdown': { files: [{ filename: 'docs/a.html' }] },
    'agent instructions inside docs': { files: [{ filename: 'docs/.claude/a.md' }] },
    'no changed files': { files: [] },
    'a file list GitHub cut short': { pr: { changed_files: 3001 } },
    'a file list that cannot be read': { fail: ['files'] },
    'this check not being required': { required: ['Quality gate'] },
    'rules that cannot be read': { fail: ['rules'] },
  };
  for (const [name, options] of Object.entries(refused)) {
    test(`refuses ${name}`, () => {
      const { passed, autoMerge, output } = decide(options);
      assert.deepEqual({ passed, autoMerge }, OFF);
      assert.match(output, /::notice::.+: .+/, 'says why');
      assert.deepEqual(outcome({ ...options, on: true }), OFF);
    });
  }

  test('fails if auto-merge cannot be switched off', () => {
    assert.ok(!decide({ tier: 'high', on: true, fail: ['disable'] }).passed);
    assert.ok(!decide({ tier: 'high', on: true, disableIgnored: true }).passed);
  });
  test('fails if the PR cannot be read', () => assert.ok(!decide({ fail: ['pr'] }).passed));
  for (const scored of ['failure', 'cancelled', 'skipped']) {
    test(`fails, with auto-merge off, when scoring is ${scored}`, () => {
      assert.deepEqual(outcome({ scored, on: true }), { passed: false, autoMerge: false });
    });
  }
  test('passes with a notice when auto-merge cannot be switched on', () => {
    const run = decide({ fail: ['enable'] });
    assert.deepEqual([run.passed, run.autoMerge], [true, false]);
    assert.match(run.output, /by hand/);
  });
});

describe('pr-risk workflow', () => {
  const flat = (yaml) => yaml.replace(/^\s*#.*$/gm, '').replace(/ #.*$/gm, '').replace(/\s+/g, ' ').trim();
  const [head, jobs] = workflow.split('\njobs:\n');
  const [score, decision] = jobs.split('\n  pr-risk:\n').map(flat);
  const owners = 'github.event.pull_request.head.repo.full_name == github.repository && github.event.pull_request.user.login == github.repository_owner';

  test('runs from main, for every change that matters, with no default permissions', () => {
    assert.equal(flat(head), 'name: PR Risk Index on: pull_request_target: branches: [main] types: - opened - synchronize '
      + '- reopened - ready_for_review - converted_to_draft - labeled - unlabeled - edited - auto_merge_enabled '
      + 'permissions: {} concurrency: group: pr-risk-${{ github.event.pull_request.number }} cancel-in-progress: true');
  });
  test('only scores in the job with third-party code', () => {
    assert.ok(score.startsWith(`score: if: >- ${owners} runs-on: ubuntu-24.04 timeout-minutes: 5 `
      + 'permissions: contents: read pull-requests: write outputs: result: ${{ steps.risk.outputs.json }} steps:'), score);
    assert.match(score, /PyYAML==[\d.]+ --hash=sha256:[0-9a-f]{64} run:/);
    assert.match(score, /--only-binary :all: --require-hashes/);
    assert.match(score, /PIP_NO_INDEX=1/);
    assert.match(score, /- id: risk uses: argodevops\/argo-pr-risk-index@[0-9a-f]{40} with: comment: "false"$/);
    assert.equal(score.match(/uses:/g).length, 1);
  });
  test('always decides for the owner, in a job with no third-party code', () => {
    assert.ok(decision.startsWith(`needs: score if: >- always() && ${owners} runs-on: ubuntu-24.04 timeout-minutes: 5 `
      + 'permissions: checks: read contents: write pull-requests: write steps: - name:'), decision);
    assert.doesNotMatch(decision, /uses:/);
    for (const env of ['GH_TOKEN: ${{ github.token }}', 'REPO: ${{ github.repository }}', 'NUMBER: ${{ github.event.pull_request.number }}',
      'HEAD_SHA: ${{ github.event.pull_request.head.sha }}', 'SCORE_OUTCOME: ${{ needs.score.result }}', 'SCORE_JSON: ${{ needs.score.outputs.result }}']) {
      assert.ok(decision.includes(` ${env} `), env);
    }
  });
  test('the scoring config lists the same docs, and only low risk merges itself', () => {
    const minTier = config.slice(config.indexOf('min_tier:'), config.indexOf('\ntiers:'));
    assert.deepEqual([...minTier.matchAll(/^\s+(\S+): low\b/gm)].map((match) => match[1].replaceAll('"', '')), mayMerge);
    assert.match(minTier, /^\s+"\*\*": medium$/m);
    assert.match(config, /^mode: enforce$/m);
    assert.deepEqual([...config.matchAll(/name: (\w+), .*auto_merge: true/g)].map((match) => match[1]), ['low']);
  });
});
