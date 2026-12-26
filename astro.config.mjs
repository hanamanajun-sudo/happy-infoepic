import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';
import rehypeSlug from 'rehype-slug';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// sitemap()의 filter는 astro:content 없이 동작하므로, noindex 글의 slug를
// frontmatter를 직접 읽어 미리 수집해둔다.
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const postsDir = path.join(__dirname, 'src/content/posts');
const postRaws = fs.readdirSync(postsDir)
  .filter((f) => f.endsWith('.md'))
  .map((f) => fs.readFileSync(path.join(postsDir, f), 'utf-8'));

const noindexSlugs = new Set(
  postRaws
    .filter((raw) => /^noindex:\s*true\s*$/m.test(raw))
    .map((raw) => raw.match(/^slug:\s*"?([^"\n]+)"?\s*$/m)?.[1])
    .filter(Boolean)
);

// 사이트맵 lastmod: 글 frontmatter의 updated(있으면) 또는 date를 쓴다.
const frontmatterOf = (raw) => raw.match(/^---\n([\s\S]*?)\n---/)?.[1] ?? '';
const lastmodBySlug = new Map(
  postRaws
    .map((raw) => frontmatterOf(raw))
    .map((front) => [
      front.match(/^slug:\s*"?([^"\n]+?)"?\s*$/m)?.[1],
      front.match(/^updated:\s*"?([^"\n]+?)"?\s*$/m)?.[1]
        ?? front.match(/^date:\s*"?([^"\n]+?)"?\s*$/m)?.[1],
    ])
    .filter(([slug, iso]) => slug && iso && !Number.isNaN(Date.parse(iso)))
);

// 본문 제목 단계를 문서 순서대로 다시 매긴다 — H1은 레이아웃의 글 제목이므로
// 본문의 첫 제목은 H2, 하위 제목은 한 단계씩만 내려가게 한다.
// (최근 자동발행 글은 h2 없이 <h3>부터 시작해 H1→H3로 건너뛰고,
//  오래된 글 일부는 h2 아래에 h3 없이 h4가 붙는다)
// Astro는 사용자 rehype 플러그인을 rehype-raw보다 먼저 실행하므로 마크다운 안의
// 원문 HTML은 아직 raw 노드(문자열) 상태다 — element·raw 노드 둘 다 처리한다.
// 단계가 바뀐 제목에는 data-promoted-heading="원래단계"를 붙여,
// global.css에서 원래 단계의 모양을 그대로 유지한다.
function rehypeNormalizeHeadingLevels() {
  const TAG_RE = /<h([1-6])\b([^>]*)>|<\/h([1-6])\s*>/gi;

  return (tree) => {
    const stack = [];   // 문서 순서대로 쌓인 원래 단계 → 출력 단계
    const openOut = []; // raw 노드에서 연 제목 태그의 출력 단계

    const assign = (orig) => {
      while (stack.length && stack[stack.length - 1].orig >= orig) stack.pop();
      const out = stack.length === 0 ? 2 : Math.min(stack[stack.length - 1].out + 1, 6);
      stack.push({ orig, out });
      return out;
    };

    const walk = (node) => {
      if (node.type === 'element' && /^h[1-6]$/.test(node.tagName)) {
        const orig = Number(node.tagName[1]);
        const out = assign(orig);
        if (out !== orig) {
          node.tagName = `h${out}`;
          node.properties = node.properties || {};
          node.properties['data-promoted-heading'] = String(orig);
        }
      } else if (node.type === 'raw' && typeof node.value === 'string' && /<h[1-6]\b/i.test(node.value)) {
        node.value = node.value.replace(TAG_RE, (full, openLvl, attrs, closeLvl) => {
          if (openLvl) {
            const orig = Number(openLvl);
            const out = assign(orig);
            openOut.push(out);
            if (out === orig) return full;
            return `<h${out}${attrs} data-promoted-heading="${orig}">`;
          }
          const out = openOut.pop();
          return out === undefined ? full : `</h${out}>`;
        });
      }
      if (node.children) node.children.forEach(walk);
    };
    walk(tree);
  };
}

export default defineConfig({
  site: 'https://happy.infoepic.com',
  trailingSlash: 'always',
  integrations: [
    sitemap({
      filter: (page) => {
        // 숫자ID 전용 리다이렉트 스텁(/127/ 등, [id].astro)은 실콘텐츠 없이
        // /entry/{slug}/로 meta-refresh만 하므로 사이트맵에서 제외
        if (/^https:\/\/happy\.infoepic\.com\/\d+\/$/.test(page)) return false;
        // noindex 처리된 글도 사이트맵에서 제외
        const m = page.match(/^https:\/\/happy\.infoepic\.com\/entry\/([^/]+)\/$/);
        if (m && noindexSlugs.has(decodeURIComponent(m[1]))) return false;
        return true;
      },
      serialize(item) {
        const m = item.url.match(/^https:\/\/happy\.infoepic\.com\/entry\/([^/]+)\/$/);
        const lastmod = m && lastmodBySlug.get(decodeURIComponent(m[1]));
        if (lastmod) item.lastmod = new Date(lastmod).toISOString();
        return item;
      },
    }),
  ],
  output: 'static',
  markdown: {
    rehypePlugins: [rehypeNormalizeHeadingLevels, rehypeSlug],
  },
});
