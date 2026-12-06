/** In-memory GitHub gist API for the sync tests: one account, any number of tokens. */
export interface FakeCall { method: string; path: string; body?: { files?: Record<string, { content: string } | null> } }

export class FakeSyncGitHub {
  login = 'octo';
  tokens = new Set<string>();
  gists = new Map<string, { id: string; public: boolean; description: string; created_at: string; files: Record<string, { content: string }> }>();
  calls: FakeCall[] = [];
  /** Statuses to answer the next requests with, then back to normal. */
  failWith: number[] = [];
  private serial = 0;

  add(description: string, files: Record<string, { content: string }> = {}, isPublic = false): string {
    const id = (++this.serial).toString(16).padStart(32, '0');
    this.gists.set(id, { id, public: isPublic, description, created_at: new Date(Date.UTC(2026, 0, 1, 0, 0, this.serial)).toISOString(), files });
    return id;
  }

  patches = () => this.calls.filter(call => call.method === 'PATCH');

  fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
    const method = init?.method ?? 'GET';
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    this.calls.push({ method, path: url.pathname, body });
    const token = new Headers(init?.headers).get('authorization')?.replace('Bearer ', '');
    if (!token || !this.tokens.has(token)) return Response.json({}, { status: 401 });
    const failure = this.failWith.shift();
    if (failure) return Response.json({}, { status: failure });
    if (url.pathname === '/user') return Response.json({ login: this.login });
    if (url.pathname === '/gists' && method === 'POST') {
      const id = this.add(body.description, body.files, body.public);
      return Response.json({ id }, { status: 201 });
    }
    if (url.pathname === '/gists') {
      const page = Number(url.searchParams.get('page') ?? 1);
      const all = [...this.gists.values()].reverse();
      return Response.json(all.slice((page - 1) * 100, page * 100).map(({ files: _files, ...rest }) => rest));
    }
    const gist = this.gists.get(url.pathname.split('/')[2]!);
    if (!gist) return Response.json({}, { status: 404 });
    if (method === 'DELETE') { this.gists.delete(gist.id); return new Response(null, { status: 204 }); }
    if (method === 'PATCH') {
      for (const [name, file] of Object.entries(body.files as Record<string, { content: string } | null>)) {
        if (file === null) delete gist.files[name];
        else gist.files[name] = file;
      }
    }
    return Response.json({ id: gist.id, files: gist.files });
  };
}
