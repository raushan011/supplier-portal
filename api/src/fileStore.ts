import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { notFound } from './errors';
import type { Scope } from './scope';
import type { StoredFile } from './types';

/** Files live under <root>/<supplierId>/. User-supplied names are kept as metadata and never become a path. */
export class FileStore {
  private readonly root: string;
  constructor(root: string) { this.root = path.resolve(root); }

  async write(supplierId: string, fileId: string, bytes: Buffer) {
    const relative = path.join(supplierId, `${fileId}.xlsx`);
    await mkdir(path.join(this.root, supplierId), { recursive: true });
    await writeFile(path.join(this.root, relative), bytes, { flag: 'wx' });
    return { path: relative, size: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') };
  }

  /** Two checks: the scoped query must find the record, and its path must sit in the token's own folder. */
  async read(scope: Scope, fileId: string): Promise<{ file: StoredFile; bytes: Buffer }> {
    const file = await scope.get('files', { _id: fileId });
    const folder = path.join(this.root, scope.supplierId(file.supplierId)) + path.sep;
    const full = path.resolve(this.root, file.path);
    if (!full.startsWith(folder)) throw notFound('File');
    return { file, bytes: await readFile(full) };
  }
}
