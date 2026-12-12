import test from 'node:test';
import assert from 'node:assert/strict';
import { WorkflowBudget, workflowTokenTarget } from '../src/budget.mjs';
import { workflowJobs, liveWorkflowData } from '../src/client/workflow-status.mjs';

const human = (id, value) => ({ id, source: { kind: 'user' }, content: [{ type: 'text', text: value }] });
const session = (id, parentSession) => ({ id, header: parentSession ? { origin: 'subagent', parentSession } : {} });
const output = (seq, count, turn = 1, step = 1) => ({ type: 'assistant/attempt', seq, data: {
  turn, step, usage: count == null ? undefined : { measurement: 'reported', outputTokens: count }, stream: [],
} });
function memory() {
  const states = new Map();
  return { states, peek: id => states.get(id), state(id) {
    if (!states.has(id)) states.set(id, { id });
    return states.get(id);
  }, save: state => states.set(state.id, state) };
}

test('human target suffixes denote exact whole tokens even at decimal boundaries', () => {
  for (const [unit, zeros] of [['K', 3], ['m', 6], ['', 0]]) {
    for (const value of [1, 7, 999, 1001, 1007, 1001000, 9999999, Number.MAX_SAFE_INTEGER]) {
      const digits = String(value).padStart(zeros + 1, '0'), end = digits.length - zeros;
      const precise = digits.slice(0, end) + '.' + digits.slice(end) + '0';
      assert.equal(workflowTokenTarget([human('main', 'Do work +' + precise + unit)]), value);
      assert.equal(workflowTokenTarget([human('skip', '+' + precise + '1' + unit)]), undefined);
      assert.equal(workflowTokenTarget([{ ...human('tool', '+' + precise + unit), source: { kind: 'tool' } }]), undefined);
    }
  }
});

// b35b6734, bafcc6a0, b3a57e63. Compare durable receipts with a sum
// over completed attempts and the final cumulative reading of the live one.
// b3a57e63, b35b6734. Only persisted receipts can advance the watermark.
test('rejected writes can replay the exact same attempt without dropping tokens', () => {
  for (const child of [false, true]) for (const n of [0, 1, 17, 1004, null]) for (const seq of [1, 9, 123]) {
    const store = memory(), budget = new WorkflowBudget(store), root = session('owner');
    budget.admit(root, { turn: 1, step: 1, messages: [human('m', '+1k')] });
    const agent = child ? session('child', root.id) : root;
    if (child) budget.attach(agent, budget.capture(root).owner);
    const event = output(seq, n), save = store.save, before = budget.snapshot(root);
    store.save = () => { throw Error('fixture write failure'); };
    assert.throws(() => budget.observe(agent, event), /fixture write failure/);
    assert.deepEqual(budget.snapshot(root), before);
    store.save = save;
    budget.observe(agent, event);
    budget.observe(agent, event);
    assert.deepEqual(new WorkflowBudget(store).snapshot(root), { total: 1000, spent: n ?? 0, unmetered: Number(n == null) });
  }
});

test('receipt replacement, retries and duplicate deliveries conserve the turn budget across child handoffs', () => {
  for (let mask = 0; mask < 128; mask++) {
    const store = memory(), budget = new WorkflowBudget(store), root = session('root'), child = session('child', root.id);
    const start = turn => budget.admit(root, { turn, step: 1, messages: [human('m' + turn, '+1k')] });
    start(1);
    const captured = budget.capture(root);
    budget.attach(child, captured.owner);
    let seq = 0, completed = 0, unknown = 0;
    for (let i = 0; i < 6; i++) {
      const read = mask & (1 << i) ? i * 7 : null;
      const event = output(++seq, read);
      budget.observe(child, event);
      budget.observe(child, event);
      assert.deepEqual(captured.snapshot(), { total: 1000, spent: completed + (read ?? 0), unmetered: unknown + Number(read == null) });
      if (i === 2) start(2);
      if (i % 2 === (mask >> 6)) {
        budget.observe(child, { type: 'llm/retry-started', seq: ++seq, data: { turn: 1, step: 1 } });
        completed += read ?? 0; unknown += Number(read == null);
      }
    }
    assert.equal(budget.snapshot(root).spent, 0);
    assert.deepEqual(new WorkflowBudget(store).snapshot(child), captured.snapshot());
  }
});

// 6f51925b. A duplicate admission must not reopen or persist the pool.
test('duplicates and unchanged admissions never clone a historical budget tree', () => {
  const store = memory(), budget = new WorkflowBudget(store), root = session('main');
  const input = { turn: 1, step: 1, messages: [human('one', '+1k')] };
  budget.admit(root, input);
  budget.observe(root, output(3, 17));
  let clones = 0;
  const clone = budget.draft.bind(budget);
  budget.draft = id => { clones++; return clone(id); };
  for (let i = 0; i < 30; i++) {
    budget.observe(root, output(i % 4, i));
    budget.admit(root, input);
  }
  assert.equal(clones, 0);
  assert.deepEqual(budget.snapshot(root), { total: 1000, spent: 17, unmetered: 0 });
});

// 5fe22a4b, 5f909163. A run with the wrong owner can never keep a closed
// tool step alive. A real durable ending wins over a stale live job.
test('background status requires exact owner, kind, job ID and a nonterminal run', () => {
  for (let mask = 0; mask < 32; mask++) {
    const event = { type: 'tool-workflow/run-start', seq: 1, data: { runId: 'run', jobId: 'job' } };
    const end = { type: 'tool-workflow/run-end', seq: 2, data: { runId: 'run' } };
    const runs = workflowJobs([event, ...(mask & 8 ? [end] : [])]);
    const job = { id: mask & 1 ? 'wrong' : 'job', kind: mask & 2 ? 'other' : 'workflow', owner: mask & 4 ? 'other' : 'owner',
      status: mask & 16 ? 'stopping' : 'running' };
    const node = { id: 'run', data: { status: 'interrupted', phases: [{ members: [{ status: 'completed' }, { status: 'interrupted' }] }] } };
    const value = liveWorkflowData(node, runs, [job], 'owner');
    assert.equal(value.status, mask & 15 ? 'interrupted' : job.status);
    assert.equal(value.phases[0].members[0].status, 'completed');
    assert.equal(node.data.phases[0].members[1].status, 'interrupted');
  }
});
