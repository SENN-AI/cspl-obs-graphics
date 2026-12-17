import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const stylesCss = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
const appearanceCss = readFileSync(new URL('../src/director/appearance.css', import.meta.url), 'utf8');
const visualSystemDocUrl = new URL('../docs/design/CSPL_VISUAL_SYSTEM.md', import.meta.url);
const visualSystemDoc = readFileSync(visualSystemDocUrl, 'utf8');

const SPEC = 'CSPL_VISUAL_SYSTEM.md';
const EXPECTED_BROADCAST_PALETTE = {
  black: '#080808',
  deep: '#121212',
  muted: '#666666',
  white: '#f2f2f0',
  orange: '#ff5a00',
} as const;
const EXPECTED_SLASH_TILT = '-12deg';

function parseRootTokens(css: string): Record<string, string> {
  const rootBlock = css.match(/:root\s*\{([^}]*)\}/)?.[1] ?? '';
  const tokens: Record<string, string> = {};
  for (const match of rootBlock.matchAll(/--([\w-]+)\s*:\s*([^;]+);/g)) {
    tokens[match[1]] = match[2].trim();
  }
  return tokens;
}

function validateBroadcastVisualContract(css: string): string[] {
  const tokens = parseRootTokens(css);
  const errors: string[] = [];
  for (const [name, expected] of Object.entries(EXPECTED_BROADCAST_PALETTE)) {
    const actual = tokens[name];
    if (actual?.toLowerCase() !== expected) {
      errors.push(`--${name} 应为 ${expected}，实际为 ${actual ?? '缺失'}；请对齐 ${SPEC} 规范色板`);
    }
  }
  for (const selector of ['.slash-mark', '.bp-intro-slashes']) {
    const rule = css.match(new RegExp(`(?:^|\\n)\\${selector}\\s*\\{([^}]*)\\}`))?.[1] ?? '';
    if (!rule.includes(`skew(${EXPECTED_SLASH_TILT})`)) {
      errors.push(`${selector} 应使用 skew(${EXPECTED_SLASH_TILT})；请对齐 ${SPEC} 规范色板`);
    }
  }
  return errors;
}

function assertBroadcastVisualContract(css: string): void {
  const errors = validateBroadcastVisualContract(css);
  if (errors.length > 0) {
    throw new Error(`广播视觉 token 不符合规范：${errors.join('；')}`);
  }
}

describe('CSPL 广播视觉 token 契约', () => {
  it('将核心广播色板 token 对齐到 CSPL_VISUAL_SYSTEM.md 主色板', () => {
    const tokens = parseRootTokens(stylesCss);

    expect(tokens.black).toBe(EXPECTED_BROADCAST_PALETTE.black);
    expect(tokens.deep).toBe(EXPECTED_BROADCAST_PALETTE.deep);
    expect(tokens.muted).toBe(EXPECTED_BROADCAST_PALETTE.muted);
    expect(tokens.white).toBe(EXPECTED_BROADCAST_PALETTE.white);
    expect(tokens.orange).toBe(EXPECTED_BROADCAST_PALETTE.orange);
    expect(() => assertBroadcastVisualContract(stylesCss)).not.toThrow();
  });

  it('统一广播斜线符号的倾斜角度为规范要求的 12 度', () => {
    const slashMark = stylesCss.match(/(?:^|\n)\.slash-mark\s*\{([^}]*)\}/)?.[1] ?? '';
    const introSlashes = stylesCss.match(/(?:^|\n)\.bp-intro-slashes\s*\{([^}]*)\}/)?.[1] ?? '';

    expect(slashMark).toMatch(/transform:\s*skew\(-12deg\)/);
    expect(introSlashes).toMatch(/transform:\s*skew\(-12deg\)/);
  });

  it('声明桌面控制台三套外观由 appearance.css 独立维护且不复用播出色板', () => {
    expect(appearanceCss).toMatch(/The desktop palette stops at the controls\. Broadcast artwork owns its own colors\./);
    expect(appearanceCss).toMatch(/\.director\s*\{[\s\S]*?--ui-scheme:\s*light;/);
    expect(appearanceCss).toMatch(/\.director\[data-appearance=titanium\]\s*\{[\s\S]*?--ui-scheme:\s*dark;/);
    expect(appearanceCss).toMatch(/\.director\[data-appearance=jade\]\s*\{[\s\S]*?--ui-scheme:\s*dark;/);
    expect(appearanceCss).not.toMatch(/--(?:black|deep|muted|white|orange)\s*:/);
    expect(appearanceCss).not.toContain('var(--orange)');
  });

  it('文档作用域限定为播出画面与平面物料，并保留可解析的相对链接', () => {
    expect(visualSystemDoc).toContain('OBS 播出画面模板');
    expect(visualSystemDoc).toContain('平面视觉物料');
    expect(visualSystemDoc).toContain('src/director/appearance.css');
    expect(visualSystemDoc).toContain('brand.custom');

    const relativeLinks = Array.from(visualSystemDoc.matchAll(/\[[^\]]*\]\(([^)]+)\)/g))
      .map((match) => match[1].trim())
      .filter((target) => !/^(?:https?:|mailto:|#)/.test(target));
    for (const target of relativeLinks) {
      const [path] = target.split('#');
      expect(existsSync(new URL(path, visualSystemDocUrl))).toBe(true);
    }
  });

  it('被篡改的橙色值会报错并提示对齐 CSPL_VISUAL_SYSTEM.md 规范色板', () => {
    const tampered = stylesCss.replace(/--orange\s*:\s*#ff5a00/i, '--orange: #00ff00');

    expect(tampered).not.toBe(stylesCss);
    expect(() => assertBroadcastVisualContract(tampered)).toThrow(/CSPL_VISUAL_SYSTEM\.md/);
    expect(() => assertBroadcastVisualContract(tampered)).toThrow(/规范色板/);
  });

  it('退回旧色值或篡改斜线角度时同样报错', () => {
    const driftedColors = stylesCss
      .replace(/--deep\s*:\s*#121212/i, '--deep: #111')
      .replace(/--muted\s*:\s*#666666/i, '--muted: #777')
      .replace(/--white\s*:\s*#f2f2f0/i, '--white: #f1f1ee');
    const driftedTilt = stylesCss.replace(/skew\(-12deg\)/g, 'skew(-18deg)');

    expect(driftedColors).not.toBe(stylesCss);
    expect(driftedTilt).not.toBe(stylesCss);
    expect(validateBroadcastVisualContract(driftedColors).join(' ')).toMatch(/--deep/);
    expect(validateBroadcastVisualContract(driftedColors).join(' ')).toMatch(/--muted/);
    expect(validateBroadcastVisualContract(driftedColors).join(' ')).toMatch(/--white/);
    expect(() => assertBroadcastVisualContract(driftedTilt)).toThrow(/CSPL_VISUAL_SYSTEM\.md/);
  });
});
