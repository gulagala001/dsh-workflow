import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './fixtures/settlement.mjs';

// 830afb5d, 68108279. Inject the same failure at each possible frontier.
test('only a durable prefix is reusable after a journal write fails', async t => {
  for (const size of [1, 2, 4, 7]) {
    const prompts = Array.from({ length: size }, (_, i) => 'step-' + i);
    const body = 'return [' + prompts.map(p => 'await agent(' + JSON.stringify(p) + ')').join(',') + '];';
    for (let journalAt = 1; journalAt <= size; journalAt++) {
      const f = await fixture(t, { fault: 'journal', journalAt, body });
      const failed = await f.run.result;
      assert.equal(failed.stopReason, 'error');
      assert.match(failed.error, /journal disk full/);
      assert.deepEqual(f.starts, prompts.slice(0, journalAt));
      const retry = f.rerun();
      try {
        const done = await retry.result;
        assert.equal(done.stopReason, 'completed', done.error);
        assert.deepEqual(done.value, prompts.map((_, i) => 'result-' + (i + 1 + Number(i + 1 >= journalAt))));
        assert.deepEqual(f.starts, [...prompts.slice(0, journalAt), ...prompts.slice(journalAt - 1)]);
        assert.deepEqual(f.disposed, f.starts.map((_, i) => i + 1));
      } finally { await retry.dispose(); }
    }
  }
});

test('a cleanup rejection retains the run lease even if the script catches it', async t => {
  for (const n of [1, 2, 3, 4]) for (const failure of [undefined, null, new Error('failed to stop')]) {
    const f = await fixture(t, {
      body: "for (let i = 0; i < 5; i++) { try { await agent('item-' + i); } catch {} } return 'done';",
      dispose: id => { if (id === n) throw failure; },
    });
    assert.equal((await f.run.result).stopReason, 'error');
    assert.equal(f.starts.length, n);
    assert.deepEqual(f.disposed, Array.from({ length: n }, (_, i) => i + 1));
    await assert.rejects(f.resume(), /owned/i);
  }
});
