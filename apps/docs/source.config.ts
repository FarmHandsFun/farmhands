import { defineConfig, defineDocs } from "fumadocs-mdx/config";

export const docs = defineDocs({ dir: "content/docs" });

type Node = { type: string; depth?: number; children?: Node[] };

/** A page's title is its only h1. Files pulled in with <include> (the skill opens with "# Farmhands") start one level
 *  down, so every page keeps a single h1. */
function remarkDemoteH1() {
  const walk = (n: Node) => {
    if (n.type === "heading" && n.depth === 1) n.depth = 2;
    n.children?.forEach(walk);
  };
  return walk;
}

export default defineConfig({
  mdxOptions: {
    remarkPlugins: (v) => [remarkDemoteH1, ...v],
    // code always sits on a Night Ink panel, so one dark theme serves both site themes
    rehypeCodeOptions: { themes: { light: "github-dark-dimmed", dark: "github-dark-dimmed" } },
  },
});
