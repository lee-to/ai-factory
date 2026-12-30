#!/usr/bin/env node
// Validates every skills/*/tests/**/*.yaml scenario (excluding fixtures/ and _replay/)
// against @cutcode/ai-tester's loadScenarioFile schema and verifies `skill` matches its directory.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadScenarioFile } from '@cutcode/ai-tester/dist/scenario/loader.js';
import { compilePattern } from '@cutcode/ai-tester/dist/util/regex.js';

const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SKILLS_DIR = path.join(ROOT_DIR, 'skills');

function collectYamlFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'fixtures' || entry.name === '_replay') continue;
      collectYamlFiles(full, out);
    } else if (entry.isFile() && /\.ya?ml$/i.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

const files = [];
for (const entry of fs.readdirSync(SKILLS_DIR, { withFileTypes: true })) {
  if (!entry.isDirectory()) continue;
  const testsDir = path.join(SKILLS_DIR, entry.name, 'tests');
  if (!fs.existsSync(testsDir)) continue;
  for (const yamlPath of collectYamlFiles(testsDir)) {
    files.push({ skillDir: entry.name, yamlPath });
  }
}

files.sort((a, b) => a.yamlPath.localeCompare(b.yamlPath));
assert.ok(files.length > 0, 'Expected at least one skill scenario YAML file');

let failed = 0;
for (const { skillDir, yamlPath } of files) {
  const rel = path.relative(ROOT_DIR, yamlPath);
  try {
    const loaded = await loadScenarioFile(yamlPath);
    assert.equal(
      loaded.scenario.skill,
      skillDir,
      `scenario "skill" field (${loaded.scenario.skill}) must match directory (${skillDir})`,
    );
    for (const assertion of loaded.scenario.assertions) {
      if (assertion.type === 'output_contains') {
        compilePattern(assertion.pattern);
      }
    }
  } catch (err) {
    failed += 1;
    console.error(`FAIL ${rel}: ${err.message}`);
  }
}

if (failed > 0) {
  console.error(`Skill scenario schema validation failed: ${failed}/${files.length} file(s) invalid.`);
  process.exit(1);
}

console.log(`Skill scenario schema validation passed (${files.length} scenario file(s)).`);
