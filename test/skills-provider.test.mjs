import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

import { BUNDLED_RANK, CUSTOM_RANK, FeishuSkillManager, parseSkillMarkdown } from '../src/skills/provider.js';

test('skills: parseSkillMarkdown extracts frontmatter and strips header from body', () => {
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
});

test('skills: provider discovers 6 bundled skills and supports custom override + invalidation', async () => {
  const customDir = await mkdtemp(join(tmpdir(), 'feishu-im-skills-'));
  const manager = new FeishuSkillManager({ customDir });

  const providers = [];
  let invalidateCount = 0;
  const fakeRegistry = {
    registerProvider(factory) {
      const controller = new AbortController();
      const provider = factory({
        signal: controller.signal,
        invalidate() { invalidateCount += 1; },
      });
      providers.push({ provider, controller });
      return () => controller.abort();
    },
  };

  const dispose = manager.install(fakeRegistry);
  try {
    assert.equal(providers.length, 2);
    const [bundledEntry, customEntry] = providers;

    // 1. Bundled skills discovered at rank 600
    const bundledList = await bundledEntry.provider.list({});
    const names = bundledList.map((s) => s.name);
    assert.deepEqual(names, ['feishu-avatar-reply', 'feishu-docs-wiki', 'feishu-im', 'feishu-openapi-explorer', 'feishu-reply-style', 'feishu-shared']);
    assert.ok(bundledList.every((s) => s.rank === BUNDLED_RANK && s.source === 'bundled'));

    const imDef = await bundledEntry.provider.get(bundledList.find((s) => s.name === 'feishu-im'), {});
    assert.ok(imDef.content.includes('## 找目标与查上下文'));
    assert.equal(imDef.resourceBase.kind, 'directory');

    // 2. Custom skill overrides bundled `feishu-im` at rank 350 and triggers invalidate()
    await manager.saveCustom('feishu-im', '---\nname: feishu-im\ndescription: Custom IM override\n---\n\nCustom body');
    await manager.saveCustom('feishu-oncall', '---\nname: feishu-oncall\ndescription: On-call triage\n---\n\nRunbook');
    assert.ok(invalidateCount >= 2);

    const customList = await customEntry.provider.list({});
    assert.deepEqual(customList.map((s) => s.name), ['feishu-im', 'feishu-oncall']);
    assert.ok(customList.every((s) => s.rank === CUSTOM_RANK && s.source === 'custom'));

    const allSummary = await manager.listAll();
    const bundledIm = allSummary.bundled.find((s) => s.name === 'feishu-im');
    assert.equal(bundledIm.overridden, true);

    const rawPreferred = await manager.readRaw('feishu-im');
    assert.equal(rawPreferred.source, 'custom');
    assert.ok(rawPreferred.content.includes('Custom body'));

    // 3. Delete custom override restores default & rejects invalid names
    await manager.deleteCustom('feishu-im');
    assert.equal((await manager.readRaw('feishu-im')).source, 'bundled');
    await assert.rejects(() => manager.saveCustom('Bad_Name!', 'x'), /Invalid skill name/);
  } finally {
    dispose();
    await rm(customDir, { recursive: true, force: true });
  }
});
