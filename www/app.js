(function () {
  "use strict";
  var API = "http://127.0.0.1:8787";
  var $ = function (s) { return document.querySelector(s); };
  var filled = false, misses = 0, diag = "", tried = false, startedAt = 0;
  function j(path, opt) { return fetch(API + path, opt).then(function (r) { return r.json(); }); }
  function cls(el, text, c) { el.textContent = text; el.className = c || ""; }

  function loadCfg() {
    return j("/config").then(function (c) {
      $("#email").value = c.email || ""; $("#phone").value = c.phone || ""; $("#group").value = c.group || ""; $("#link").value = c.link || ""; $("#tplNew").value = c.tplNew || ""; $("#tplDone").value = c.tplDone || ""; $("#tplFund").value = c.tplFund || ""; $("#hide").value = c.hide || "";
      var k = String(c.kinds || "new,done").split(",");
      $("#kNew").checked = k.indexOf("new") >= 0; $("#kDone").checked = k.indexOf("done") >= 0; $("#kFund").checked = k.indexOf("fund") >= 0;
      $("#pwHint").textContent = c.hasPassword ? "(সেভ করা আছে)" : "";
      filled = true;
    });
  }
  // ইঞ্জিন নিজে চালু করা (manual মোড) — Capacitor এর নিচের স্তরের ডাক দিয়ে; ত্রুটি হলে লগ বক্সে কারণ দেখা যাবে
  function bootEngine() {
    tried = true;
    var C = window.Capacitor;
    if (!C) { diag = "রোগনির্ণয়: Capacitor পাওয়া যায়নি (ওয়েবভিউ সমস্যা)।"; return; }
    var names = (C.PluginHeaders || []).map(function (h) { return h.name; });
    // প্লাগইনটা নেটিভে "NodeJS" নামে রেজিস্টার হয় (কিছু সংস্করণে "CapacitorNodeJS")
    var PN = names.indexOf("NodeJS") >= 0 ? "NodeJS" : names.indexOf("CapacitorNodeJS") >= 0 ? "CapacitorNodeJS" : "";
    var base = "রোগনির্ণয়: নেটিভ প্লাগইন তালিকা: " + (names.join(", ") || "(খালি)") + (PN ? "\nপ্লাগইন: " + PN : "\n⚠️ NodeJS তালিকায় নেই — প্লাগইন রেজিস্টার হয়নি");
    if (!PN) { diag = base; return; }
    diag = base;
    var p;
    try {
      if (C.nativePromise) p = C.nativePromise(PN, "start", { nodeDir: "nodejs" });
      else if (C.registerPlugin) p = C.registerPlugin(PN).start({ nodeDir: "nodejs" });
      else { diag = base + "\nCapacitor এ নেটিভ ডাকার API নেই।"; return; }
    } catch (err) { diag = base + "\nstart() ডাকা যায়নি: " + err.message; return; }
    Promise.resolve(p).then(function () {
      startedAt = Date.now(); diag = base + "\nstart() সফল — Node চালু হচ্ছে…";
    }).catch(function (err) {
      var m = (err && (err.message || err.errorMessage || JSON.stringify(err))) || "অজানা";
      if (/already|running|started/i.test(m)) { startedAt = Date.now(); diag = base + "\nইঞ্জিন আগেই চালু (" + m + ")"; }
      else diag = base + "\nstart() ত্রুটি: " + m;
    });
  }
  function tick() {
    j("/status").then(function (s) {
      misses = 0;
      cls($("#sNode"), "চলছে", "ok");
      var wa = $("#sWa"); cls(wa, s.wa, /সংযুক্ত$/.test(s.wa) ? "ok" : /ত্রুটি|ছিন্ন|লোড হয়নি|আনা যায়নি/.test(s.wa) ? "bad" : "warn");
      cls($("#sGroup"), s.group || "—", /^ঠিক/.test(s.group) ? "ok" : "warn");
      cls($("#sFeed"), s.feed, /^ঠিক/.test(s.feed) ? "ok" : /সমস্যা/.test(s.feed) ? "bad" : "warn");
      $("#sQueue").textContent = s.queue; $("#sSent").textContent = s.sent; $("#sLast").textContent = s.last || "—";
      $("#log").textContent = (s.log || []).slice().reverse().join("\n") + "\n\nফোল্ডার: " + s.base + (s.groups && s.groups.length ? "\nআপনার গ্রুপ: " + s.groups.join(", ") : "");
      $("#pairCard").hidden = !s.pairing; $("#pairCode").textContent = s.pairing || ""; $("#pairNum").textContent = s.phone || "";
      if (!filled) loadCfg().catch(function () {});
    }).catch(function (e) {
      misses++;
      cls($("#sNode"), misses > 8 ? "চালু হয়নি — অ্যাপ বন্ধ করে আবার খুলুন" : "চালু হচ্ছে…", misses > 8 ? "bad" : "warn");
      if (misses > 4) $("#log").textContent = "ইঞ্জিনের সাথে যোগাযোগ হচ্ছে না (" + e.message + ")\n" + diag + (startedAt && Date.now() - startedAt > 20000 ? "\n⚠️ start() সফল হলেও সার্ভার সাড়া দিচ্ছে না — Node শুরুতেই ক্র্যাশ করে থাকতে পারে।" : "");
    });
  }
  $("#save").onclick = function () {
    var k = []; if ($("#kNew").checked) k.push("new"); if ($("#kDone").checked) k.push("done"); if ($("#kFund").checked) k.push("fund");
    $("#saveMsg").textContent = "…";
    j("/config", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: $("#email").value, password: $("#password").value, phone: $("#phone").value, group: $("#group").value, link: $("#link").value, tplNew: $("#tplNew").value, tplDone: $("#tplDone").value, tplFund: $("#tplFund").value, hide: $("#hide").value, kinds: k.join(",") }) })
      .then(function () { $("#password").value = ""; $("#saveMsg").textContent = "✅ সেভ হয়েছে"; filled = false; tick(); })
      .catch(function (e) { $("#saveMsg").textContent = "সেভ হয়নি: " + e.message; });
  };
  $("#reset").onclick = function () {
    if (!confirm("WhatsApp লিংক মুছে আবার পেয়ারিং করবেন?")) return;
    j("/reset", { method: "POST" }).then(tick);
  };
  bootEngine(); tick(); setInterval(tick, 2000);
})();
