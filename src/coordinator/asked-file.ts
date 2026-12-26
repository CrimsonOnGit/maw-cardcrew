// Understands the file that a chat asks for, however it writes the path.
import { badPath, fold, speller } from '../shared/paths.ts';

interface Known {
  /** The full path of the project on the PC of the chat. */
  root: string;
  /** The folder of the job, in the project. */
  folder: string;
  /** All files that are there or planned. */
  files: string[];
}

/** As the project spells it. A folder has a slash at its end. */
export function askedFile(asked: string, { root, folder, files }: Known): string {
  const slashes = (path: string): string => path.replaceAll('\\', '/');
  let path = slashes(asked.trim());
  for (const start of [slashes(root), folder]) {
    path = path.replace(/^(\.\/)+/, '');
    const front = start.replace(/\/*$/, '/');
    if (path.slice(0, front.length).toLowerCase() === front.toLowerCase()) path = path.slice(front.length);
  }
  if (!path || badPath(path)) return path;
  const spelled = speller(files)(path).replace(/\/+$/, ''),
    inside = fold(spelled) + '/';
  return /\/$/.test(path) || files.some((file) => fold(file).startsWith(inside)) ? `${spelled}/` : spelled;
}
