/**
 * No chart library (u5-face, performance-design §2: "text-first, PF7").
 *
 * The 3-second budget is a client-bundle property, so it gets a check that can
 * fail: nothing installed, and nothing imported, from a charting package. The
 * figures on this dashboard are strings in the DOM; a plotting library would add
 * hundreds of kilobytes to draw what four rows of text already say.
 *
 * The browser suite asserts the same thing against what the page actually loads
 * (`dashboard.spec.ts`), so an import reaching the client is caught there too.
 */

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/** Every package a dashboard like this reaches for, by the name it installs under. */
const CHART_PACKAGES = [
  'recharts',
  'chart.js',
  'react-chartjs-2',
  'echarts',
  'echarts-for-react',
  'highcharts',
  'highcharts-react-official',
  'apexcharts',
  'react-apexcharts',
  'plotly.js',
  'react-plotly.js',
  'd3',
  'victory',
  'nivo',
  '@nivo/core',
  'visx',
  '@visx/shape',
  'uplot',
  'lightweight-charts',
  'frappe-charts',
  'billboard.js',
  'chartist',
  'react-sparklines',
];

function read(path: string): string {
  return readFileSync(join(process.cwd(), path), 'utf8');
}

function sourceFiles(dir: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) {
      found.push(...sourceFiles(path));
      continue;
    }
    if (path.endsWith('.ts') || path.endsWith('.tsx')) found.push(path);
  }
  return found;
}

describe('the client bundle', () => {
  it('installs no charting package', () => {
    const manifest = JSON.parse(read('package.json')) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    const installed = Object.keys({ ...manifest.dependencies, ...manifest.devDependencies });

    const charting = installed.filter((name) => CHART_PACKAGES.includes(name) || name.startsWith('@nivo/'));
    expect(charting).toEqual([]);
  });

  it('imports no charting package anywhere in the app or its components', () => {
    const offenders: { file: string; name: string }[] = [];
    for (const file of sourceFiles(join(process.cwd(), 'src'))) {
      const text = readFileSync(file, 'utf8');
      for (const name of CHART_PACKAGES) {
        const patterns = [`from '${name}'`, `from "${name}"`, `from '${name}/`, `from "${name}/`, `require('${name}')`];
        if (patterns.some((pattern) => text.includes(pattern))) offenders.push({ file, name });
      }
    }
    expect(offenders).toEqual([]);
  });

  it('draws its figures as text, not as canvas or svg charts', () => {
    const blocks = read('src/app/blocks.tsx');
    expect(blocks).not.toContain('<canvas');
    expect(blocks).not.toContain('<svg');
  });
});
