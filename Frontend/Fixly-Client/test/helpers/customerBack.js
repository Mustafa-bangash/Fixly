import { readFile } from 'node:fs/promises';
import { transformWithOxc } from 'vite';

const source = await readFile(new URL('../../src/components/common/CustomerBack.jsx', import.meta.url), 'utf8');
const { code } = await transformWithOxc(source.replace("import { Link } from 'react-router-dom';", "const Link = 'a';"),
  'CustomerBack.jsx', { jsx: { runtime: 'automatic' } });
export const backModule = 'data:text/javascript,' + encodeURIComponent(code.replace(/from (["'])react\/jsx-runtime\1/g,
  `from ${JSON.stringify(import.meta.resolve('react/jsx-runtime'))}`));

const { default: CustomerBack } = await import(backModule);
export function renderBack(node) {
  if (Array.isArray(node)) return node.map(renderBack);
  if (!node?.props) return node;
  if (node.type === CustomerBack) return CustomerBack(node.props);
  return { ...node, props: { ...node.props, children: renderBack(node.props.children) } };
}
