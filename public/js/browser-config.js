/* Where the browser tunnels through. Leave empty when server.py serves the
   site: it hosts the relay itself at /wisp/ on the same address.

   On a static host (GitHub Pages, Vercel, Cloudflare Pages) there is no
   relay, so point this at a Wisp server you run, for example:
     window.FLANDER_WISP_URL = 'wss://your-wisp-host.example/wisp/';
   The URL must start with wss:// (ws:// only on localhost) and end with a
   trailing slash. The connection check on the start page needs server.py and
   will not work on a static host. */
window.FLANDER_WISP_URL = '';
