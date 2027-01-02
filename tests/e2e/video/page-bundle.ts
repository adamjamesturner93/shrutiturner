import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import tailwindcss from "@tailwindcss/postcss";

const require = createRequire(import.meta.url);
const viteRequire = createRequire(require.resolve("vitest/package.json"));
const bundlerRequire = createRequire(viteRequire.resolve("vite/package.json"));
const postcss = bundlerRequire("postcss") as (plugins: unknown[]) => {
  process: (css: string, options: { from: string }) => Promise<{ css: string }>;
};
const { build } = bundlerRequire("esbuild") as {
  build: (options: Record<string, unknown>) => Promise<{ outputFiles: { text: string }[] }>;
};

const mocks: Record<string, string> = {
  "@daily-co/daily-js": "export default window.DailyIframe;",
  "next/link":
    "import React from 'react'; export default ({children,href,...rest})=><a href={href} {...rest}>{children}</a>;",
  "next/navigation": "export const useRouter=()=>window.testRouter;",
  "@/components/dashboard-layout": "export const DashboardLayout=({children})=>children;",
  "auth-context": "export const useAuth=()=>({user:window.testUser});",
};

/** Bundles real components from this site for a page without a server. */
export async function bundlePage(contents: string) {
  const bundle = await build({
    stdin: {
      contents,
      resolveDir: process.cwd(),
      loader: "tsx",
    },
    bundle: true,
    write: false,
    format: "iife",
    jsx: "automatic",
    define: { "process.env.NODE_ENV": '"test"' },
    plugins: [
      {
        name: "stand-ins",
        setup(plugin: {
          onResolve: (o: { filter: RegExp }, h: (a: { path: string }) => object) => void;
          onLoad: (
            o: { filter: RegExp; namespace: string },
            h: (a: { path: string }) => object
          ) => void;
        }) {
          plugin.onResolve(
            {
              filter:
                /^(@daily-co\/daily-js|next\/(link|navigation)|@\/components\/dashboard-layout)$|auth-context$/,
            },
            ({ path: name }) => ({
              path: name.endsWith("auth-context") ? "auth-context" : name,
              namespace: "stand-in",
            })
          );
          plugin.onLoad({ filter: /.*/, namespace: "stand-in" }, ({ path: name }) => ({
            contents: mocks[name],
            loader: "tsx",
            resolveDir: process.cwd(),
          }));
        },
      },
    ],
  });
  const css = (
    await postcss([tailwindcss()]).process(readFileSync("src/styles/index.css", "utf8"), {
      from: path.resolve("src/styles/index.css"),
    })
  ).css;
  return { script: bundle.outputFiles[0].text, css };
}
