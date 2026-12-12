import test from 'node:test';
import assert from 'node:assert/strict';
import { anchoredPosition } from '../src/client/anchored-position.mjs';
import { loadHostModule } from '../src/host-component.mjs';

// 4fd1df92. Even a visual viewport narrower than twice the preferred
// margin must contain the visible part of the portal after zoom or pan.
test('overlay bounds always lie inside the visual viewport and prefer a fitting side', () => {
  for (const side of ['top', 'bottom']) for (const width of [0, 1, 23, 24, 51, 1300.5]) {
    for (const height of [2, 13.5, 24, 81, 736]) for (const offset of [-16, 0, 72.25]) {
      const viewport = { width, height, offsetLeft: offset, offsetTop: -offset };
      for (const top of [-100, 13, 200, 1100]) for (const size of [0, 30.5, 156, 1760]) {
        const anchor = { top, bottom: top + 12, right: top + 28 };
        const panel = { width: size * 2, height: size };
        const { left, top: y, maxHeight, maxWidth } = anchoredPosition(anchor, panel, viewport, side);
        assert(left >= offset && y >= -offset && maxWidth >= 0 && maxHeight >= 0);
        assert(left + Math.min(maxWidth, panel.width) <= width + offset);
        assert(y + Math.min(maxHeight, panel.height) <= height - offset);
        if (side === 'top' && top - 8 - size >= 12 - offset && top <= height - offset - 12) assert.equal(y, top - 8 - size);
        if (side === 'bottom' && top >= 12 - offset && top + 20 + size <= height - offset - 12) assert.equal(y, top + 20);
      }
    }
  }
});

// 9f953da5, 1dfa1d05. Dynamic imports belong to the owning Loader and a
// transient failure may be retried without recreating the eager dependencies.
test('host factory imports remain lazy across failures, entry orders and SDK versions', async () => {
  for (const n of [0, 1, 2, 7]) for (const before of [true, false]) for (const kind of ['workflow-ptc', 'tool-workflow', 'subagent-spawn-in-process']) {
    const calls = [], identity = Symbol('sdk');
    let retries = n;
    const entry = { options: { name: '@deepseek-ai/dsh-' + kind }, parent: { tree: {
      import(name) {
        calls.push(name);
        if (name === 'native' && retries-- > 0) throw Error('temporarily unavailable');
        return { identity };
      },
    } } };
    const noise = { options: { name: '@deepseek-ai/dsh-other' } };
    const ctx = { loader: { entries: () => before ? [entry, noise] : [noise, entry] } };
    const { sdk, dynamic } = await loadHostModule(ctx, kind, (require, load) => ({
      sdk: require('sdk').identity, dynamic: () => load('native'),
    }), ['sdk', 'node:path']);
    assert.equal(sdk, identity);
    assert.deepEqual(calls, ['sdk']);
    for (let i = 0; i < n; i++) await assert.rejects(dynamic(), /temporarily unavailable/);
    assert.equal((await dynamic()).identity, identity);
    assert.deepEqual(calls, ['sdk', ...Array(n + 1).fill('native')]);
  }
});
