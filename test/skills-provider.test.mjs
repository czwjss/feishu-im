import test from 'node:test';
import assert from 'node:assert/strict';
import { access, readFile } from 'node:fs/promises';
import { join } from 'node:path';

import * as skillsProvider from '../src/skills/provider.js';
import {
  BUNDLED_RANK,
  BUNDLED_SKILLS_DIR,
  FeishuSkillManager,
  parseSkillMarkdown,
} from '../src/skills/provider.js';

test('skills: exposes bundled-only API and parses frontmatter cleanly', () => {
  assert.equal(BUNDLED_RANK, 600);
  assert.equal('CUSTOM_RANK' in skillsProvider, false);

  const { meta, body } = parseSkillMarkdown(`---
name: feishu-demo
description: "Demo skill"
disable-model-invocation: false
user-invocable: true
---

# Heading
Hello world
`);
  assert.equal(meta.name, 'feishu-demo');
  assert.equal(meta.description, 'Demo skill');
  assert.equal(meta['disable-model-invocation'], false);
  assert.equal(meta['user-invocable'], true);
  assert.equal(body, '# Heading\nHello world');

  assert.deepEqual(parseSkillMarkdown('  Plain body  '), { meta: {}, body: 'Plain body' });
});

test('skills: listBundled returns 3 bundled skills with reference directories', async () => {
  const manager = new FeishuSkillManager();
  assert.equal(manager.bundledDir, BUNDLED_SKILLS_DIR);

  const bundled = await manager.listBundled();
  assert.deepEqual(
    bundled.map((s) => s.name),
    ['feishu-docs', 'feishu-im-reply', 'feishu-workspace-ops'],
  );
  assert.ok(bundled.every((s) => (
    s.source === 'bundled'
    && s.provider === 'feishu-im:bundled'
    && s.rank === BUNDLED_RANK
    && s.resourceBase?.kind === 'directory'
  )));

  const imReply = bundled.find((s) => s.name === 'feishu-im-reply');
  await access(join(imReply.resourceBase.path, 'references', 'message-context.md'));
});

test('skills: install registers only feishu-im:bundled and returns a synchronous disposer', async () => {
  const manager = new FeishuSkillManager();
  assert.doesNotThrow(() => manager.install(null)());

  const providers = [];
  let disposed = 0;
  const fakeRegistry = {
    registerProvider(factory) {
      const controller = new AbortController();
      const provider = factory({ signal: controller.signal });
      providers.push({ provider, controller });
      return () => {
        disposed += 1;
        controller.abort();
      };
    },
  };

  const dispose = manager.install(fakeRegistry);
  try {
    assert.equal(providers.length, 1);
    const { provider } = providers[0];
    assert.equal(provider.name, 'feishu-im:bundled');

    const listed = await provider.list({});
    assert.deepEqual(
      listed.map((s) => s.name),
      ['feishu-docs', 'feishu-im-reply', 'feishu-workspace-ops'],
    );

    const imCandidate = listed.find((s) => s.name === 'feishu-im-reply');
    const imDef = await provider.get(imCandidate, {});
    const imMarkdown = await readFile(imDef.path, 'utf8');
    assert.equal(imDef.name, 'feishu-im-reply');
    assert.equal(imDef.source, 'bundled');
    assert.equal(imDef.provider, 'feishu-im:bundled');
    assert.equal(imDef.content, parseSkillMarkdown(imMarkdown).body);
    assert.deepEqual(imDef.resourceBase, imCandidate.resourceBase);
  } finally {
    dispose();
  }
  assert.equal(disposed, 1);
  assert.equal(providers[0].controller.signal.aborted, true);
});
