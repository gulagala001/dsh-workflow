import * as fs from 'node:fs/promises';
import { createRequire, isBuiltin } from 'node:module';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createModule } from '../../lib/host/workflow-ptc.factory.mjs';
import dependencies from '../../lib/host/dependencies.json' with { type: 'json' };

const require = createRequire(import.meta.url);
const persistence = createRequire(require.resolve('@deepseek-ai/dsh-session-persistence-jsonl/package.json'));
export async function importHostModule(name) {
  let url = name;
  if (!isBuiltin(name)) {
    try { url = pathToFileURL(require.resolve(name)).href; }
    catch { url = pathToFileURL(persistence.resolve(name)).href; }
  }
  return import(url);
}
export const modules = new Map();
for (const name of dependencies['workflow-ptc']) {
  const value = await importHostModule(name);
  modules.set(name, ['koffi', '@deepseek-ai/schemastery'].includes(name) ? value.default : { ...value, __esModule: true });
}

export async function fixture(t, { fault, body = "await agent('one'); await agent('two'); return 'finished';", result, dispose, journalAt = 1, provider = 'spawn' } = {}) {
  const root = await fs.mkdtemp(join(tmpdir(), 'workflow-settlement-'));
  const events = [], starts = [], disposed = [];
  let failWrite = fault === 'journal';
  const fileSystem = { ...fs, async open(path, ...args) {
    const file = await fs.open(path, ...args);
    if (!String(path).endsWith('journal.jsonl')) return file;
    return new Proxy(file, { get(target, key) {
      if (key === 'writeFile') return async data => {
        if (failWrite && JSON.parse(data).type === 'result' && JSON.parse(data).seq === journalAt) {
          failWrite = false;
          throw Object.assign(new Error('journal disk full'), { code: 'ENOSPC' });
        }
        return target.writeFile(data);
      };
      const value = Reflect.get(target, key);
      return typeof value === 'function' ? value.bind(target) : value;
    } });
  } };
  const host = createModule(name => name === 'node:fs/promises' ? fileSystem : modules.get(name), importHostModule);
  const parent = { session: { id: 'parent', header: {}, requestHeader: () => ({ config: {} }) } };
  const runtime = {
    resolve: request => request,
    async run(request) {
      return { value: await host.runWorkflowGuest(request.bindings[0].functions) };
    },
  };
  const start = async request => {
    const id = starts.push(request.prompt[0].text);
    return { childId: `child-${id}`, result: result ? result(id) : Promise.resolve({ stopReason: 'completed', output: [{ type: 'text', text: `result-${id}` }] }),
      async dispose() {
        disposed.push(id);
        if (dispose) await dispose(id);
        if (fault === 'native') throw new Error(`native cleanup failed ${id}`);
      },
    };
  };
  const subagents = { startActivation: request => start(request), getProvider: () => ({ startWorkflow: async request => {
    const activation = await start(request);
    return { ...activation, quiesced: true };
  } }) };
  const ctx = { workingDirectory: { ensure: async () => root }, logger: { warn() {} } };
  const createRun = resumeFromRunId => new host.PtcWorkflowRun(ctx, subagents, runtime, randomUUID(), { name: 'settlement' }, parent,
    { meta: { name: 'settlement' }, body, limits: { maxConcurrentAgents: 2, maxTotalAgents: 8, maxItemsPerCall: 16, syncTimeoutMs: 1000 } },
    provider, { mode: 'danger-full-access' }, { phase() {}, log() {}, agentStart: info => events.push(['start', info.seq]), agentEnd: info => events.push(['end', info.seq, info.outcome]) }, undefined,
    { root, resumeFromRunId, loadWorkflow: async () => { throw new Error('unused'); } });
  const run = createRun();
  t.after(async () => { await run.dispose(); await fs.rm(root, { recursive: true, force: true }); });
  const resume = () => host.WorkflowJournal.create(root, 'parent', randomUUID(), { script: '', meta: {}, resumeFromRunId: run.id });
  return { root, host, run, starts, disposed, events, resume, rerun: () => createRun(run.id) };
}

