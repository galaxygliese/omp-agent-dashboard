import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";

/** Links leave the dashboard: new tab in a browser, the default browser from the macOS app. */
const components: Components = {
	a: ({ node: _node, ...props }) => <a {...props} target="_blank" rel="noreferrer" />,
};

/**
 * Renders agent-written Markdown (GitHub flavour: tables, task lists, strikethrough).
 * Raw HTML in the source is shown as text, never executed: agents can be steered by what they read.
 */
export function Markdown({ text }: { text: string }) {
	return (
		<div className="markdown">
			<ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
				{text}
			</ReactMarkdown>
		</div>
	);
}
