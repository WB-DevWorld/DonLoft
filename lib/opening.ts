// What the page needs to know before the app itself has been downloaded. The entry page decides
// with it whether to show the website or to open the app, so keep this file small.

/** Kept while someone is signed in on this browser. It holds no name and gives no access. */
export const SIGNED_KEY = 'donloft.signed'
/** The test name used on servers without AccessLobby. */
export const DEV_PERSON_KEY = 'donloft.server.person'
/** Which workspace was open last. */
export const WORKSPACE_KEY = 'donloft.v033.space'
/** Addresses the entry page shows by itself. Every other address opens the app. */
export const websitePages = [
  'welcome',
  'plans',
  'help-center',
  'tour',
  'collection',
  'privacy',
  'product',
  'solutions',
  'integrations',
]
export const isWebsite = (route: string) => !route || websitePages.includes(route.split('/')[0]!)

/** Remember, or forget, that someone is signed in here, so that the next visit opens the app. */
export function rememberSigned(signed: boolean) {
  try {
    if (signed) localStorage.setItem(SIGNED_KEY, 'yes')
    else localStorage.removeItem(SIGNED_KEY)
  } catch {}
}
export function signedBefore() {
  try {
    return Boolean(localStorage.getItem(SIGNED_KEY) || localStorage.getItem(DEV_PERSON_KEY))
  } catch {
    return false
  }
}
/** Where the build writes the names of the app's files (scripts/build-sw.mjs). */
export const APP_FILES = '__DONLOFT_APP_FILES__'
/**
 * Runs in the page before anything is drawn. When the app will open, it hides the website, so that
 * a signed-in person does not see it first or download its pictures. It also asks for the app's
 * files, the sign-in and the first files at once, instead of one after the other.
 */
export const openingScript = (api: string) => `(function(){
var d=document,h=location.hash.slice(1).split('/')[0],s;
function load(f,as){var l=d.createElement('link');l.rel='preload';l.as=as;l.href=f;if(as=='image')l.fetchPriority='high';d.head.append(l)}
try{s=localStorage.getItem('${SIGNED_KEY}')||localStorage.getItem('${DEV_PERSON_KEY}')}catch(e){}
if(location.search.indexOf('shared=')<0&&(h?${JSON.stringify(websitePages)}.indexOf(h)>=0:!s))return h?0:load('/alpine'+(matchMedia('(max-width:730px)').matches?'-1200':'')+'.webp','image');
d.documentElement.dataset.open='app';
'${APP_FILES}'.split(' ').forEach(function(f){if(f[0]=='/')load(f,f.slice(-3)=='css'?'style':'script')});
var e=window.donloftEarly={},n,team;
try{n=localStorage.getItem('${DEV_PERSON_KEY}');team=localStorage.getItem('${WORKSPACE_KEY}')=='cetech'}catch(x){}
function ask(p){var o={credentials:'include'};if(n&&p[1]=='v')o.headers={'X-Dev-Person':n};
var r=e['${api}'+p]=fetch('${api}'+p,o);r.catch(function(){});return r}
ask('/auth/session');if(!s)return;
ask('/v1/me');ask('/v1/operator/access');
ask('/v1/scopes').then(function(r){return r.ok&&!team&&r.clone().json()}).then(function(l){
var own=l&&l.filter(function(x){return x.kind=='personal'})[0];
if(own)ask('/v1/scopes/'+own.id+'/items?limit=200&view=all')}).catch(function(){})
})()`

declare global {
  interface Window {
    donloftEarly?: Record<string, Promise<Response>>
  }
}
/**
 * `fetch`, but it first uses the answers the page already asked for. They are only good for the
 * first sign-in after the page opened, for a few seconds, and until something is changed, so nothing
 * later sees an old list: a file uploaded at once would be missing from it.
 */
export function earlyFetch(): typeof fetch {
  let early = window.donloftEarly ?? {}
  delete window.donloftEarly
  const until = Date.now() + 15_000
  return (input, init) => {
    if (!['GET', 'HEAD'].includes(init?.method ?? 'GET')) early = {}
    const known = Date.now() < until ? early[String(input)] : undefined
    if (!known) return fetch(input, init)
    delete early[String(input)]
    const signal = init?.signal
    return Promise.race([
      known,
      new Promise<never>((_, no) => signal?.addEventListener('abort', () => no(signal.reason))),
    ])
  }
}

let offer: Event | undefined
/** The browser offers to install DonLoft early, often before the app has been downloaded. */
export function keepInstallOffer() {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault()
    offer = e
  })
}
export const installOffer = () => offer
