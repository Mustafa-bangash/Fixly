import { readFile } from 'node:fs/promises';
import { transformWithOxc } from 'vite';
const url = code => `data:text/javascript,${encodeURIComponent(code)}`;
export async function complaintLinkModule() {
  const source = (await readFile(new URL('../../src/components/complaints/ComplaintLink.jsx', import.meta.url), 'utf8'))
    .replace("'react-router-dom'", JSON.stringify(url("export const Link = 'a'; export const useLocation = () => ({});")))
    .replace("'../../utils/complaints.js'", JSON.stringify(import.meta.resolve('../../src/utils/complaints.js')));
  const { code } = await transformWithOxc(source, 'ComplaintLink.jsx', { jsx: { runtime: 'automatic' } });
  return url(code.replace(/from (["'])react\/jsx-runtime\1/g, `from ${JSON.stringify(import.meta.resolve('react/jsx-runtime'))}`));
}
