/* Web Worker wrapper for Fairy-Stockfish NNUE WASM */
var baseUrl = (self.location && self.location.origin ? self.location.origin : "") + "/engines/fairy-stockfish/";
importScripts(baseUrl + "stockfish.js");

var instance = null;
var pending = [];

Stockfish({
  mainScriptUrlOrBlob: baseUrl + "stockfish.js",
  locateFile: function (path) {
    return baseUrl + path;
  },
}).then(function (sf) {
  instance = sf;
  if (typeof sf.addMessageListener === "function") {
    sf.addMessageListener(function (line) {
      self.postMessage(String(line));
    });
  }
  while (pending.length > 0) {
    sf.postMessage(pending.shift());
  }
}).catch(function (err) {
  self.postMessage("info string Fairy-Stockfish init error: " + (err && err.message ? err.message : String(err)));
});

self.onmessage = function (e) {
  var cmd = typeof e.data === "string" ? e.data : String(e.data || "");
  if (!cmd) return;
  if (instance) {
    instance.postMessage(cmd);
  } else {
    pending.push(cmd);
  }
};
