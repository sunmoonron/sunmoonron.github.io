/**
 * The chat's proof-of-work miner, started from an address of this app's own.
 *
 * v4.0: the miner is the chat core's (chat/core/pow-worker.js, beside guard.js), and the core lives outside this app's
 * folder. The service worker (sw.js) answers for /skate/ only, and browsers differ on whose service worker a worker
 * gets: its page's, or the one whose scope holds the worker's own address. Under the second rule a miner started from
 * /chat/core/ has none: it and the NostrTools file it loads are fetched from the network at the first proof of work of
 * every visit (and not at all offline), where until v4.0 they were kept cache-first like the rest of the lazily loaded
 * chat (the miner sat in this folder then: projects/js/pow-worker.js). Started from here it is one of the app's own
 * files again whichever rule a browser follows, and everything it loads passes through the service worker.
 *
 * chat-host.js names this address (config.powWorker). Nothing of the miner itself is here: it is the core's file,
 * loaded under the same ?v= as guard.js names it by (unit/chat-core.spec.js holds the two together). Which NostrTools
 * file to load arrives in this file's own address (?lib=…, put there by guard.js), where the core's miner reads it.
 */
importScripts('../../../chat/core/pow-worker.js?v=1');
