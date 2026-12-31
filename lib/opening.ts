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

/**
 * Remember, or forget, that someone is signed in here, so that the next visit opens the app. With
 * the id of their own workspace, that visit asks for the files at once. The id opens nothing by itself.
 * `many`: it has more files than one answer lists, so what is not in a folder is asked for as well.
 */
export function rememberSigned(signed: boolean, home?: string, many = false) {
  try {
    if (signed) localStorage.setItem(SIGNED_KEY, home ? home + (many ? '+' : '') : 'yes')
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
/** The same for the page of each kind of link: `delivery a.js b.css|review …`. */
export const LINK_FILES = '__DONLOFT_LINK_FILES__'
/**
 * Runs in the page before anything is drawn. When the app will open, it hides the website, so that
 * a signed-in person does not see it first or download its pictures. It also asks for the app's
 * files, the sign-in and the first files, or what a link shows, at once, instead of one after the
 * other.
 */
export const openingScript = (api: string) => `(function(){
var d=document,g=location.hash.slice(1).split('/'),h=g[0],s;
function load(f,as){var l=d.createElement('link');l.rel='preload';l.as=as;l.href=f;if(as=='image')l.fetchPriority='high';d.head.append(l)}
try{s=localStorage.getItem('${SIGNED_KEY}')||localStorage.getItem('${DEV_PERSON_KEY}')}catch(e){}
if(location.search.indexOf('shared=')<0&&(h?${JSON.stringify(websitePages)}.indexOf(h)>=0:!s))return h?0:load('/alpine'+(matchMedia('(max-width:730px)').matches?'-1200':'')+'.webp','image');
d.documentElement.dataset.open='app';
function files(l){l.split(' ').forEach(function(f){if(f[0]=='/')load(f,f.slice(-3)=='css'?'style':'script')})}
files('${APP_FILES}');
'${LINK_FILES}'.split('|').forEach(function(l){if(l.split(' ')[0]!=h||!g[1])return;files(l);
var u='${api}/v1/links/'+(h=='review'||h=='public'?'':h+'/')+encodeURIComponent(g[1]),r=fetch(u,{credentials:'include'});
r.catch(function(){});window.donloftLink={url:u,answer:r}});
var e=window.donloftEarly={},n,team;
try{n=localStorage.getItem('${DEV_PERSON_KEY}');team=localStorage.getItem('${WORKSPACE_KEY}')=='cetech'}catch(x){}
function ask(p){var o={credentials:'include'};if(n&&p[1]=='v')o.headers={'X-Dev-Person':n};
var r=e['${api}'+p]=fetch('${api}'+p,o);r.catch(function(){});return r}
ask('/auth/session');if(!s)return;
ask('/v1/me');ask('/v1/operator/access');
function list(i,v){ask('/v1/scopes/'+i+'/items?limit=200&view='+(v||'all'))}
var home=!team&&s.length>=36&&s.slice(0,36);if(home)list(home);if(home&&s[36])list(home,'private');
ask('/v1/scopes').then(function(r){return r.ok&&!team&&r.clone().json()}).then(function(l){
var own=l&&l.filter(function(x){return x.kind=='personal'})[0];
if(own&&own.id!=home)list(own.id)}).catch(function(){})
})()`

declare global {
  interface Window {
    donloftEarly?: Record<string, Promise<Response>>
    donloftLink?: { url: string; answer: Promise<Response> }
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
    return unlessStopped(known, init?.signal)
  }
}
const unlessStopped = (answer: Promise<Response>, signal?: AbortSignal | null) =>
  Promise.race([
    answer,
    new Promise<never>((_, no) => signal?.addEventListener('abort', () => no(signal.reason))),
  ])
/** `fetch` for what a link shows. The page asked for it already when it was opened by that link. */
export function linkFetch(url: string, init: RequestInit): Promise<Response> {
  const early = window.donloftLink
  delete window.donloftLink
  return early?.url === url ? unlessStopped(early.answer, init.signal) : fetch(url, init)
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
