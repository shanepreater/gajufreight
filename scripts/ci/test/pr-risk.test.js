// Runs the merge decision from .github/workflows/pr-risk.yml against a stand-in for `gh`, because
// the workflow itself only runs from main.
import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const workflow = readFileSync(new URL('../../../.github/workflows/pr-risk.yml', import.meta.url), 'utf8');
const script = workflow
  .slice(workflow.lastIndexOf('run: |\n') + 'run: |\n'.length)
  .replace(/^ {10}/gm, '');

const FAKE_GH = `#!/usr/bin/env node
const { readFileSync, writeFileSync, appendFileSync } = require('node:fs');
const file = process.env.STATE;
const s = JSON.parse(readFileSync(file, 'utf8'));
const args = process.argv.slice(2).join(' ');
const name = args.includes('enablePullRequest') ? 'enable' : args.includes('disablePullRequest') ? 'disable'
  : args.includes('/files') ? 'files' : args.includes('/rules/') ? 'rules' : 'pr';
appendFileSync(process.env.CALLS, name + '\\n');
if (s.fail.includes(name)) { console.error('HTTP 500'); process.exit(1); }
if (name === 'enable') s.pr.auto_merge = {};
if (name === 'disable' && !s.disableIgnored) s.pr.auto_merge = null;
writeFileSync(file, JSON.stringify(s));
console.log(JSON.stringify(name === 'files' ? (args.includes('--paginate') ? s.pages : s.pages.slice(0, 1)) : name === 'rules' ? s.rules : name === 'pr' ? s.pr : {}));
`;

function decide({ files = [{ filename: 'docs/cost-model.md' }], pages = [files], on = false, pr = {}, fail = [],
  required = ['Quality gate', 'pr-risk'], tier = 'low', eligible = true, scored = 'success', result, disableIgnored = false } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'pr-risk-'));
  const [STATE, CALLS] = [join(dir, 'state.json'), join(dir, 'calls')];
  writeFileSync(join(dir, 'gh'), FAKE_GH, { mode: 0o755 });
  writeFileSync(STATE, JSON.stringify({
    pr: { node_id: 'PR_1', draft: false, base: { ref: 'main' }, head: { sha: 'abc' }, auto_merge: on ? {} : null,
      changed_files: pages.flat().length, ...pr },
    pages, fail, disableIgnored,
    rules: [{ type: 'deletion' }, { type: 'required_status_checks',
      parameters: { required_status_checks: required.map((context) => ({ context })) } }],
  }));
  const run = spawnSync('bash', ['-c', script], {
    encoding: 'utf8',
    env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, STATE, CALLS, REPO: 'o/r', NUMBER: '1', HEAD_SHA: 'abc',
      SCORED: scored, RESULT: result ?? JSON.stringify({ tier, auto_merge_eligible: eligible }) },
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
  test('switches auto-merge on for low-risk docs', () => assert.deepEqual(outcome(), ON));
  test('leaves it on when rescored low', () => {
    const { calls, autoMerge } = decide({ on: true });
    assert.ok(autoMerge);
    assert.ok(!calls.includes('enable') && !calls.includes('disable'));
  });
  test('reads every page of changed files', () => {
    const page = (name) => Array.from({ length: 100 }, (_, i) => ({ filename: `docs/${name}-${i}.md` }));
    assert.deepEqual(outcome({ pages: [page('a'), page('b')] }), ON);
    assert.deepEqual(outcome({ pages: [page('a'), [{ filename: 'contracts/x.aes' }]] }), OFF);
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
    'code the scorer called low': { files: [{ filename: 'docs/a.md' }, { filename: 'contracts/x.aes' }] },
    'a file renamed out of a protected path': { files: [{ filename: 'docs/a.md', previous_filename: 'AGENTS.md' }] },
    'a name that only looks like docs': { files: [{ filename: 'docs/../AGENTS.md' }] },
    'a name with a line break': { files: [{ filename: 'contracts/x.aes\ndocs/a.md' }] },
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
      assert.deepEqual(outcome(options), OFF);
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
    assert.match(run.output, /merge this by hand/);
  });
});

describe('pr-risk workflow', () => {
  const [score, decision] = workflow.slice(workflow.indexOf('\njobs:')).split('\n  pr-risk:\n');
  test('never checks out code', () => assert.doesNotMatch(workflow, /uses: actions\/checkout/));
  test('only the job without third-party code can write contents', () => {
    assert.match(score, /contents: read/);
    assert.doesNotMatch(score, /contents: write|^\s+merge-token:/m);
    assert.match(decision, /contents: write/);
    assert.doesNotMatch(decision, /uses:/);
  });
  test('both jobs run only for the owner\'s own branches, and the decision is never skipped for them', () => {
    for (const job of [score, decision]) {
      assert.match(job, /head\.repo\.full_name == github\.repository\n\s+&& github\.event\.pull_request\.user\.login == github\.repository_owner/);
    }
    assert.match(decision, /if: >-\n\s+always\(\)\n/);
    assert.doesNotMatch(workflow, /!github\.event\.pull_request\.draft/);
  });
});
