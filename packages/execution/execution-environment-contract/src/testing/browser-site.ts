export type SiteElement =
  | { readonly kind: 'heading'; readonly text: string }
  | { readonly kind: 'text'; readonly text: string; readonly later?: true }
  | { readonly kind: 'textbox'; readonly name: string; readonly frame?: string }
  | { readonly kind: 'password'; readonly name: string; readonly frame?: string }
  | { readonly kind: 'select'; readonly name: string; readonly options: readonly string[] }
  | {
      readonly kind: 'button'
      readonly name: string
      readonly action?: { readonly go: string } | { readonly popup: string }
      readonly disabled?: true
      readonly covered?: true
    }
  | { readonly kind: 'link'; readonly name: string; readonly href: string }

export type SitePage = {
  readonly title: string
  readonly elements: readonly SiteElement[]
  readonly cover?: { readonly name: string; readonly accept: string }
}

/** The pages every browser backend is checked on: the scripted facility reads them, a real backend serves them. */
export const BROWSER_TEST_SITE: Readonly<Record<string, SitePage>> = {
  '/form': {
    title: 'Profile',
    elements: [
      { kind: 'heading', text: 'Profile' },
      { kind: 'text', text: 'Edit your profile.' },
      { kind: 'textbox', name: 'Name' },
      { kind: 'password', name: 'Secret' },
      { kind: 'select', name: 'Plan', options: ['Free', 'Pro'] },
      { kind: 'button', name: 'Save', action: { go: '/saved' } },
      { kind: 'button', name: 'Archive', disabled: true },
      { kind: 'link', name: 'Help', href: '/help' },
    ],
  },
  '/saved': {
    title: 'Saved',
    elements: [
      { kind: 'heading', text: 'Saved' },
      { kind: 'text', text: 'Your profile was saved.' },
    ],
  },
  '/help': {
    title: 'Help',
    elements: [
      { kind: 'heading', text: 'Help' },
      { kind: 'text', text: 'Write to the desk.' },
    ],
  },
  '/twins': {
    title: 'Twins',
    elements: [
      { kind: 'button', name: 'Delete' },
      { kind: 'button', name: 'Delete' },
    ],
  },
  '/covered': {
    title: 'Shop',
    elements: [{ kind: 'button', name: 'Buy', covered: true }],
    cover: { name: 'Cookie notice', accept: 'Accept' },
  },
  '/late': {
    title: 'Late',
    elements: [
      { kind: 'heading', text: 'Late' },
      { kind: 'text', text: 'Ready', later: true },
    ],
  },
  '/popup': {
    title: 'Popup',
    elements: [{ kind: 'button', name: 'Open help', action: { popup: '/help' } }],
  },
  '/sso': {
    title: 'Sign in',
    elements: [
      { kind: 'heading', text: 'Sign in' },
      { kind: 'textbox', name: 'Email' },
      { kind: 'password', name: 'Password', frame: 'http://login.other.test' },
      { kind: 'button', name: 'Continue' },
    ],
  },
  '/login': {
    title: 'Sign in',
    elements: [
      { kind: 'heading', text: 'Sign in' },
      { kind: 'text', text: 'Use your account.' },
      { kind: 'textbox', name: 'Username' },
      { kind: 'password', name: 'Password' },
      { kind: 'button', name: 'Sign in', action: { go: '/home' } },
    ],
  },
  '/login-email': {
    title: 'Sign in',
    elements: [
      { kind: 'heading', text: 'Sign in' },
      { kind: 'textbox', name: 'Email' },
      { kind: 'button', name: 'Next', action: { go: '/login-password' } },
    ],
  },
  '/login-password': {
    title: 'Sign in',
    elements: [
      { kind: 'heading', text: 'Sign in' },
      { kind: 'password', name: 'Password' },
      { kind: 'button', name: 'Sign in', action: { go: '/home' } },
    ],
  },
  '/register': {
    title: 'Join',
    elements: [
      { kind: 'textbox', name: 'Email' },
      { kind: 'password', name: 'Password' },
      { kind: 'password', name: 'Repeat password' },
      { kind: 'button', name: 'Join' },
    ],
  },
  '/home': {
    title: 'Home',
    elements: [
      { kind: 'heading', text: 'Home' },
      { kind: 'text', text: 'You are signed in.' },
    ],
  },
}

const escaped = (text: string) =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;')

function html(element: SiteElement): string {
  switch (element.kind) {
    case 'heading':
      return `<h1>${escaped(element.text)}</h1>`
    case 'text':
      return element.later
        ? `<p id="later" hidden>${escaped(element.text)}</p><script>setTimeout(() => { document.getElementById('later').hidden = false }, 300)</script>`
        : `<p>${escaped(element.text)}</p>`
    case 'textbox':
    case 'password':
      return element.frame === undefined
        ? `<label>${escaped(element.name)} <input type="${element.kind === 'password' ? 'password' : 'text'}"></label>`
        : `<iframe title="${escaped(element.name)}" src="${escaped(element.frame)}/"></iframe>`
    case 'select':
      return `<label>${escaped(element.name)} <select>${element.options.map(option => `<option>${escaped(option)}</option>`).join('')}</select></label>`
    case 'button': {
      const action = element.action
      const onclick =
        action === undefined
          ? ''
          : 'go' in action
            ? ` onclick="location.href='${action.go}'"`
            : ` onclick="window.open('${action.popup}')"`
      return `<button${element.disabled ? ' disabled' : ''}${onclick}>${escaped(element.name)}</button>`
    }
    case 'link':
      return `<a href="${escaped(element.href)}">${escaped(element.name)}</a>`
  }
}

/** The page at a path of the test site as HTML; a path the site does not have is a page that says so. */
export function browserTestPage(path: string): string {
  const page = BROWSER_TEST_SITE[path]
  if (page === undefined) return '<!doctype html><title>Not found</title><h1>Not found</h1>'
  const cover =
    page.cover === undefined
      ? ''
      : `<div role="dialog" aria-label="${escaped(page.cover.name)}" id="cover" style="position:fixed;inset:0;background:#fff"><button onclick="document.getElementById('cover').remove()">${escaped(page.cover.accept)}</button></div>`
  return `<!doctype html><html><head><meta charset="utf-8"><title>${escaped(page.title)}</title></head><body>${page.elements.map(html).join('\n')}${cover}</body></html>`
}
