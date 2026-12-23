// outreach/pages.mjs — the two pages shown before anyone is signed in.
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const page = (title, form) => `<!doctype html><html lang=en><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1">
<title>${title} | Leader-One</title><style>
@font-face{font-family:Anek;src:url(/fonts/anek-latin.woff2) format('woff2');font-weight:100 800;font-stretch:75% 125%}
*{box-sizing:border-box}body{font:16px/1.45 Anek,'Segoe UI',system-ui,sans-serif;background:#2b1622;color:#fdf1f4;display:grid;place-items:center;min-height:100vh;margin:0;padding:20px}
form{background:#3a1f2f;border-radius:8px;padding:32px;width:min(400px,100%);display:flex;flex-direction:column;gap:14px}
h1{margin:0;font-size:30px;line-height:1.1;font-stretch:108%}p{margin:0;color:#d6b3c1}
input{display:block;width:100%;margin-top:5px;background:#24121c;border:1px solid #8d6379;border-radius:6px;padding:11px 13px;color:#fdf1f4;font:inherit}
button{background:#f0b45b;border:0;border-radius:6px;padding:11px;color:#2a1700;font:inherit;font-weight:600;cursor:pointer}
:focus-visible{outline:3px solid #f0b45b;outline-offset:2px}.err{color:#ff9c94}</style>${form}</html>`;
const alert = (e) => e ? `<p class=err role=alert>${esc(e)}</p>` : '';

export const loginPage = (error) => page('Sign in', `<form method=POST action=/api/login><h1>Leader-One</h1>${alert(error)}
<label>Username<input name=username autocomplete=username autocapitalize=none required autofocus></label>
<label>Password<input type=password name=password autocomplete=current-password required></label>
<button>Sign in</button><p>Forgot your password? Ask the owner to set a new one.</p></form>`);

export const setupPage = (error, v = {}) => page('Set up', `<form method=POST action=/api/setup><h1>Set up Leader-One</h1>
<p>Create the owner's login. The set-up code is in the black window that started the app.</p>${alert(error)}
<label>Set-up code<input name=code value="${esc(v.code)}" autocomplete=off required autofocus></label>
<label>Your name<input name=name value="${esc(v.name)}" autocomplete=name required></label>
<label>Username<input name=username value="${esc(v.username)}" autocomplete=username autocapitalize=none required></label>
<label>Password, at least 10 characters<input type=password name=password autocomplete=new-password minlength=10 required></label>
<button>Create login</button></form>`);
