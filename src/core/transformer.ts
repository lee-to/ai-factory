import { DefaultTransformer } from './transformers/default.js';
import { KiloCodeTransformer } from './transformers/kilocode.js';
import { AntigravityTransformer } from './transformers/antigravity.js';
import { CodexTransformer } from './transformers/codex.js';
import { QwenTransformer } from './transformers/qwen.js';
import { ZCodeTransformer } from './transformers/zcode.js';
import { findFrontmatterRange } from '../utils/frontmatter.js';

export interface TransformResult {
  targetDir: string;
  targetName: string;
  content: string;
  flat: boolean;
}

export interface AgentTransformer {
  transform(skillName: string, content: string): TransformResult;
  transformReference?(skillName: string, content: string): string;
  postInstall?(projectDir: string): Promise<void>;
  // Refresh versioned runtime files on updates that skipped postInstall.
  refreshWithoutInstall?(projectDir: string): Promise<void>;
  // Runs after managed skill directories are removed, even when nothing is installed afterwards.
  postRemove?(projectDir: string, removedSkills: string[]): Promise<void>;
  // Rebuilds what a runtime derives from the installed skill set, such as ZCode command
  // stubs. Unlike postInstall it assumes no install just happened, so extension
  // composition can run it after success and after a rollback alike.
  reconcile?(projectDir: string): Promise<void>;
  getWelcomeMessage(): string[];
  getInvocationHint?(): string;
  cleanup?(projectDir: string, skillsDir: string): Promise<void>;
}

export interface AgentOnboarding {
  welcomeMessage: string[];
  invocationHint: string | null;
}

export interface SkillTargetRuntime {
  id: string;
  skillsDir: string;
  agentsDir?: string;
  configFiles?: string[];
  installedAgentFiles?: string[];
}

export const WORKFLOW_SKILLS = new Set([
  'aif',
  'aif-commit',
  'aif-explore',
  'aif-fix',
  'aif-implement',
  'aif-improve',
  'aif-plan',
  'aif-plan-overview',
  'aif-roadmap',
  'aif-roadmap-next',
  'aif-rules-check',
  'aif-skills-audit',
  'aif-verify',
  'aif-warmup',
]);

export function sanitizeName(name: string): string {
  return name.replace(/\./g, '-');
}

export function extractFrontmatterName(content: string): string | null {
  const range = findFrontmatterRange(content);
  if (!range) return null;
  const match = content.slice(range.yamlStart, range.yamlEnd).match(/^name:\s*(.+)$/m);
  return match ? match[1].trim() : null;
}

export function replaceFrontmatterName(content: string, newName: string): string {
  const range = findFrontmatterRange(content);
  if (!range) return content;
  const yaml = content.slice(range.yamlStart, range.yamlEnd);
  const replaced = yaml.replace(/^name:\s*.+$/m, () => `name: ${newName}`);
  return `${content.slice(0, range.yamlStart)}${replaced}${content.slice(range.yamlEnd)}`;
}

export function removeFrontmatter(content: string): string {
  const range = findFrontmatterRange(content);
  return range ? content.slice(range.bodyStart) : content;
}

const INVOCATION_PATTERN = /(^|[^A-Za-z0-9_.~\/}-])\/(aif(?:-[a-z0-9-]+)?)/g;

export function rewriteInvocationPrefix(
  content: string,
  mapInvocation: (invocation: string) => string,
): string {
  return content.replace(
    INVOCATION_PATTERN,
    (_match, prefix: string, invocation: string) => `${prefix}${mapInvocation(invocation)}`,
  );
}

export function rewriteReferenceInvocationPrefix(
  content: string,
  mapInvocation: (invocation: string) => string,
): string {
  // Gate JSON is a wire protocol: suggested_next.command stays canonical even
  // when surrounding human handoffs use a runtime-specific invocation prefix.
  const gates = /^(`{3,}|~{3,})aif-gate-result[ \t]*\r?\n[\s\S]*?(?:^\1[ \t]*(?=\r?$)|$(?![\s\S]))/gm;
  let output = '';
  let offset = 0;
  for (const match of content.matchAll(gates)) {
    output += rewriteInvocationPrefix(content.slice(offset, match.index), mapInvocation) + match[0];
    offset = match.index + match[0].length;
  }
  return output + rewriteInvocationPrefix(content.slice(offset), mapInvocation);
}

interface TransformerRegistration {
  create: () => AgentTransformer;
  identity: string;
}

const DEFAULT_TRANSFORMER_IDENTITY = 'default';

const registry: Record<string, TransformerRegistration> = {
  codex: {
    create: () => new CodexTransformer(),
    identity: 'codex',
  },
  'codex-app': {
    create: () => new CodexTransformer('Codex app'),
    identity: 'codex',
  },
  kilocode: {
    create: () => new KiloCodeTransformer(),
    identity: 'kilocode',
  },
  qwen: {
    create: () => new QwenTransformer(),
    identity: 'qwen',
  },
  antigravity: {
    create: () => new AntigravityTransformer(),
    identity: 'default',
  },
  zcode: {
    create: () => new ZCodeTransformer(),
    identity: 'zcode',
  },
};

export function getTransformer(agentId: string, targets: SkillTargetRuntime[] = []): AgentTransformer {
  if (agentId === 'universal' && resolveTransformerAgentId(agentId, targets) !== agentId) {
    return new CodexTransformer('Universal / Other (shared Codex skills)');
  }
  const registration = registry[agentId];
  return registration ? registration.create() : new DefaultTransformer();
}

export function getTransformerIdentity(agentId: string, targets: SkillTargetRuntime[] = []): string {
  return registry[resolveTransformerAgentId(agentId, targets)]?.identity ?? DEFAULT_TRANSFORMER_IDENTITY;
}

function normalizeSkillsDir(skillsDir: string): string {
  return skillsDir.replaceAll('\\', '/').replace(/\/+$/, '');
}

function resolveTransformerAgentId(agentId: string, targets: SkillTargetRuntime[]): string {
  const universal = targets.find(target => target.id === 'universal');
  // Universal is a fallback runtime: when sharing a Codex directory, use
  // the same content on every write, regardless of the selected agent order.
  if (agentId === 'universal' && universal && targets.some(target =>
    ['codex', 'codex-app'].includes(target.id)
    && normalizeSkillsDir(target.skillsDir) === normalizeSkillsDir(universal.skillsDir),
  )) {
    return 'codex';
  }
  return agentId;
}

export function assertCompatibleSkillTargets(targets: SkillTargetRuntime[]): void {
  const targetsByDir = new Map<string, SkillTargetRuntime[]>();

  for (const target of targets) {
    const normalizedDir = normalizeSkillsDir(target.skillsDir);
    targetsByDir.set(normalizedDir, [...(targetsByDir.get(normalizedDir) ?? []), target]);
  }

  for (const [skillsDir, groupedTargets] of targetsByDir) {
    const identities = new Map<string, string[]>();
    for (const target of groupedTargets) {
      const identity = getTransformerIdentity(target.id, targets);
      identities.set(identity, [...(identities.get(identity) ?? []), target.id]);
    }

    if (identities.size <= 1) {
      continue;
    }

    const runtimeIds = groupedTargets.map(target => target.id).join(', ');
    const transformerSummary = [...identities.entries()]
      .map(([identity, ids]) => `${identity}: ${ids.join(', ')}`)
      .join('; ');

    throw new Error(
      `Incompatible agent skill targets: ${runtimeIds} all write to "${skillsDir}" ` +
      `but use different skill transformers (${transformerSummary}). ` +
      'Select only one of these agents for this project or configure separate skills directories.',
    );
  }
}

export function getAgentOnboarding(agentId: string, targets: SkillTargetRuntime[] = []): AgentOnboarding {
  const transformer = getTransformer(agentId, targets);
  return {
    welcomeMessage: transformer.getWelcomeMessage(),
    invocationHint: transformer.getInvocationHint?.() ?? null,
  };
}

export async function cleanupAgentSetup(agentId: string, projectDir: string, skillsDir: string): Promise<void> {
  const transformer = getTransformer(agentId);
  await transformer.cleanup?.(projectDir, skillsDir);
}
