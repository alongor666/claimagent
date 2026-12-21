import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { describe, it } from "vitest";

const rootDir = path.resolve(import.meta.dirname, "..");
const tokensCss = fs.readFileSync(path.join(rootDir, "web/core/design-tokens.css"), "utf8");

function extractVarBlock(css, selectorPattern) {
  const match = css.match(selectorPattern);
  assert.ok(match, `missing CSS block for ${selectorPattern}`);
  const vars = {};
  for (const [, name, value] of match[1].matchAll(/(--ca-nav-[a-z0-9-]+)\s*:\s*([^;]+);/gi)) {
    vars[name] = value.trim();
  }
  return vars;
}

function parseHexRgb(hex) {
  assert.match(hex, /^#[0-9A-Fa-f]{6}$/, `expected opaque 6-digit hex color, got ${hex}`);
  return [
    parseInt(hex.slice(1, 3), 16) / 255,
    parseInt(hex.slice(3, 5), 16) / 255,
    parseInt(hex.slice(5, 7), 16) / 255,
  ];
}

function relativeLuminance(hex) {
  const [r, g, b] = parseHexRgb(hex).map(channel => (
    channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4
  ));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(fgHex, bgHex) {
  const l1 = relativeLuminance(fgHex);
  const l2 = relativeLuminance(bgHex);
  const bright = Math.max(l1, l2);
  const dark = Math.min(l1, l2);
  return (bright + 0.05) / (dark + 0.05);
}

const navSectionStart = tokensCss.indexOf("/* 总导航双模应用壳语义令牌");
const navSection = navSectionStart >= 0 ? tokensCss.slice(navSectionStart) : "";

const lightVars = extractVarBlock(navSection, /:root\s*\{([\s\S]*?)\}/);
const darkVars = extractVarBlock(navSection, /\.theme-dark,\s*\[data-theme="dark"\]\s*\{([\s\S]*?)\}/);

const SURFACE_KEYS = [
  "--ca-nav-bg-shell",
  "--ca-nav-bg-page",
  "--ca-nav-bg-card",
  "--ca-nav-bg-subtle",
  "--ca-nav-bg-active",
];

const TEXT_KEYS = [
  "--ca-nav-ink-primary",
  "--ca-nav-ink-secondary",
  "--ca-nav-ink-muted",
];

const CONTRAST_PAIRS = [
  ...SURFACE_KEYS.flatMap(bg => TEXT_KEYS.map(fg => [fg, bg])),
  ["--ca-nav-accent-ink", "--ca-nav-accent"],
  ["--ca-nav-accent-ink", "--ca-nav-accent-hover"],
  ["--ca-nav-accent", "--ca-nav-bg-card"],
  ["--ca-nav-accent", "--ca-nav-bg-page"],
  ["--ca-nav-accent", "--ca-nav-accent-soft"],
  ["--ca-nav-ok-ink", "--ca-nav-ok-bg"],
  ["--ca-nav-warn-ink", "--ca-nav-warn-bg"],
  ["--ca-nav-danger-ink", "--ca-nav-danger-bg"],
  ["--ca-nav-info-ink", "--ca-nav-info-bg"],
  ["--ca-nav-neutral-ink", "--ca-nav-neutral-bg"],
];

describe("design-tokens.css --ca-nav-* 明暗主题令牌与 WCAG AA 对比度", () => {
  it("保留既有 ADR 0036 令牌，且浅色与深色 --ca-nav-* 键集合完全一致", () => {
    assert.ok(navSectionStart > 0, "expected appended --ca-nav-* section");
    assert.ok(tokensCss.includes("--ca-bg-canvas: #F5F5F7;"));
    assert.ok(tokensCss.includes("--ca-accent-adjuster: #0071E3;"));
    assert.ok(tokensCss.includes(".theme-dark {"));

    const lightKeys = Object.keys(lightVars).sort();
    const darkKeys = Object.keys(darkVars).sort();
    assert.deepEqual(darkKeys, lightKeys);
    assert.ok(lightKeys.length >= 30);
  });

  it("仅使用零彩色中性阴影，不出现彩色 rgba 阴影", () => {
    for (const [themeName, vars] of [["light", lightVars], ["dark", darkVars]]) {
      for (const shadowKey of ["--ca-nav-shadow-card", "--ca-nav-shadow-drawer"]) {
        const val = vars[shadowKey];
        assert.ok(val, `${themeName} missing ${shadowKey}`);
        for (const [, r, g, b] of val.matchAll(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/gi)) {
          assert.equal(r, g, `${themeName} ${shadowKey} has colored shadow: ${val}`);
          assert.equal(g, b, `${themeName} ${shadowKey} has colored shadow: ${val}`);
        }
      }
    }
  });

  it("浅色主题全部正文/次级文本/强调按钮/徽章对背景对比度严格 >= 4.5:1", () => {
    for (const [fg, bg] of CONTRAST_PAIRS) {
      const ratio = contrastRatio(lightVars[fg], lightVars[bg]);
      assert.ok(
        ratio >= 4.5,
        `light contrast ${fg} (${lightVars[fg]}) on ${bg} (${lightVars[bg]}) = ${ratio.toFixed(2)}:1 < 4.5:1`,
      );
    }
  });

  it("深色主题全部正文/次级文本/强调按钮/徽章对背景对比度严格 >= 4.5:1", () => {
    for (const [fg, bg] of CONTRAST_PAIRS) {
      const ratio = contrastRatio(darkVars[fg], darkVars[bg]);
      assert.ok(
        ratio >= 4.5,
        `dark contrast ${fg} (${darkVars[fg]}) on ${bg} (${darkVars[bg]}) = ${ratio.toFixed(2)}:1 < 4.5:1`,
      );
    }
  });
});
