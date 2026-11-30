import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, unlink } from 'node:fs/promises';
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

test('skills: provider discovers 4 bundled skills and supports custom override + invalidation', async () => {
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
    assert.deepEqual(names, ['feishu-avatar', 'feishu-docs', 'feishu-im-reply', 'feishu-workspace-ops']);
    assert.ok(bundledList.every((s) => s.rank === BUNDLED_RANK && s.source === 'bundled'));

    const imDef = await bundledEntry.provider.get(bundledList.find((s) => s.name === 'feishu-im-reply'), {});
    const imMarkdown = await readFile(imDef.path, 'utf8');
    assert.equal(imDef.content, parseSkillMarkdown(imMarkdown).body);
    assert.equal(imDef.resourceBase.kind, 'directory');

    // 2. Custom skill overrides bundled `feishu-im-reply` at rank 350 and triggers invalidate()
    await manager.saveCustom('feishu-im-reply', '---\nname: feishu-im-reply\ndescription: Custom IM override\n---\n\nCustom body');
    await manager.saveCustom('feishu-oncall', '---\nname: feishu-oncall\ndescription: On-call triage\n---\n\nRunbook');
    assert.ok(invalidateCount >= 2);

    const customList = await customEntry.provider.list({});
    assert.deepEqual(customList.map((s) => s.name), ['feishu-im-reply', 'feishu-oncall']);
    assert.ok(customList.every((s) => s.rank === CUSTOM_RANK && s.source === 'custom'));

    const allSummary = await manager.listAll();
    const bundledIm = allSummary.bundled.find((s) => s.name === 'feishu-im-reply');
    assert.equal(bundledIm.overridden, true);

    const rawPreferred = await manager.readRaw('feishu-im-reply');
    assert.equal(rawPreferred.source, 'custom');
    assert.ok(rawPreferred.content.includes('Custom body'));

    const ref = 'references/template-progress-summary.md';
    const refPath = join(customDir, 'feishu-im-reply', ref);
    const bundled = await manager.readRaw('feishu-im-reply', { prefer: 'bundled' });
    assert.equal(await readFile(refPath, 'utf8'), bundled.references.find((entry) => entry.file === ref).content);
    await manager.saveCustom('feishu-im-reply', 'Custom template', { file: ref });
    await unlink(join(customDir, 'feishu-im-reply', 'references/card-2.0.md'));
    await manager.saveCustom('feishu-im-reply', undefined, { derive: true });
    assert.equal(await readFile(refPath, 'utf8'), 'Custom template');
    assert.equal(await readFile(join(customDir, 'feishu-im-reply', 'references/card-2.0.md'), 'utf8'),
      bundled.references.find((entry) => entry.file === 'references/card-2.0.md').content);
    assert.equal((await manager.readRaw('feishu-im-reply')).content, rawPreferred.content);
    await assert.rejects(() => manager.saveCustom('feishu-im-reply', 'invalid', { file: '../SKILL.md' }), /Invalid skill file path/);
    const newFiles = ['references/faq.md', 'examples/nested/demo.txt', 'scripts/example.js'];
    for (const file of newFiles) {
      await manager.saveCustom('feishu-oncall', '', { file, create: true });
      await manager.saveCustom('feishu-oncall', 'example', { file });
    }
    const customDoc = await manager.readRaw('feishu-oncall');
    assert.deepEqual(customDoc.files, newFiles.sort().map((file) => ({ file, content: 'example' })));
    await assert.rejects(
      () => manager.saveCustom('feishu-oncall', '', { file: 'references/faq.md', create: true }),
      { code: 'EEXIST' },
    );
    await manager.deleteCustomFile('feishu-oncall', 'examples/nested/demo.txt');
    assert.ok(!(await manager.readRaw('feishu-oncall')).files.some(({ file }) => file === 'examples/nested/demo.txt'));
    await assert.rejects(() => readFile(join(customDir, 'feishu-oncall', 'examples')), { code: 'ENOENT' });

    await manager.deleteCustomFile('feishu-im-reply', ref);
    await manager.saveCustom('feishu-im-reply', rawPreferred.content);
    assert.ok(!(await manager.readRaw('feishu-im-reply')).files.some(({ file }) => file === ref));
    assert.ok((await manager.readRaw('feishu-im-reply', { prefer: 'bundled' })).files.some(({ file }) => file === ref));
    // No hidden tombstone directory, and re-creating a previously deleted bundled file works cleanly
    await assert.rejects(() => readFile(join(customDir, 'feishu-im-reply', '.deleted-files')), { code: 'ENOENT' });
    await manager.saveCustom('feishu-im-reply', 'Reborn template', { file: ref, create: true });
    assert.equal(await readFile(refPath, 'utf8'), 'Reborn template');
    await assert.rejects(() => manager.deleteCustomFile('feishu-im-reply', 'SKILL.md'), /Invalid skill file path/);

    // 3. Delete custom override restores default & rejects invalid names
    await manager.deleteCustom('feishu-im-reply');
    assert.equal((await manager.readRaw('feishu-im-reply')).source, 'bundled');
    await assert.rejects(() => manager.saveCustom('Bad_Name!', 'x'), /Invalid skill name/);
  } finally {
    dispose();
    await rm(customDir, { recursive: true, force: true });
  }
});
