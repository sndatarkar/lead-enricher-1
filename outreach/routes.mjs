// outreach/routes.mjs — /api/outreach/*. The caller has already checked the login and role.
const json = (res, code, o) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(o)); return true; };

export function makeRoutes({ auth, secrets, readBody }) {
  return async function outreach(req, res, url, user) {
    const p = url.pathname.slice('/api/outreach'.length), at = `${req.method} ${p}`;
    const body = async () => JSON.parse((await readBody(req)) || '{}');
    const answer = (r) => json(res, r.error ? 400 : 200, r);
    if (at === 'GET /users') return json(res, 200, { users: auth.listUsers() });
    if (at === 'POST /users') return answer(auth.createUser(user, await body()));
    const one = req.method === 'POST' && p.match(/^\/users\/(\d+)$/);
    if (one) {
      const b = await body();
      if ('password' in b) return answer(auth.setPassword(user, one[1], b.password));
      if (typeof b.active === 'boolean') return answer(auth.setActive(user, one[1], b.active));
      return json(res, 400, { error: 'Nothing to change.' });
    }
    if (at === 'GET /settings') return json(res, 200, { connections: secrets().status() });
    return false;
  };
}
