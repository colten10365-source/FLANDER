/* Scramjet service worker. Requests under the controller's prefix (/~/sj/...)
   are handed to the page-side controller; everything else goes to the network
   untouched. Scope is the site root, so this file has to stay at /sw.js. */
importScripts("/controller/controller.sw.js");

addEventListener("fetch", (event) => {
  if ($scramjetController.shouldRoute(event)) {
    event.respondWith($scramjetController.route(event));
  }
});
