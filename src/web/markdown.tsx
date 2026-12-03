import "katex/dist/katex.min.css";
import ReactMarkdown, { type Components } from "react-markdown";
import rehypeKatex from "rehype-katex";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";

/** Links leave the dashboard: new tab in a browser, the default browser from the macOS app. */
const components: Components = {
	a: ({ node: _node, ...props }) => <a {...props} target="_blank" rel="noreferrer" />,
};

const remarkPlugins = [remarkGfm, remarkMath];
// Unicode (e.g. Japanese) inside math is fine to render; KaTeX would otherwise warn on every one.
const rehypePlugins: [[typeof rehypeKatex, { strict: "ignore" }]] = [[rehypeKatex, { strict: "ignore" }]];

/** Fenced blocks and inline code spans, which must reach the parser untouched. */
const CODE = /(```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]*`)/;

/**
 * remark-math only knows `$…$` and `$$` fences on lines of their own, but agents also write LaTeX's `\(…\)` / `\[…\]`
 * and display formulas that open with `$$` at a line start and close with `$$` at a later line end. A fence-less
 * opening line would swallow the rest of the document, so rewrite those to fenced blocks, outside code.
 */
function normalizeMath(text: string): string {
	if (!text.includes("$") && !text.includes("\\(") && !text.includes("\\[")) return text;
	return text
		.split(CODE)
		.map((part, i) =>
			i % 2
				? part
				: part
						.replace(/^([ \t]*)\$\$([^$]+?)\$\$[ \t]*$/gm, (_, ind: string, tex: string) => `${ind}$$\n${ind}${tex.trim()}\n${ind}$$`)
						.replace(/\\\[([\s\S]+?)\\\]/g, (_, tex: string) => `\n$$\n${tex.trim()}\n$$\n`)
						.replace(/\\\(([\s\S]+?)\\\)/g, (_, tex: string) => `$${tex.trim()}$`),
		)
		.join("");
}

/**
 * Renders agent-written Markdown (GitHub flavour: tables, task lists, strikethrough) with KaTeX math.
 * Raw HTML in the source is shown as text, never executed: agents can be steered by what they read.
 */
export function Markdown({ text }: { text: string }) {
	return (
		<div className="markdown">
			<ReactMarkdown remarkPlugins={remarkPlugins} rehypePlugins={rehypePlugins} components={components}>
				{normalizeMath(text)}
			</ReactMarkdown>
		</div>
	);
}
